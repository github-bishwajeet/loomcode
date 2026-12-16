import { ClerkProvider, useAuth, useSSO, useUser } from "@clerk/expo";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import * as WebBrowser from "expo-web-browser";
import {
  Component,
  type ErrorInfo,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  connect,
  disconnect,
  getState,
  setJwtProvider,
  subscribe,
  type RigState,
} from "./src/connection";
import { findDesktopForAccount } from "./src/discover";
import { AgentsScreen } from "./src/screens/AgentsScreen";
import { ChatScreen } from "./src/screens/ChatScreen";
import { ScanScreen } from "./src/screens/ScanScreen";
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
 * Desktop parity: always open into Threads / Agents / Settings.
 * Mac pair + Account live in Settings only — never a launch gate.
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
  const [finding, setFinding] = useState(false);
  const [scanning, setScanning] = useState(false);
  const initialUrlHandled = useRef(false);

  const connected = state.status === "connected";

  const applySession = useCallback((next: PairSession) => {
    void savePair(next);
    setSession(next);
    connect(next);
  }, []);

  // Latest Clerk API for async code. `useClerkApi` returns new functions every render, so it must
  // never be an effect dependency: that re-ran startup on each render and reconnected in a loop.
  const clerkRef = useRef(clerk);
  clerkRef.current = clerk;
  useEffect(() => {
    setJwtProvider(async () => {
      const c = clerkRef.current;
      return c?.isSignedIn ? c.getToken({ skipCache: true }) : null;
    });
    return () => setJwtProvider(null);
  }, []);

  // Startup, once: reconnect to the saved Mac.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const saved = await loadSavedPair();
      if (saved) {
        setHost(saved.host);
        setPort(String(saved.port));
        setToken(saved.token ?? "");
        const c = clerkRef.current;
        if (c?.isSignedIn) {
          try {
            const jwt = await c.getToken({ skipCache: true });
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
  }, [applySession]);

  // Pairing links (rigcode://pair?…): the one that opened the app, then any while it runs.
  useEffect(() => {
    const handle = ({ url }: { url: string }) => {
      const pair = parsePairUrl(url);
      if (!pair) return;
      setHost(pair.host);
      setPort(String(pair.port));
      setToken(pair.token);
      applySession(pair);
      setTab("threads");
    };
    const sub = Linking.addEventListener("url", handle);
    if (!initialUrlHandled.current) {
      initialUrlHandled.current = true;
      void Linking.getInitialURL().then((url) => {
        if (url) handle({ url });
      });
    }
    return () => sub.remove();
  }, [applySession]);

  /** A scanned QR: connect if it's a Rig pairing code. */
  const onScanned = (text: string) => {
    const pair = parsePairUrl(text);
    if (!pair) return false;
    setHost(pair.host);
    setPort(String(pair.port));
    setToken(pair.token);
    applySession(pair);
    setScanning(false);
    setTab("threads");
    return true;
  };

  const disconnectMac = () => {
    disconnect();
    void savePair(null);
    setSession(null);
    setThreadId(null);
  };

  const doConnect = () => {
    const p = Number(port);
    if (!host.trim() || !token.trim() || !Number.isFinite(p)) {
      Alert.alert("Missing fields", "Enter Mac LAN IP and pairing code from Settings → Mobile.");
      return;
    }
    applySession({ host: host.trim(), port: p, token: token.trim() });
  };

  const findWithAccount = async (silent = false) => {
    if (!clerk) return;
    if (!clerk.isSignedIn) {
      if (silent) return;
      Alert.alert("Sign in first", "Use Account below, then find your Mac on Wi‑Fi.");
      return;
    }
    setFinding(true);
    try {
      const jwt = await clerk.getToken();
      if (!jwt || !clerk.userId) return;
      const hit = await findDesktopForAccount(clerk.userId, { onProgress: () => {} });
      if (!hit) {
        if (silent) return;
        Alert.alert(
          "Mac not found",
          "Sign into the same Rig account on the Mac and enable Mobile (LAN).",
        );
        return;
      }
      setHost(hit.host);
      setPort(String(hit.info.port || 4580));
      applySession({
        host: hit.host,
        port: hit.info.port || 4580,
        token: "",
        clerkJwt: jwt,
      });
    } finally {
      setFinding(false);
    }
  };

  // Signed in with the same account as the Mac: find it on this Wi‑Fi without asking, at launch
  // and whenever the saved address stops answering (e.g. the Mac got a new IP).
  const autoTried = useRef<string | null>(null);
  useEffect(() => {
    if (booting || !clerk?.isSignedIn || finding) return;
    if (state.status === "connected" || state.status === "connecting") return;
    const key = `${clerk.userId}:${state.status}:${session?.host ?? ""}`;
    if (autoTried.current === key) return;
    autoTried.current = key;
    void findWithAccount(true);
  });

  if (scanning) {
    return <ScanScreen onCode={onScanned} onCancel={() => setScanning(false)} />;
  }

  if (booting) {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <Wordmark width={110} height={42} />
        <ActivityIndicator color={colors.accentSoft} style={{ marginTop: 20 }} />
      </SafeAreaView>
    );
  }

  if (threadId) {
    return (
      <ChatScreen
        threadId={threadId}
        state={state}
        connected={connected}
        onBack={() => setThreadId(null)}
        onOpenSettings={() => {
          setThreadId(null);
          setTab("settings");
        }}
      />
    );
  }

  if (tab === "agents") {
    return (
      <AgentsScreen
        state={state}
        connected={connected}
        onBack={() => setTab("threads")}
        onOpenSettings={() => setTab("settings")}
      />
    );
  }

  if (tab === "settings") {
    return (
      <SettingsScreen
        state={state}
        hostLabel={connected ? session?.host ?? host : "Not connected"}
        connected={connected}
        connecting={state.status === "connecting"}
        email={clerk?.email}
        host={host}
        port={port}
        token={token}
        pairError={state.error}
        finding={finding}
        onChangeHost={setHost}
        onChangePort={setPort}
        onChangeToken={setToken}
        onConnect={doConnect}
        onFindWithAccount={clerk ? () => void findWithAccount() : undefined}
        onScan={() => setScanning(true)}
        onDisconnectMac={disconnectMac}
        onBack={() => setTab("threads")}
        onOpenAgents={() => setTab("agents")}
        accountSlot={clerk ? <AccountInline clerk={clerk} dense /> : null}
      />
    );
  }

  return (
    <ThreadsHome
      state={state}
      hostLabel={connected ? session?.host ?? host : "Not connected"}
      connected={connected}
      connecting={state.status === "connecting"}
      tab="threads"
      onOpenThread={(id) => setThreadId(id)}
      onOpenSettings={() => setTab("settings")}
      onScan={() => setScanning(true)}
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

/** Optional Account (Google/GitHub) — Settings only, never a launch gate. */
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
        Same Google/GitHub as on the Mac — for LAN auto-discover and sync.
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
