import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { request, type RigState } from "../connection";
import type {
  DetectedIntegration,
  IssueTrackersStatus,
  IssuesListResult,
} from "../types";
import { colors, styles } from "../theme";

export function SettingsScreen({
  state,
  hostLabel,
  connected,
  connecting,
  email,
  host,
  port,
  token,
  pairError,
  finding,
  onChangeHost,
  onChangePort,
  onChangeToken,
  onConnect,
  onFindWithAccount,
  onScan,
  onDisconnectMac,
  onBack,
  onOpenAgents,
  onPrefill,
  accountSlot,
}: {
  state: RigState;
  hostLabel: string;
  connected: boolean;
  connecting?: boolean;
  email?: string | null;
  host: string;
  port: string;
  token: string;
  pairError?: string | null;
  finding?: boolean;
  onChangeHost: (t: string) => void;
  onChangePort: (t: string) => void;
  onChangeToken: (t: string) => void;
  onConnect: () => void;
  onFindWithAccount?: () => void;
  onScan?: () => void;
  onDisconnectMac: () => void;
  onBack: () => void;
  onOpenAgents: () => void;
  onPrefill?: (text: string) => void;
  accountSlot?: ReactNode;
}) {
  const [trackers, setTrackers] = useState<IssueTrackersStatus | null>(null);
  const [integrations, setIntegrations] = useState<DetectedIntegration[]>([]);
  const [linearKey, setLinearKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [issuesBusy, setIssuesBusy] = useState(false);
  const [manual, setManual] = useState(false);

  const projectId = Object.keys(state.projects)[0];

  const load = useCallback(async () => {
    if (!connected) {
      setTrackers(null);
      setIntegrations([]);
      return;
    }
    try {
      const [st, det] = await Promise.all([
        request<IssueTrackersStatus>({ type: "issues.status" }),
        projectId
          ? request<{ integrations: DetectedIntegration[] }>({
              type: "integrations.detect",
              projectId,
            })
          : Promise.resolve({ integrations: [] as DetectedIntegration[] }),
      ]);
      setTrackers(st);
      setIntegrations(det.integrations ?? []);
    } catch {
      // Old server — leave empty; UI still shows connection info.
    }
  }, [connected, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveLinear = async () => {
    if (!linearKey.trim()) return;
    setBusy(true);
    try {
      const st = await request<IssueTrackersStatus>({
        type: "issues.configure",
        linearApiKey: linearKey.trim(),
      });
      setTrackers(st);
      setLinearKey("");
      Alert.alert("Saved", "Linear API key stored on the Mac");
      await load();
    } catch (e) {
      Alert.alert("Couldn't save", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  };

  const browseIssues = async () => {
    if (!projectId) {
      Alert.alert("No project", "Open a project on the Mac first");
      return;
    }
    setIssuesBusy(true);
    try {
      const res = await request<IssuesListResult>({ type: "issues.list", projectId });
      const top = res.issues.slice(0, 8);
      if (!top.length) {
        Alert.alert("No issues", "Nothing open from GitHub / Linear / Jira");
        return;
      }
      Alert.alert(
        "Open issues",
        top.map((i) => `${i.key}: ${i.title ?? "Untitled"}`).join("\n"),
        [
          { text: "Close", style: "cancel" },
          ...(onPrefill && top[0]
            ? [
                {
                  text: `Use ${top[0].key}`,
                  onPress: () =>
                    onPrefill(
                      `Work on ${top[0]!.key}: ${top[0]!.title ?? "Untitled"}${
                        top[0]!.url ? ` (${top[0]!.url})` : ""
                      }`,
                    ),
                },
              ]
            : []),
        ],
      );
    } catch (e) {
      Alert.alert("Couldn't load issues", e instanceof Error ? e.message : "Try again");
    } finally {
      setIssuesBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Pressable onPress={onBack}>
          <Text style={styles.link}>← Threads</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={{ width: 64 }} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Text style={styles.section}>Connect to Mac</Text>
        {connected ? (
          <>
            <Text style={styles.rowTitle}>{hostLabel}</Text>
            <Text style={styles.rowMeta}>
              Rig {state.server?.version ?? "—"} · same workspace as desktop
            </Text>
            {email ? (
              <Text style={[styles.rowMeta, { marginTop: 8 }]}>Signed in as {email}</Text>
            ) : null}
            <Pressable
              style={[styles.btn, styles.btnSecondary, { marginTop: 12 }]}
              onPress={onDisconnectMac}
            >
              <Text style={styles.btnText}>Disconnect</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={[styles.sub, { marginBottom: 12 }]}>
              Same Wi‑Fi as your Mac. On the Mac open Settings → Mobile, turn on Wi‑Fi pairing,
              then scan the QR code it shows. Signed in with the same account? Rig finds it on its
              own.
            </Text>
            {connecting ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 }}>
                <ActivityIndicator color={colors.accentSoft} />
                <Text style={styles.rowMeta}>Connecting…</Text>
              </View>
            ) : null}
            {onScan ? (
              <Pressable style={styles.btn} onPress={onScan} disabled={connecting}>
                <Text style={styles.btnText}>Scan QR code</Text>
              </Pressable>
            ) : null}
            {pairError && !manual ? (
              <Text style={[styles.err, { marginTop: 8 }]}>{pairError}</Text>
            ) : null}
            {onFindWithAccount ? (
              <Pressable
                style={[styles.btn, styles.btnSecondary]}
                onPress={onFindWithAccount}
                disabled={finding || connecting}
              >
                <Text style={styles.btnText}>
                  {finding ? "Searching Wi‑Fi…" : "Find Mac with same account"}
                </Text>
              </Pressable>
            ) : null}
            {manual ? (
              <View style={{ marginTop: 16 }}>
                <Text style={styles.label}>Host (Mac LAN IP)</Text>
                <TextInput
                  style={styles.field}
                  value={host}
                  onChangeText={onChangeHost}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholderTextColor={colors.faint}
                />
                <Text style={[styles.label, { marginTop: 12 }]}>Port</Text>
                <TextInput
                  style={styles.field}
                  value={port}
                  onChangeText={onChangePort}
                  keyboardType="number-pad"
                  placeholderTextColor={colors.faint}
                />
                <Text style={[styles.label, { marginTop: 12 }]}>Pairing code</Text>
                <TextInput
                  style={styles.field}
                  value={token}
                  onChangeText={onChangeToken}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholderTextColor={colors.faint}
                />
                {pairError ? <Text style={[styles.err, { marginTop: 8 }]}>{pairError}</Text> : null}
                <Pressable style={styles.btn} onPress={onConnect} disabled={connecting}>
                  <Text style={styles.btnText}>{connecting ? "Connecting…" : "Connect"}</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setManual(true)} style={{ marginTop: 14, alignSelf: "center" }}>
                <Text style={styles.link}>Enter address and code instead</Text>
              </Pressable>
            )}
          </>
        )}

        {accountSlot}

        {connected ? (
          <>
            <Text style={styles.section}>Integrations</Text>
            <Text style={styles.sub}>
              Credentials are stored on the Mac. Detection uses the same path as the desktop rail.
            </Text>
            {integrations.length > 0 ? (
              integrations.map((i) => (
                <View key={i.id} style={styles.row}>
                  <Text style={styles.rowTitle}>
                    {i.label}
                    {i.presence === "connected"
                      ? " · connected"
                      : i.presence === "detected"
                        ? " · detected"
                        : ""}
                  </Text>
                  <Text style={styles.rowMeta}>{i.detail}</Text>
                </View>
              ))
            ) : (
              <Text style={styles.rowMeta}>No integrations detected yet.</Text>
            )}

            <Text style={[styles.section, { marginTop: 8 }]}>Linear</Text>
            <Text style={styles.rowMeta}>
              {trackers?.linear.configured
                ? `Saved ${trackers.linearApiKeyPreview ?? "key"}`
                : "Not configured"}
            </Text>
            <TextInput
              style={[styles.field, { marginTop: 8 }]}
              value={linearKey}
              onChangeText={setLinearKey}
              placeholder="lin_api_…"
              placeholderTextColor={colors.faint}
              autoCapitalize="none"
              secureTextEntry
            />
            <Pressable
              style={styles.btn}
              disabled={busy || !linearKey.trim()}
              onPress={() => void saveLinear()}
            >
              <Text style={styles.btnText}>{busy ? "Saving…" : "Save Linear key"}</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.btnSecondary]}
              disabled={issuesBusy}
              onPress={() => void browseIssues()}
            >
              {issuesBusy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.btnText}>Browse open issues</Text>
              )}
            </Pressable>
          </>
        ) : null}
      </ScrollView>

      <View style={styles.tabBar}>
        <Pressable style={styles.tab} onPress={onBack}>
          <Text style={styles.tabText}>Threads</Text>
        </Pressable>
        <Pressable style={styles.tab} onPress={onOpenAgents}>
          <Text style={styles.tabText}>Agents</Text>
        </Pressable>
        <Pressable style={styles.tab}>
          <Text style={[styles.tabText, styles.tabTextOn]}>Settings</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
