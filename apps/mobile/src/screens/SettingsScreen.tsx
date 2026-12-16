import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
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
  email,
  onBack,
  onOpenAgents,
  onSignOut,
  onPrefill,
  accountSlot,
}: {
  state: RigState;
  hostLabel: string;
  email?: string | null;
  onBack: () => void;
  onOpenAgents: () => void;
  onSignOut: () => void;
  /** Jump to a thread with composer text (issue pick). */
  onPrefill?: (text: string) => void;
  /** Optional Clerk account UI (desktop parity — never a launch gate). */
  accountSlot?: ReactNode;
}) {
  const [trackers, setTrackers] = useState<IssueTrackersStatus | null>(null);
  const [integrations, setIntegrations] = useState<DetectedIntegration[]>([]);
  const [linearKey, setLinearKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [issuesBusy, setIssuesBusy] = useState(false);

  const projectId = Object.keys(state.projects)[0];

  const load = useCallback(async () => {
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
  }, [projectId]);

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
        <Text style={styles.section}>Connection</Text>
        <Text style={styles.rowTitle}>{hostLabel}</Text>
        <Text style={styles.rowMeta}>
          Rig {state.server?.version ?? "—"} · same workspace as desktop
        </Text>
        {email ? <Text style={[styles.rowMeta, { marginTop: 8 }]}>Signed in as {email}</Text> : null}

        <Text style={styles.section}>Integrations</Text>
        <Text style={styles.sub}>
          Credentials are stored on the Mac. Detection uses the same `integrations.detect` path as
          the desktop rail.
        </Text>
        {integrations.length > 0 ? (
          integrations.map((i) => (
            <View key={i.id} style={styles.row}>
              <Text style={styles.rowTitle}>
                {i.label}
                {i.presence === "connected" ? " · connected" : i.presence === "detected" ? " · detected" : ""}
              </Text>
              <Text style={styles.rowMeta}>{i.detail}</Text>
            </View>
          ))
        ) : (
          <Text style={styles.rowMeta}>Connect to a current Rig desktop to detect apps.</Text>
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
        <Pressable style={styles.btn} disabled={busy || !linearKey.trim()} onPress={() => void saveLinear()}>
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

        {accountSlot}

        <Text style={styles.section}>Session</Text>
        <Pressable style={[styles.btn, styles.btnSecondary]} onPress={onSignOut}>
          <Text style={styles.btnText}>Disconnect from Mac</Text>
        </Pressable>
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
