import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { loadThread, request, type RigState } from "../connection";
import {
  APPROVAL_MODES,
  DEFAULT_APPROVAL_OPTIONS,
  type ApprovalMode,
  type ApprovalOption,
  type ThreadEvent,
} from "../types";
import { colors, styles } from "../theme";

type Line =
  | { key: string; kind: "bubble"; role: "user" | "assistant" | "meta"; text: string }
  | { key: string; kind: "approval"; event: ThreadEvent };

export function ChatScreen({
  threadId,
  state,
  connected,
  onBack,
  onOpenSettings,
}: {
  threadId: string;
  state: RigState;
  connected: boolean;
  onBack: () => void;
  onOpenSettings?: () => void;
}) {
  const isLocal = threadId.startsWith("local:");
  const thread = state.threads[threadId];
  const [draft, setDraft] = useState("");
  const [busyMode, setBusyMode] = useState(false);
  const [stopping, setStopping] = useState(false);
  const listRef = useRef<FlatList>(null);
  const events = state.events[threadId] ?? [];
  const streaming = state.streaming[threadId] ?? "";
  const running = thread?.status === "running";
  const canSend = connected && !isLocal;

  const resolved = useMemo(() => {
    const map = new Map<string, { decision: "allow" | "deny" }>();
    for (const e of events) {
      if (e.type === "approval.resolved" && typeof e.approvalId === "string") {
        map.set(e.approvalId, {
          decision: (e as { decision?: "allow" | "deny" }).decision === "deny" ? "deny" : "allow",
        });
      }
    }
    return map;
  }, [events]);

  useEffect(() => {
    if (isLocal || !connected) return;
    void loadThread(threadId).catch(() => {});
  }, [threadId, isLocal, connected]);

  const lines = useMemo(() => {
    const out: Line[] = [];
    for (const e of events) {
      if (e.type === "approval.requested" && e.approvalId) {
        if (resolved.has(e.approvalId)) {
          const d = resolved.get(e.approvalId)!;
          out.push({
            key: `ar-${e.seq}`,
            kind: "bubble",
            role: "meta",
            text: `${d.decision === "allow" ? "Allowed" : "Denied"}: ${e.title ?? e.toolName ?? "action"}`,
          });
          continue;
        }
        if (running) {
          out.push({ key: `ap-${e.seq}`, kind: "approval", event: e });
        }
        continue;
      }
      const line = eventLine(e);
      if (line) out.push({ key: String(e.seq), kind: "bubble", ...line });
    }
    if (streaming) out.push({ key: "live", kind: "bubble", role: "assistant", text: streaming });
    return out;
  }, [events, streaming, resolved, running]);

  useEffect(() => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, [lines.length, streaming]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    if (!canSend) {
      Alert.alert(
        "Connect to Mac",
        "Agents run on your Mac. Open Settings to pair, then send from a Mac thread.",
        onOpenSettings
          ? [
              { text: "Cancel", style: "cancel" },
              { text: "Settings", onPress: onOpenSettings },
            ]
          : [{ text: "OK" }],
      );
      return;
    }
    setDraft("");
    try {
      await request({ type: "turn.send", threadId, text });
    } catch (err) {
      setDraft(text);
      Alert.alert("Couldn't send", err instanceof Error ? err.message : "Try again");
    }
  };

  const stop = async () => {
    setStopping(true);
    try {
      await request({ type: "turn.interrupt", threadId });
    } catch (err) {
      Alert.alert("Couldn't stop", err instanceof Error ? err.message : "Try again");
    } finally {
      setStopping(false);
    }
  };

  const setMode = async (mode: ApprovalMode) => {
    if (!thread || thread.mode === mode) return;
    setBusyMode(true);
    try {
      await request({ type: "thread.setMode", threadId, mode });
    } catch (err) {
      Alert.alert("Couldn't change mode", err instanceof Error ? err.message : "Try again");
    } finally {
      setBusyMode(false);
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
            {thread?.title ?? (isLocal ? "New thread" : "Thread")}
          </Text>
          {running ? (
            <Pressable onPress={() => void stop()} disabled={stopping}>
              <Text style={[styles.link, { color: colors.danger }]}>
                {stopping ? "…" : "Stop"}
              </Text>
            </Pressable>
          ) : (
            <Text style={{ width: 40 }} />
          )}
        </View>

        <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 }}>
          <Text style={styles.rowMeta}>
            {!canSend
              ? isLocal
                ? "Draft on phone · connect Mac to run"
                : `Offline · ${thread?.provider ?? "agent"} · reconnects when your Mac is reachable`
              : `${thread?.provider ?? "agent"}${thread?.model ? ` · ${thread.model}` : ""}${
                  running ? " · running" : ""
                }`}
          </Text>
          {canSend ? (
            <View style={styles.chipRow}>
              {APPROVAL_MODES.map((m) => {
                const on = (thread?.mode ?? "ask") === m.id;
                return (
                  <Pressable
                    key={m.id}
                    style={[styles.chip, on && styles.chipOn]}
                    disabled={busyMode}
                    onPress={() => void setMode(m.id)}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{m.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : onOpenSettings ? (
            <Pressable onPress={onOpenSettings} style={{ marginTop: 8 }}>
              <Text style={styles.link}>Connect to Mac in Settings →</Text>
            </Pressable>
          ) : null}
        </View>

        <FlatList
          ref={listRef}
          data={lines}
          keyExtractor={(l) => l.key}
          contentContainerStyle={styles.chat}
          renderItem={({ item }) => {
            if (item.kind === "approval") {
              return <ApprovalCard event={item.event} threadId={threadId} />;
            }
            return (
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
            );
          }}
        />

        <View style={styles.composer}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Message…"
            placeholderTextColor={colors.faint}
            multiline
          />
          {running ? (
            <Pressable style={[styles.send, { backgroundColor: colors.border }]} onPress={() => void stop()}>
              <Text style={styles.btnText}>Stop</Text>
            </Pressable>
          ) : (
            <Pressable style={styles.send} onPress={() => void send()}>
              <Text style={styles.btnText}>Send</Text>
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function ApprovalCard({ event, threadId }: { event: ThreadEvent; threadId: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const options: ApprovalOption[] =
    event.options && event.options.length > 0 ? event.options : DEFAULT_APPROVAL_OPTIONS;
  const title = event.title || event.toolName || "action";
  const detail =
    event.toolName && event.input
      ? summarizeInput(event.toolName, event.input)
      : event.toolName || "";

  const respond = async (o: ApprovalOption) => {
    setBusy(o.id);
    try {
      await request({
        type: "approval.respond",
        threadId,
        approvalId: String(event.approvalId),
        decision: o.kind,
        optionId: o.id,
      });
    } catch (err) {
      Alert.alert("Couldn't respond", err instanceof Error ? err.message : "Try again");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Needs approval: {title}</Text>
      {detail ? <Text style={styles.cardBody}>{detail}</Text> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map((o) => (
          <Pressable
            key={o.id}
            style={[
              styles.btn,
              { marginTop: 0, paddingVertical: 10, paddingHorizontal: 14 },
              o.kind === "deny" && styles.btnOutline,
            ]}
            disabled={busy !== null}
            onPress={() => void respond(o)}
          >
            {busy === o.id ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.btnTextSm}>{o.label}</Text>
            )}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function summarizeInput(name: string, input: Record<string, unknown>): string {
  if (typeof input.command === "string") return `$ ${input.command.split("\n")[0]}`;
  if (typeof input.file_path === "string") return String(input.file_path);
  if (typeof input.path === "string") return String(input.path);
  if (typeof input.pattern === "string") return String(input.pattern);
  try {
    const s = JSON.stringify(input);
    return s.length > 160 ? `${s.slice(0, 160)}…` : s;
  } catch {
    return name;
  }
}

function eventLine(
  e: ThreadEvent,
): { role: "user" | "assistant" | "meta"; text: string } | null {
  if (e.type === "user.message" && e.text) return { role: "user", text: e.text };
  if (e.type === "assistant.text" && e.text) return { role: "assistant", text: e.text };
  if (e.type === "notice" && e.text) return { role: "meta", text: e.text };
  if (e.type === "tool.call") {
    const name = typeof e.name === "string" ? e.name : "tool";
    return { role: "meta", text: `▸ ${name}` };
  }
  if (e.type === "tool.result") {
    if (e.isError) return { role: "meta", text: "Tool failed" };
    return null;
  }
  if (e.type === "turn.completed") {
    if (e.outcome === "error") return { role: "meta", text: e.message ?? "Turn failed" };
    if (e.outcome === "success") {
      const parts: string[] = [];
      if (typeof e.durationMs === "number") parts.push(`${(e.durationMs / 1000).toFixed(1)}s`);
      if (typeof e.tokens === "number" && e.tokens > 0) {
        parts.push(e.tokens >= 1000 ? `${(e.tokens / 1000).toFixed(1)}k tok` : `${e.tokens} tok`);
      }
      if (typeof e.costUsd === "number" && e.costUsd > 0) parts.push(`$${e.costUsd.toFixed(3)}`);
      return parts.length ? { role: "meta", text: parts.join(" · ") } : null;
    }
  }
  if (e.type === "reasoning.text") return { role: "meta", text: "Thinking…" };
  return null;
}
