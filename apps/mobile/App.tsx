import { ClerkProvider, useAuth, useSSO, useUser } from "@clerk/expo";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import * as WebBrowser from "expo-web-browser";
import { StatusBar } from "expo-status-bar";
import { Component, useCallback, useEffect, useMemo, useState, type ErrorInfo, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  connect,
  disconnect,
  getState,
  loadThread,
  request,
  subscribe,
  type RigState,
} from "./src/connection";
import { findDesktopForAccount } from "./src/discover";
import { tokenCache } from "./src/tokenCache";
import type { PairSession, Thread, ThreadEvent } from "./src/types";
import { checkMobileUpdate, openMobileUpdate } from "./src/updates";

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

function WelcomeScreen() {
  const { startSSOFlow } = useSSO();
  const [busy, setBusy] = useState<"google" | "github" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  const oauth = async (which: "google" | "github") => {
    setBusy(which);
    setErr(null);
    try {
      // Exact allowlisted URL (Linking.createURL can emit /// which Clerk rejects).
      const { createdSessionId, setActive } = await startSSOFlow({
        strategy: which === "google" ? "oauth_google" : "oauth_github",
        redirectUrl: "ai.rigcode.mobile://callback",
      });
      if (createdSessionId && setActive) await setActive({ session: createdSessionId });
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
      <View style={styles.pad}>
        <Text style={styles.title}>Rig</Text>
        <Text style={styles.sub}>
          Sign in with the same Google or GitHub account as on your Mac. We'll find Rig on this
          Wi‑Fi and sync threads from the desktop.
        </Text>
        {err ? <Text style={styles.err}>{err}</Text> : null}
        <Pressable
          style={styles.btn}
          disabled={!!busy}
          onPress={() => void oauth("google")}
        >
          <Text style={styles.btnText}>{busy === "google" ? "Opening Google…" : "Continue with Google"}</Text>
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
        <Pressable onPress={() => setAdvanced(true)} style={{ marginTop: 20 }}>
          <Text style={styles.link}>Advanced: pair with QR / code</Text>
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

  const threads = useMemo(() => {
    return Object.values(state.threads)
      .filter((t) => !t.archivedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [state.threads]);

  if (phase === "discover" || state.status === "connecting") {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <ActivityIndicator color="#7dd3fc" />
        <Text style={styles.sub}>{progress}</Text>
        <Text style={[styles.sub, { marginTop: 0 }]}>{user?.primaryEmailAddress?.emailAddress}</Text>
      </SafeAreaView>
    );
  }

  if (phase === "manual" || !session || state.status === "idle" || state.status === "error") {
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
        onSignOut={() => {
          disconnect();
          void savePair(null);
          void signOut();
        }}
      />
    );
  }

  if (threadId) {
    return (
      <ChatScreen
        threadId={threadId}
        state={state}
        onBack={() => setThreadId(null)}
        onDisconnect={() => {
          disconnect();
          void savePair(null);
          setSession(null);
          setThreadId(null);
          void signOut();
        }}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Threads</Text>
          <Text style={styles.sub}>
            {state.server?.version ? `Rig ${state.server.version} · ` : ""}
            {session.host}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            disconnect();
            void savePair(null);
            setSession(null);
            void signOut();
          }}
        >
          <Text style={styles.link}>Sign out</Text>
        </Pressable>
      </View>
      <FlatList
        data={threads}
        keyExtractor={(t) => t.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.sub}>No threads yet on this Mac.</Text>}
        renderItem={({ item }) => (
          <ThreadRow
            thread={item}
            projectName={state.projects[item.projectId]?.name}
            onPress={() => setThreadId(item.id)}
          />
        )}
      />
    </SafeAreaView>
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

  const threads = useMemo(() => {
    return Object.values(state.threads)
      .filter((t) => !t.archivedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [state.threads]);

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
            <Text style={styles.btnText}>
              {state.status === "connecting" ? "Connecting…" : "Connect"}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (state.status === "connecting") {
    return (
      <SafeAreaView style={[styles.root, styles.center]}>
        <ActivityIndicator color="#7dd3fc" />
        <Text style={styles.sub}>Connecting to {session.host}…</Text>
      </SafeAreaView>
    );
  }

  if (threadId) {
    return (
      <ChatScreen
        threadId={threadId}
        state={state}
        onBack={() => setThreadId(null)}
        onDisconnect={() => {
          disconnect();
          void savePair(null);
          setSession(null);
          setThreadId(null);
        }}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Threads</Text>
          <Text style={styles.sub}>
            {state.server?.version ? `Rig ${state.server.version} · ` : ""}
            {session.host}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            disconnect();
            void savePair(null);
            setSession(null);
          }}
        >
          <Text style={styles.link}>Disconnect</Text>
        </Pressable>
      </View>
      <FlatList
        data={threads}
        keyExtractor={(t) => t.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.sub}>No threads yet on this Mac.</Text>}
        renderItem={({ item }) => (
          <ThreadRow
            thread={item}
            projectName={state.projects[item.projectId]?.name}
            onPress={() => setThreadId(item.id)}
          />
        )}
      />
    </SafeAreaView>
  );
}

function ThreadRow({
  thread,
  projectName,
  onPress,
}: {
  thread: Thread;
  projectName?: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.row} onPress={onPress}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {thread.title}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {projectName ?? "Project"} · {thread.provider}
          {thread.status === "running" ? " · running" : ""}
        </Text>
      </View>
    </Pressable>
  );
}

function ChatScreen({
  threadId,
  state,
  onBack,
  onDisconnect,
}: {
  threadId: string;
  state: RigState;
  onBack: () => void;
  onDisconnect: () => void;
}) {
  const thread = state.threads[threadId];
  const [draft, setDraft] = useState("");
  const events = state.events[threadId] ?? [];
  const streaming = state.streaming[threadId] ?? "";

  useEffect(() => {
    void loadThread(threadId).catch(() => {});
  }, [threadId]);

  const lines = useMemo(() => {
    const out: { key: string; role: "user" | "assistant" | "meta"; text: string }[] = [];
    for (const e of events) {
      const line = eventLine(e);
      if (line) out.push({ key: String(e.seq), ...line });
    }
    if (streaming) out.push({ key: "live", role: "assistant", text: streaming });
    return out;
  }, [events, streaming]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    try {
      await request({ type: "turn.send", threadId, text });
    } catch (err) {
      setDraft(text);
      console.warn(err);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <Pressable onPress={onBack}>
            <Text style={styles.link}>← Threads</Text>
          </Pressable>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {thread?.title ?? "Thread"}
          </Text>
          <Pressable onPress={onDisconnect}>
            <Text style={styles.link}>Out</Text>
          </Pressable>
        </View>
        <FlatList
          data={lines}
          keyExtractor={(l) => l.key}
          contentContainerStyle={styles.chat}
          renderItem={({ item }) => (
            <View
              style={[
                styles.bubble,
                item.role === "user" && styles.bubbleUser,
                item.role === "meta" && styles.bubbleMeta,
              ]}
            >
              <Text
                style={[
                  styles.bubbleText,
                  item.role === "user" && styles.bubbleTextUser,
                  item.role === "meta" && styles.bubbleTextMeta,
                ]}
              >
                {item.text}
              </Text>
            </View>
          )}
        />
        <View style={styles.composer}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Message…"
            placeholderTextColor="#71717a"
            multiline
          />
          <Pressable style={styles.send} onPress={() => void send()}>
            <Text style={styles.btnText}>Send</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function eventLine(e: ThreadEvent): { role: "user" | "assistant" | "meta"; text: string } | null {
  if (e.type === "user.message" && e.text) return { role: "user", text: e.text };
  if (e.type === "assistant.text" && e.text) return { role: "assistant", text: e.text };
  if (e.type === "notice" && e.text) return { role: "meta", text: e.text };
  if (e.type === "tool.call") {
    const name = typeof e.name === "string" ? e.name : "tool";
    return { role: "meta", text: `▸ ${name}` };
  }
  if (e.type === "approval.requested") {
    const name = typeof e.toolName === "string" ? e.toolName : "action";
    return { role: "meta", text: `Needs approval: ${name}` };
  }
  return null;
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

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0a0a0a" },
  center: { alignItems: "center", justifyContent: "center", gap: 12 },
  pad: { flex: 1, padding: 24, justifyContent: "center" },
  title: { color: "#fafafa", fontSize: 28, fontWeight: "700", letterSpacing: -0.5 },
  headerTitle: {
    flex: 1,
    color: "#fafafa",
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
    marginHorizontal: 8,
  },
  sub: { color: "#a1a1aa", fontSize: 14, marginTop: 6, marginBottom: 20, lineHeight: 20 },
  label: { color: "#a1a1aa", fontSize: 12, marginBottom: 6 },
  field: {
    borderWidth: 1,
    borderColor: "#27272a",
    backgroundColor: "#18181b",
    color: "#fafafa",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  btn: {
    marginTop: 8,
    backgroundColor: "#0284c7",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnSecondary: { backgroundColor: "#27272a" },
  btnText: { color: "#fff", fontWeight: "600", fontSize: 16 },
  err: { color: "#f87171", marginBottom: 8 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#27272a",
  },
  link: { color: "#7dd3fc", fontSize: 15, fontWeight: "500" },
  list: { paddingHorizontal: 16, paddingVertical: 8 },
  row: {
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#27272a",
  },
  rowTitle: { color: "#fafafa", fontSize: 16, fontWeight: "600" },
  rowMeta: { color: "#71717a", fontSize: 12, marginTop: 4 },
  chat: { padding: 16, paddingBottom: 24 },
  bubble: {
    alignSelf: "flex-start",
    maxWidth: "92%",
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: "#18181b",
  },
  bubbleUser: { alignSelf: "flex-end", backgroundColor: "#1e3a5f" },
  bubbleMeta: { backgroundColor: "transparent", paddingHorizontal: 4 },
  bubbleText: { color: "#e4e4e7", fontSize: 15, lineHeight: 22 },
  bubbleTextUser: { color: "#f0f9ff" },
  bubbleTextMeta: { color: "#71717a", fontSize: 13 },
  composer: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#27272a",
    alignItems: "flex-end",
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: "#27272a",
    backgroundColor: "#18181b",
    color: "#fafafa",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  send: {
    backgroundColor: "#0284c7",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
});
