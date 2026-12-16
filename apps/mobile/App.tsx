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
import { styles } from "./src/theme";

WebBrowser.maybeCompleteAuthSession();
void SplashScreen.preventAutoHideAsync().catch(() => {});

const STORAGE_KEY = "rig.pair";
const CLERK_KEY = (process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "").trim();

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
          <Text style={styles.title}>Something broke</Text>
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

  const body = !CLERK_KEY.startsWith("pk_") ? (
    <LegacyPairApp />
  ) : (
    <ClerkProvider publishableKey={CLERK_KEY} tokenCache={tokenCache}>
      <ClerkRoot />
    </ClerkProvider>
  );

  return (
    <SafeAreaProvider>
      <ErrorBoundary>{body}</ErrorBoundary>
    </SafeAreaProvider>
  );
}

function ClerkRoot() {
  const { isLoaded, isSignedIn } = useAuth();
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 10_000);
    return () => clearTimeout(t);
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
  if (!isLoaded && timedOut) {
    return (
      <LegacyPairApp subtitle="Sign-in didn't load (network?). Pair with host + code, or check Wi‑Fi and reopen." />
    );
  }
  if (!isLoaded) {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <ActivityIndicator color="#7dd3fc" />
        <Text style={styles.sub}>Starting…</Text>
      </SafeAreaView>
    );
  }
  if (!isSignedIn) return <WelcomeScreen />;
  return <SignedInApp />;
}

/** Deep-link Clerk returns to after Google/GitHub — must match AndroidManifest schemes. */
const OAUTH_REDIRECT = "ai.rigcode.mobile://callback";

function WelcomeScreen() {
  const { startSSOFlow } = useSSO();
  const [busy, setBusy] = useState<"google" | "github" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  useEffect(() => {
    void WebBrowser.warmUpAsync().catch(() => {});
    return () => {
      void WebBrowser.coolDownAsync().catch(() => {});
    };
  }, []);

  const oauth = async (which: "google" | "github") => {
    setBusy(which);
    setErr(null);
    try {
      // Prefer the exact allowlisted scheme; fall back to Linking if Clerk rejects it.
      const redirectUrl =
        Linking.createURL("callback", { scheme: "ai.rigcode.mobile" }) || OAUTH_REDIRECT;
      const { createdSessionId, setActive, authSessionResult } = await startSSOFlow({
        strategy: which === "google" ? "oauth_google" : "oauth_github",
        redirectUrl: redirectUrl.includes("://") ? redirectUrl : OAUTH_REDIRECT,
      });
      if (authSessionResult?.type === "cancel" || authSessionResult?.type === "dismiss") {
        setErr("Sign-in was cancelled");
        return;
      }
      if (createdSessionId && setActive) {
        await setActive({ session: createdSessionId });
        return;
      }
      // Some Clerk builds return the session only via the redirect URL params.
      if (!createdSessionId) {
        setErr("Sign-in didn’t finish — try again. If the browser stayed open, close it and return to Rig.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sign-in failed");
    } finally {
      setBusy(null);
    }
  };

  if (advanced) {
    return (
      <LegacyPairApp
        onBack={() => setAdvanced(false)}
        subtitle="Advanced: pair with host + code (same as before)."
      />
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={[styles.pad, styles.center, { flex: 1 }]}>
        <Image
          source={require("./assets/icon.png")}
          style={{ width: 72, height: 72, borderRadius: 16, marginBottom: 20 }}
          accessibilityLabel="Rig"
        />
        <Text style={[styles.title, { textAlign: "center" }]}>Rig</Text>
        <Text style={[styles.sub, { textAlign: "center", maxWidth: 320 }]}>
          Same account as on your Mac. Sign in once — we’ll find the desktop on this Wi‑Fi and open
          your threads.
        </Text>
        {err ? <Text style={[styles.err, { textAlign: "center" }]}>{err}</Text> : null}
        <View style={{ width: "100%", maxWidth: 360, marginTop: 8, gap: 10 }}>
          <Pressable style={styles.btn} disabled={!!busy} onPress={() => void oauth("google")}>
            <Text style={styles.btnText}>
              {busy === "google" ? "Opening Google…" : "Continue with Google"}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.btn, styles.btnSecondary]}
            disabled={!!busy}
            onPress={() => void oauth("github")}
          >
            <Text style={styles.btnText}>
              {busy === "github" ? "Opening GitHub…" : "Continue with GitHub"}
            </Text>
          </Pressable>
        </View>
        <Pressable onPress={() => setAdvanced(true)} style={{ marginTop: 28 }}>
          <Text style={styles.link}>Use pairing code instead</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function SignedInApp() {
  const { user } = useUser();
  const { getToken, signOut } = useAuth();
  const state = useRigState();
  const [session, setSession] = useState<PairSession | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [tab, setTab] = useState<"threads" | "agents" | "settings">("threads");
  const [phase, setPhase] = useState<"discover" | "ready" | "manual">("discover");
  const [progress, setProgress] = useState("Looking for your Mac…");
  const [err, setErr] = useState<string | null>(null);

  const applySession = useCallback((next: PairSession) => {
    void savePair(next);
    setSession(next);
    connect(next);
    setPhase("ready");
  }, []);

  const discover = useCallback(async () => {
    if (!user?.id) return;
    setPhase("discover");
    setErr(null);
    setProgress("Looking for your Mac on this Wi‑Fi…");
    try {
      const jwt = await getToken();
      if (!jwt) throw new Error("No Clerk session token");
      const hit = await findDesktopForAccount(user.id, { onProgress: setProgress });
      if (!hit) {
        setPhase("manual");
        setErr("Couldn't find a Rig desktop signed in as you on this Wi‑Fi. Enable Mobile on the Mac, or enter host manually.");
        return;
      }
      applySession({
        host: hit.host,
        port: hit.info.port || 4580,
        token: "",
        clerkJwt: jwt,
      });
    } catch (e) {
      setPhase("manual");
      setErr(e instanceof Error ? e.message : "Discovery failed");
    }
  }, [user?.id, getToken, applySession]);

  useEffect(() => {
    void (async () => {
      const saved = await loadSavedPair();
      if (saved?.clerkJwt || saved?.token) {
        // Refresh JWT if we have a Clerk session.
        try {
          const jwt = await getToken({ skipCache: true });
          if (jwt) {
            applySession({ ...saved, clerkJwt: jwt, token: saved.token || "" });
            return;
          }
        } catch {}
        if (saved.token) {
          applySession(saved);
          return;
        }
      }
      await discover();
    })();
  }, [discover, getToken, applySession]);

  const signOutAll = () => {
    disconnect();
    void savePair(null);
    setSession(null);
    setThreadId(null);
    void signOut();
  };

  if (phase === "discover" || (state.status === "connecting" && !session)) {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <ActivityIndicator color="#7dd3fc" />
        <Text style={styles.sub}>{progress}</Text>
        <Text style={[styles.sub, { marginTop: 0 }]}>{user?.primaryEmailAddress?.emailAddress}</Text>
      </SafeAreaView>
    );
  }

  // Reconnecting with a known session — stay in-app, don't bounce to manual form.
  if (session && (state.status === "connecting" || state.status === "error")) {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <ActivityIndicator color="#7dd3fc" />
        <Text style={styles.sub}>{state.error ?? `Connecting to ${session.host}…`}</Text>
        <Pressable onPress={signOutAll} style={{ marginTop: 16 }}>
          <Text style={styles.link}>Sign out</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  if (phase === "manual" || !session || state.status === "idle") {
    return (
      <ManualConnect
        email={user?.primaryEmailAddress?.emailAddress}
        error={err ?? state.error}
        onRetry={() => void discover()}
        onConnect={async (host, port) => {
          const jwt = await getToken();
          if (!jwt) {
            setErr("No Clerk session");
            return;
          }
          applySession({ host, port, token: "", clerkJwt: jwt });
        }}
        onSignOut={signOutAll}
      />
    );
  }

  if (threadId) {
    return (
      <ChatScreen threadId={threadId} state={state} onBack={() => setThreadId(null)} />
    );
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
        email={user?.primaryEmailAddress?.emailAddress}
        onBack={() => setTab("threads")}
        onOpenAgents={() => setTab("agents")}
        onSignOut={signOutAll}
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

function ManualConnect(props: {
  email?: string | null;
  error?: string | null;
  onRetry: () => void;
  onConnect: (host: string, port: number) => Promise<void>;
  onSignOut: () => void;
}) {
  const [host, setHost] = useState("");
  const [port, setPort] = useState("4580");
  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.pad}>
        <Text style={styles.title}>Connect</Text>
        <Text style={styles.sub}>
          Signed in as {props.email ?? "you"}. Enter your Mac's LAN IP (Settings → Mobile shows it),
          with Mobile access on.
        </Text>
        {props.error ? <Text style={styles.err}>{props.error}</Text> : null}
        <Field label="Host (Mac LAN IP)" value={host} onChangeText={setHost} autoCapitalize="none" />
        <Field label="Port" value={port} onChangeText={setPort} keyboardType="number-pad" />
        <Pressable
          style={styles.btn}
          onPress={() => {
            const p = Number(port);
            if (!host.trim() || !Number.isFinite(p)) return;
            void props.onConnect(host.trim(), p);
          }}
        >
          <Text style={styles.btnText}>Connect</Text>
        </Pressable>
        <Pressable onPress={props.onRetry} style={{ marginTop: 16 }}>
          <Text style={styles.link}>Scan Wi‑Fi again</Text>
        </Pressable>
        <Pressable onPress={props.onSignOut} style={{ marginTop: 12 }}>
          <Text style={styles.link}>Sign out</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

/** Fallback when Clerk isn't configured — original host + pairing code flow. */
function LegacyPairApp(props?: { onBack?: () => void; subtitle?: string }) {
  const state = useRigState();
  const [session, setSession] = useState<PairSession | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [tab, setTab] = useState<"threads" | "agents" | "settings">("threads");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("4580");
  const [token, setToken] = useState("");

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
        setToken(saved.token);
        applySession(saved);
      }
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
  }, [applySession]);

  const disconnectAll = () => {
    disconnect();
    void savePair(null);
    setSession(null);
    setThreadId(null);
  };

  if (state.status === "connecting" || (session && state.status === "error")) {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <ActivityIndicator color="#7dd3fc" />
        <Text style={styles.sub}>
          {state.error ?? `Connecting to ${session?.host ?? host}…`}
        </Text>
      </SafeAreaView>
    );
  }

  if (!session || state.status === "idle" || state.status === "error") {
    return (
      <SafeAreaView style={styles.root}>
        <StatusBar style="light" />
        <View style={styles.pad}>
          {props?.onBack ? (
            <Pressable onPress={props.onBack} style={{ marginBottom: 12 }}>
              <Text style={styles.link}>← Back</Text>
            </Pressable>
          ) : null}
          <Text style={styles.title}>Rig</Text>
          <Text style={styles.sub}>
            {props?.subtitle ??
              "Pair with the desktop app on the same Wi‑Fi. Settings → Mobile → scan the QR, or enter host and code. (Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY for Google/GitHub sign-in.)"}
          </Text>
          <Field label="Host (Mac LAN IP)" value={host} onChangeText={setHost} autoCapitalize="none" />
          <Field label="Port" value={port} onChangeText={setPort} keyboardType="number-pad" />
          <Field label="Pairing code" value={token} onChangeText={setToken} autoCapitalize="none" />
          {state.error ? <Text style={styles.err}>{state.error}</Text> : null}
          <Pressable
            style={styles.btn}
            onPress={() => {
              const p = Number(port);
              if (!host.trim() || !token.trim() || !Number.isFinite(p)) return;
              applySession({ host: host.trim(), port: p, token: token.trim() });
            }}
          >
            <Text style={styles.btnText}>Connect</Text>
          </Pressable>
        </View>
      </SafeAreaView>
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
        onBack={() => setTab("threads")}
        onOpenAgents={() => setTab("agents")}
        onSignOut={disconnectAll}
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
