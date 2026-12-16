import { ClerkProvider, useAuth, useSSO, useUser } from "@clerk/expo";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, BackHandler, Keyboard, Platform, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { findDesktopForAccount } from "./src/discover";
import { ScanScreen } from "./src/screens/ScanScreen";
import { tokenCache } from "./src/tokenCache";
import { checkMobileUpdate, openMobileUpdate } from "./src/updates";

/**
 * Rig on the phone is the desktop UI itself: apps/web, built into the app (copied to
 * android_asset/web by scripts/build-android.mjs) and shown full screen. This shell only adds what
 * a web page can't do: camera QR scanning, Google/GitHub sign-in (Google blocks OAuth inside web
 * views), finding the Mac on Wi‑Fi, system bars and the back button. See apps/web/src/lib/native.ts.
 */

WebBrowser.maybeCompleteAuthSession();
void SplashScreen.preventAutoHideAsync().catch(() => {});

const CLERK_KEY = (process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "").trim();
const OAUTH_REDIRECT = "ai.rigcode.mobile://callback";
const VERSION = Constants.expoConfig?.version ?? "0.0.0";
const WEB_UI =
  Platform.OS === "android" ? "file:///android_asset/web/index.html" : "web/index.html";

type Account = { signedIn: boolean; userId: string | null; email: string | null };

type ClerkApi = {
  isSignedIn: boolean;
  userId: string | null | undefined;
  email?: string | null;
  getToken: (opts?: { skipCache?: boolean }) => Promise<string | null>;
  signOut: () => Promise<void>;
  start: (which: "google" | "github") => Promise<void>;
};

export default function App() {
  useEffect(() => {
    void (async () => {
      const u = await checkMobileUpdate();
      if (u.available && u.url && u.version) {
        Alert.alert("Update available", `Rig ${u.version} is out. Download it now?`, [
          { text: "Later", style: "cancel" },
          { text: "Download", onPress: () => void openMobileUpdate(u.url as string) },
        ]);
      }
    })();
  }, []);

  return (
    <SafeAreaProvider>
      {CLERK_KEY.startsWith("pk_") ? (
        <ClerkProvider publishableKey={CLERK_KEY} tokenCache={tokenCache}>
          <ShellWithClerk />
        </ClerkProvider>
      ) : (
        <Shell clerk={null} />
      )}
    </SafeAreaProvider>
  );
}

function ShellWithClerk() {
  const { isSignedIn, getToken, signOut, userId } = useAuth();
  const { user } = useUser();
  const { startSSOFlow } = useSSO();
  const clerk: ClerkApi = {
    isSignedIn: Boolean(isSignedIn),
    userId,
    email: user?.primaryEmailAddress?.emailAddress ?? null,
    getToken: async (opts) => (await getToken(opts)) ?? null,
    signOut: async () => {
      await signOut();
    },
    start: async (which) => {
      await WebBrowser.warmUpAsync().catch(() => {});
      const made = Linking.createURL("callback", { scheme: "ai.rigcode.mobile" });
      const { createdSessionId, setActive, authSessionResult } = await startSSOFlow({
        strategy: which === "google" ? "oauth_google" : "oauth_github",
        redirectUrl: made.includes("://") ? made : OAUTH_REDIRECT,
      });
      if (authSessionResult?.type === "cancel" || authSessionResult?.type === "dismiss")
        throw new Error("Sign-in was cancelled");
      if (createdSessionId && setActive) await setActive({ session: createdSessionId });
      else throw new Error("Sign-in didn't finish. Try again.");
    },
  };
  return <Shell clerk={clerk} />;
}

type Call = { id: string; method: string; args: Record<string, unknown> };

function Shell({ clerk }: { clerk: ClerkApi | null }) {
  const web = useRef<WebView>(null);
  const [dark, setDark] = useState(true);
  const [scan, setScan] = useState<{ id: string } | null>(null);
  const insets = useSafeAreaInsets();
  // Edge-to-edge Android doesn't resize the web view for the keyboard; lift the page above it.
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      setKeyboard(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  // Clerk's API object is rebuilt every render; async bridge calls read the latest one here.
  const clerkRef = useRef(clerk);
  clerkRef.current = clerk;

  const send = useCallback((js: string) => web.current?.injectJavaScript(`${js};true;`), []);
  const reply = useCallback(
    (id: string, ok: boolean, value: unknown) =>
      send(
        `window.__rigNative&&window.__rigNative.reply(${JSON.stringify(id)},${ok},${JSON.stringify(value ?? null)})`,
      ),
    [send],
  );
  const emit = useCallback(
    (name: string, data?: unknown) =>
      send(
        `window.__rigNative&&window.__rigNative.event(${JSON.stringify(name)},${JSON.stringify(data ?? null)})`,
      ),
    [send],
  );

  const account = (): Account => {
    const c = clerkRef.current;
    return { signedIn: !!c?.isSignedIn, userId: c?.userId ?? null, email: c?.email ?? null };
  };

  /** Clerk's hooks catch up a render after sign-in/out; wait for them. */
  const settle = async (signedIn: boolean) => {
    for (let i = 0; i < 50 && !!clerkRef.current?.isSignedIn !== signedIn; i++)
      await new Promise((r) => setTimeout(r, 100));
    return account();
  };

  const handlers: Record<string, (args: Record<string, unknown>, id: string) => Promise<unknown>> =
    {
      scanQr: async (_args, id) => {
        setScan({ id });
        return undefined; // answered when the scan screen closes
      },
      account: async () => account(),
      signIn: async (args) => {
        const c = clerkRef.current;
        if (!c) throw new Error("Sign-in isn't set up in this build.");
        if (!c.isSignedIn) await c.start(args.provider === "github" ? "github" : "google");
        return settle(true);
      },
      signOut: async () => {
        await clerkRef.current?.signOut();
        return settle(false);
      },
      token: async () => {
        const c = clerkRef.current;
        return c?.isSignedIn ? c.getToken({ skipCache: true }) : null;
      },
      discover: async () => {
        const c = clerkRef.current;
        if (!c?.isSignedIn || !c.userId) return null;
        const hit = await findDesktopForAccount(c.userId);
        return hit
          ? {
              host: hit.host,
              port: hit.info.port || 4580,
              name: hit.info.name.replace(/\.local$/, ""),
            }
          : null;
      },
      openUrl: async (args) => {
        await Linking.openURL(String(args.url));
        return true;
      },
      setStatusBar: async (args) => {
        setDark(args.dark !== false);
        return true;
      },
      exitApp: async () => {
        BackHandler.exitApp();
        return true;
      },
    };

  const onMessage = (e: WebViewMessageEvent) => {
    let call: Call;
    try {
      call = JSON.parse(e.nativeEvent.data) as Call;
    } catch {
      return;
    }
    const fn = handlers[call.method];
    if (!fn) return reply(call.id, false, `Unknown call ${call.method}`);
    fn(call.args ?? {}, call.id).then(
      (value) => {
        if (call.method !== "scanQr") reply(call.id, true, value);
      },
      (err: unknown) => reply(call.id, false, err instanceof Error ? err.message : String(err)),
    );
  };

  // Android back goes to the page first (close drawer, leave a page…); it exits when done.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (scan) {
        reply(scan.id, true, null);
        setScan(null);
      } else emit("back");
      return true;
    });
    return () => sub.remove();
  }, [scan, emit, reply]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") emit("resume");
    });
    return () => sub.remove();
  }, [emit]);

  // rigcode://pair?… links (from another app's QR reader) pair the same way as scanning here.
  useEffect(() => {
    const open = (url: string | null) => {
      if (!url || !/^(rigcode|ai\.rigcode\.mobile):\/\/pair/.test(url)) return;
      send(
        `window.__rigPairLink=${JSON.stringify(url)};window.__rigNative&&window.__rigNative.event("pair",${JSON.stringify(url)})`,
      );
    };
    const sub = Linking.addEventListener("url", ({ url }) => open(url));
    void Linking.getInitialURL().then(open);
    return () => sub.remove();
  }, [send]);

  // Pairing saved by the old native screens (≤ 0.6.53), handed to the web UI once.
  const [legacyPair, setLegacyPair] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    void AsyncStorage.getItem("rig.pair")
      .then((v) => setLegacyPair(v))
      .catch(() => setLegacyPair(null));
  }, []);

  const bg = dark ? "#0a0a0a" : "#ffffff";
  if (legacyPair === undefined) return <View style={{ flex: 1, backgroundColor: bg }} />;

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: bg,
        paddingTop: insets.top,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        paddingBottom: Math.max(insets.bottom, keyboard),
      }}
    >
      <StatusBar style={dark ? "light" : "dark"} />
      <WebView
        ref={web}
        source={{ uri: WEB_UI }}
        style={{ flex: 1, backgroundColor: bg }}
        originWhitelist={["*"]}
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        mixedContentMode="always"
        domStorageEnabled
        javaScriptEnabled
        setSupportMultipleWindows={false}
        overScrollMode="never"
        bounces={false}
        keyboardDisplayRequiresUserAction={false}
        injectedJavaScriptBeforeContentLoaded={`window.rigNativeShell=${JSON.stringify({
          platform: Platform.OS,
          version: VERSION,
          legacyPair: legacyPair ?? null,
        })};true;`}
        onMessage={onMessage}
        onLoadEnd={() => void SplashScreen.hideAsync().catch(() => {})}
        onShouldStartLoadWithRequest={(req) => {
          // The UI is the local file; links out (GitHub, docs) open in the browser.
          if (req.url.startsWith("file://") || req.url.startsWith("about:")) return true;
          void Linking.openURL(req.url);
          return false;
        }}
        webviewDebuggingEnabled={__DEV__ || process.env.EXPO_PUBLIC_WEBVIEW_DEBUG === "1"}
      />
      {scan ? (
        <View style={{ position: "absolute", inset: 0 }}>
          <ScanScreen
            onCode={(text) => {
              if (!/^(rigcode|ai\.rigcode\.mobile):\/\/pair/.test(text)) return false;
              reply(scan.id, true, text);
              setScan(null);
              return true;
            }}
            onCancel={() => {
              reply(scan.id, true, null);
              setScan(null);
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
