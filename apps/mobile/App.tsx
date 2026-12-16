import { ClerkProvider, useAuth, useSSO, useUser } from "@clerk/expo";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import * as WebBrowser from "expo-web-browser";
import { StatusBar } from "expo-status-bar";
import { Component, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  SafeAreaView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  connect,
  disconnect,
  getState,
  subscribe,
  type RigState,
} from "./src/connection";
import { findDesktopForAccount } from "./src/discover";
import { AgentsScreen } from "./src/screens/AgentsScreen";
import { ChatScreen } from "./src/screens/ChatScreen";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { ThreadsHome } from "./src/screens/ThreadsHome";
import { tokenCache } from "./src/tokenCache";
import type { PairSession } from "./src/types";
import { checkMobileUpdate, openMobileUpdate } from "./src/updates";
import { Wordmark } from "./src/Wordmark";
import { colors, styles } from "./src/theme";

WebBrowser.maybeCompleteAuthSession();
void SplashScreen.preventAutoHideAsync().catch(() => {});

const STORAGE_KEY = "rig.pair";
const CLERK_KEY = (process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "").trim();
const OAUTH_REDIRECT = "ai.rigcode.mobile://callback";

class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Rig mobile crash", error, info.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <SafeAreaView style={[styles.root, styles.pad]}>
          <Wordmark width={88} height={34} />
          <Text style={[styles.title, { marginTop: 16 }]}>Something broke</Text>
          <Text style={styles.err}>{this.state.error.message}</Text>
          <Text style={styles.sub}>
            Force-quit and reopen. If it keeps happening, reinstall from jeetstack.com/rig.
          </Text>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

function useRigState(): RigState {
  const [snap, setSnap] = useState(getState);
  useEffect(() => {
    return subscribe(() => setSnap({ ...getState() }));
  }, []);
  return snap;
}

function parsePairUrl(url: string): PairSession | null {
  try {
    const parsed = Linking.parse(url);
    const q = parsed.queryParams ?? {};
    const host = String(q.host ?? "");
    const port = Number(q.port ?? 4580);
    const token = String(q.token ?? "");
    if (!host || !token || !Number.isFinite(port)) return null;
    return { host, port, token };
  } catch {
    return null;
  }
}

async function loadSavedPair(): Promise<PairSession | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PairSession;
  } catch {
    return null;
  }
}

async function savePair(session: PairSession | null) {
  if (!session) await AsyncStorage.removeItem(STORAGE_KEY);
  else await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export default function App() {
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
  }, []);

  useEffect(() => {
    void (async () => {
      const u = await checkMobileUpdate();
      if (u.available && u.url && u.version) {
        Alert.alert(
          "Update available",
          `Rig ${u.version} is on the same release as Mac. Download now?`,
          [
            { text: "Later", style: "cancel" },
            { text: "Download", onPress: () => void openMobileUpdate(u.url!) },
          ],
        );
      }
    })();
  }, []);

  // Same product shell as desktop: no login wall on launch. Clerk is optional (Settings → Account).
  const body = CLERK_KEY.startsWith("pk_") ? (
    <ClerkProvider publishableKey={CLERK_KEY} tokenCache={tokenCache}>
      <MainAppWithClerk />
    </ClerkProvider>
  ) : (
    <MainApp clerk={null} />
  );

  return (
    <SafeAreaProvider>
      <ErrorBoundary>{body}</ErrorBoundary>
    </SafeAreaProvider>
  );
}

function MainAppWithClerk() {
  return <MainApp clerk={useClerkApi()} />;
}

/**
 * Desktop-parity entry: reconnect saved Mac pair → Threads / Agents / Settings.
 * Pairing (host + code) when disconnected. Optional Google/GitHub lives in Settings only.
 */
function MainApp({ clerk }: { clerk: ClerkApi | null }) {
  const state = useRigState();
  const [session, setSession] = useState<PairSession | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [tab, setTab] = useState<"threads" | "agents" | "settings">("threads");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("4580");
  const [token, setToken] = useState("");
  const [booting, setBooting] = useState(true);

  const applySession = useCallback((next: PairSession) => {
    void savePair(next);
    setSession(next);
    connect(next);
  }, []);

  useEffect(() => {
    void (async () => {
      const saved = await loadSavedPair();
      if (saved) {
        setHost(saved.host);
        setPort(String(saved.port));
        setToken(saved.token ?? "");
        // Prefer a fresh Clerk JWT when signed in; otherwise pair token.
        if (clerk?.isSignedIn) {
          try {
            const jwt = await clerk.getToken({ skipCache: true });
            if (jwt) {
              applySession({ ...saved, clerkJwt: jwt, token: saved.token || "" });
              setBooting(false);
              return;
            }
          } catch {
            // fall through to saved token
          }
        }
        applySession(saved);
      }
      setBooting(false);
    })();

    const handle = ({ url }: { url: string }) => {
      const pair = parsePairUrl(url);
      if (!pair) return;
      setHost(pair.host);
      setPort(String(pair.port));
      setToken(pair.token);
      applySession(pair);
    };
    const sub = Linking.addEventListener("url", handle);
    void Linking.getInitialURL().then((url) => {
      if (url) handle({ url });
    });
    return () => sub.remove();
  }, [applySession, clerk?.isSignedIn, clerk?.getToken]);

  const disconnectAll = () => {
    disconnect();
    void savePair(null);
    setSession(null);
    setThreadId(null);
  };

  if (booting) {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <Wordmark width={110} height={42} />
        <ActivityIndicator color={colors.accentSoft} style={{ marginTop: 20 }} />
      </SafeAreaView>
    );
  }

  if (state.status === "connecting" || (session && state.status === "error")) {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <Wordmark width={96} height={36} />
        <ActivityIndicator color={colors.accentSoft} style={{ marginTop: 16 }} />
        <Text style={styles.sub}>{state.error ?? `Connecting to ${session?.host ?? host}…`}</Text>
      </SafeAreaView>
    );
  }

  if (!session || state.status === "idle" || state.status === "error") {
    return (
      <ConnectScreen
        host={host}
        port={port}
        token={token}
        error={state.error}
        onChangeHost={setHost}
        onChangePort={setPort}
        onChangeToken={setToken}
        onConnect={() => {
          const p = Number(port);
          if (!host.trim() || !token.trim() || !Number.isFinite(p)) return;
          applySession({ host: host.trim(), port: p, token: token.trim() });
        }}
        onFindWithAccount={
          clerk
            ? async () => {
                if (!clerk.isSignedIn) {
                  Alert.alert(
                    "Sign in first",
                    "Open Settings → Account after you connect, or sign in below to find your Mac on Wi‑Fi.",
                  );
                  return;
                }
                const jwt = await clerk.getToken();
                if (!jwt || !clerk.userId) return;
                const hit = await findDesktopForAccount(clerk.userId, {
                  onProgress: () => {},
                });
                if (!hit) {
                  Alert.alert(
                    "Mac not found",
                    "Sign into the same Rig account on the Mac and enable Mobile (LAN).",
                  );
                  return;
                }
                applySession({
                  host: hit.host,
                  port: hit.info.port || 4580,
                  token: "",
                  clerkJwt: jwt,
                });
              }
            : undefined
        }
        accountSlot={clerk ? <AccountInline clerk={clerk} /> : null}
      />
    );
  }

  if (threadId) {
    return <ChatScreen threadId={threadId} state={state} onBack={() => setThreadId(null)} />;
  }

  if (tab === "agents") {
    return (
      <AgentsScreen
        state={state}
        onBack={() => setTab("threads")}
        onOpenSettings={() => setTab("settings")}
      />
    );
  }

  if (tab === "settings") {
    return (
      <SettingsScreen
        state={state}
        hostLabel={session.host}
        email={clerk?.email}
        onBack={() => setTab("threads")}
        onOpenAgents={() => setTab("agents")}
        onSignOut={() => {
          disconnectAll();
          void clerk?.signOut();
        }}
        accountSlot={clerk ? <AccountInline clerk={clerk} dense /> : null}
      />
    );
  }

  return (
    <ThreadsHome
      state={state}
      hostLabel={session.host}
      tab="threads"
      onOpenThread={(id) => setThreadId(id)}
      onOpenSettings={() => setTab("settings")}
      onOpenAgents={() => setTab("agents")}
    />
  );
}

type ClerkApi = {
  isSignedIn: boolean;
  isLoaded: boolean;
  userId: string | null | undefined;
  email?: string | null;
  getToken: (opts?: { skipCache?: boolean }) => Promise<string | null>;
  signOut: () => Promise<void>;
  startGoogle: () => Promise<void>;
  startGithub: () => Promise<void>;
};

function useClerkApi(): ClerkApi {
  const { isLoaded, isSignedIn, getToken, signOut, userId } = useAuth();
  const { user } = useUser();
  const { startSSOFlow } = useSSO();

  const start = async (which: "google" | "github") => {
    await WebBrowser.warmUpAsync().catch(() => {});
    const redirectUrl =
      Linking.createURL("callback", { scheme: "ai.rigcode.mobile" }) || OAUTH_REDIRECT;
    const { createdSessionId, setActive, authSessionResult } = await startSSOFlow({
      strategy: which === "google" ? "oauth_google" : "oauth_github",
      redirectUrl: redirectUrl.includes("://") ? redirectUrl : OAUTH_REDIRECT,
    });
    if (authSessionResult?.type === "cancel" || authSessionResult?.type === "dismiss") {
      throw new Error("Sign-in was cancelled");
    }
    if (createdSessionId && setActive) await setActive({ session: createdSessionId });
    else throw new Error("Sign-in didn’t finish — try again");
  };

  return {
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    userId,
    email: user?.primaryEmailAddress?.emailAddress ?? null,
    getToken: async (opts) => (await getToken(opts)) ?? null,
    signOut: async () => {
      await signOut();
    },
    startGoogle: () => start("google"),
    startGithub: () => start("github"),
  };
}

function ConnectScreen(props: {
  host: string;
  port: string;
  token: string;
  error?: string | null;
  onChangeHost: (t: string) => void;
  onChangePort: (t: string) => void;
  onChangeToken: (t: string) => void;
  onConnect: () => void;
  onFindWithAccount?: () => Promise<void>;
  accountSlot?: ReactNode;
}) {
  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.pad}>
        <View style={{ alignItems: "center", marginBottom: 8 }}>
          <Image
            source={require("./assets/icon.png")}
            style={{ width: 56, height: 56, borderRadius: 12, marginBottom: 14 }}
            accessibilityLabel="Rig"
          />
          <Wordmark width={120} height={46} />
        </View>
        <Text style={[styles.sub, { textAlign: "center" }]}>
          Same Wi‑Fi as your Mac. Pair from Settings → Mobile (QR or code) — no account required to
          start.
        </Text>
        <Field label="Host (Mac LAN IP)" value={props.host} onChangeText={props.onChangeHost} autoCapitalize="none" />
        <Field label="Port" value={props.port} onChangeText={props.onChangePort} keyboardType="number-pad" />
        <Field
          label="Pairing code"
          value={props.token}
          onChangeText={props.onChangeToken}
          autoCapitalize="none"
        />
        {props.error ? <Text style={styles.err}>{props.error}</Text> : null}
        <Pressable style={styles.btn} onPress={props.onConnect}>
          <Text style={styles.btnText}>Connect</Text>
        </Pressable>
        {props.onFindWithAccount ? (
          <Pressable
            style={[styles.btn, styles.btnSecondary, { marginTop: 10 }]}
            onPress={() => void props.onFindWithAccount?.()}
          >
            <Text style={styles.btnText}>Find Mac with same account</Text>
          </Pressable>
        ) : null}
        {props.accountSlot}
      </View>
    </SafeAreaView>
  );
}

/** Optional Account (Google/GitHub) — mirrors desktop Settings → Account, never a launch gate. */
function AccountInline({ clerk, dense }: { clerk: ClerkApi; dense?: boolean }) {
  const [busy, setBusy] = useState<"google" | "github" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (clerk.isSignedIn) {
    return (
      <View style={{ marginTop: dense ? 12 : 24 }}>
        <Text style={styles.label}>Account</Text>
        <Text style={styles.rowMeta}>{clerk.email ?? "Signed in"}</Text>
        <Pressable
          onPress={() => {
            void clerk.signOut();
          }}
          style={{ marginTop: 8 }}
        >
          <Text style={styles.link}>Sign out</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ marginTop: dense ? 12 : 28 }}>
      <Text style={styles.label}>Account (optional)</Text>
      <Text style={[styles.rowMeta, { marginBottom: 10 }]}>
        Same Google/GitHub as on the Mac — only if you want LAN auto-discover.
      </Text>
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <Pressable
        style={[styles.btn, styles.btnOutline]}
        disabled={!!busy}
        onPress={() => {
          setBusy("google");
          setErr(null);
          void clerk
            .startGoogle()
            .catch((e) => setErr(e instanceof Error ? e.message : "Sign-in failed"))
            .finally(() => setBusy(null));
        }}
      >
        <Text style={styles.btnText}>{busy === "google" ? "Opening Google…" : "Google"}</Text>
      </Pressable>
      <Pressable
        style={[styles.btn, styles.btnOutline, { marginTop: 8 }]}
        disabled={!!busy}
        onPress={() => {
          setBusy("github");
          setErr(null);
          void clerk
            .startGithub()
            .catch((e) => setErr(e instanceof Error ? e.message : "Sign-in failed"))
            .finally(() => setBusy(null));
        }}
      >
        <Text style={styles.btnText}>{busy === "github" ? "Opening GitHub…" : "GitHub"}</Text>
      </Pressable>
    </View>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  autoCapitalize?: "none" | "sentences";
  keyboardType?: "default" | "number-pad";
}) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        style={styles.field}
        value={props.value}
        onChangeText={props.onChangeText}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={false}
        keyboardType={props.keyboardType}
        placeholderTextColor="#71717a"
      />
    </View>
  );
}
