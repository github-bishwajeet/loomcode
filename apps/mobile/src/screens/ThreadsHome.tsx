import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  Text,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { request, type RigState } from "../connection";
import type { Project, ProviderStatus, Thread } from "../types";
import { Wordmark } from "../Wordmark";
import { colors, styles } from "../theme";

type Tab = "threads" | "agents" | "settings";

export function ThreadsHome({
  state,
  hostLabel,
  onOpenThread,
  onOpenSettings,
  onOpenAgents,
  tab,
}: {
  state: RigState;
  hostLabel: string;
  onOpenThread: (id: string) => void;
  onOpenSettings: () => void;
  onOpenAgents: () => void;
  tab: Tab;
}) {
  const [creating, setCreating] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const threads = useMemo(() => {
    return Object.values(state.threads)
      .filter((t) => !t.archivedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [state.threads]);

  const byProject = useMemo(() => {
    const map = new Map<string, Thread[]>();
    for (const t of threads) {
      const list = map.get(t.projectId) ?? [];
      list.push(t);
      map.set(t.projectId, list);
    }
    return [...map.entries()].map(([projectId, list]) => ({
      projectId,
      project: state.projects[projectId],
      threads: list,
    }));
  }, [threads, state.projects]);

  const create = async (projectId: string, provider?: string) => {
    setCreating(true);
    try {
      const thread = await request<Thread>({
        type: "thread.create",
        projectId,
        ...(provider ? { provider } : {}),
      });
      setPickerOpen(false);
      onOpenThread(thread.id);
    } catch (err) {
      Alert.alert("Couldn't create thread", err instanceof Error ? err.message : "Try again");
    } finally {
      setCreating(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Wordmark width={72} height={28} />
          <Text style={[styles.title, { fontSize: 18 }]}>Threads</Text>
          <Text style={[styles.sub, { marginBottom: 0 }]}>
            {state.server?.version ? `Rig ${state.server.version} · ` : ""}
            {hostLabel}
          </Text>
        </View>
        <Pressable
          style={[styles.btn, { marginTop: 0, paddingVertical: 8, paddingHorizontal: 12 }]}
          onPress={() => setPickerOpen(true)}
          disabled={creating || Object.keys(state.projects).length === 0}
        >
          {creating ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.btnTextSm}>New</Text>
          )}
        </Pressable>
      </View>

      <FlatList
        data={byProject}
        keyExtractor={(g) => g.projectId}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <Text style={styles.sub}>
            No threads yet. Tap New to start one in a project on this Mac.
          </Text>
        }
        renderItem={({ item }) => (
          <View>
            <Text style={styles.section}>{item.project?.name ?? "Project"}</Text>
            {item.threads.map((t) => (
              <Pressable key={t.id} style={styles.row} onPress={() => onOpenThread(t.id)}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {t.title}
                  </Text>
                  <Text style={styles.rowMeta} numberOfLines={1}>
                    {t.provider}
                    {t.mode ? ` · ${t.mode}` : ""}
                    {t.status === "running" ? " · running" : ""}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      />

      <View style={styles.tabBar}>
        <TabBtn label="Threads" on={tab === "threads"} onPress={() => {}} />
        <TabBtn label="Agents" on={tab === "agents"} onPress={onOpenAgents} />
        <TabBtn label="Settings" on={tab === "settings"} onPress={onOpenSettings} />
      </View>

      <NewThreadModal
        open={pickerOpen}
        projects={Object.values(state.projects)}
        providers={state.providers}
        busy={creating}
        onClose={() => setPickerOpen(false)}
        onPick={(projectId, provider) => void create(projectId, provider)}
      />
    </SafeAreaView>
  );
}

function TabBtn({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable style={styles.tab} onPress={onPress}>
      <Text style={[styles.tabText, on && styles.tabTextOn]}>{label}</Text>
    </Pressable>
  );
}

function NewThreadModal({
  open,
  projects,
  providers,
  busy,
  onClose,
  onPick,
}: {
  open: boolean;
  projects: Project[];
  providers: ProviderStatus[];
  busy: boolean;
  onClose: () => void;
  onPick: (projectId: string, provider?: string) => void;
}) {
  const ready = providers.filter((p) => p.ready);
  const [projectId, setProjectId] = useState<string | null>(projects[0]?.id ?? null);
  const [providerId, setProviderId] = useState<string | null>(ready[0]?.id ?? null);

  useEffect(() => {
    if (!open) return;
    setProjectId(projects[0]?.id ?? null);
    setProviderId(providers.find((p) => p.ready)?.id ?? providers[0]?.id ?? null);
  }, [open, projects, providers]);

  return (
    <Modal visible={open} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "#000a" }}>
        <View
          style={{
            maxHeight: "80%",
            backgroundColor: colors.bg,
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            padding: 16,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Text style={[styles.title, { fontSize: 20 }]}>New thread</Text>
          <Text style={styles.sub}>Runs on your Mac — pick a project and agent.</Text>
          <ScrollView>
            <Text style={styles.section}>Project</Text>
            {projects.map((p) => (
              <Pressable
                key={p.id}
                style={[styles.row, projectId === p.id && { opacity: 1 }]}
                onPress={() => setProjectId(p.id)}
              >
                <Text style={[styles.rowTitle, projectId !== p.id && { color: colors.muted }]}>
                  {projectId === p.id ? "● " : "○ "}
                  {p.name}
                </Text>
              </Pressable>
            ))}
            <Text style={styles.section}>Agent</Text>
            {(ready.length ? ready : providers).map((p) => (
              <Pressable key={p.id} style={styles.row} onPress={() => setProviderId(p.id)}>
                <Text style={[styles.rowTitle, providerId !== p.id && { color: colors.muted }]}>
                  {providerId === p.id ? "● " : "○ "}
                  {p.name}
                  {!p.ready ? " (not ready)" : ""}
                </Text>
                {p.detail ? <Text style={styles.rowMeta}>{p.detail}</Text> : null}
              </Pressable>
            ))}
          </ScrollView>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
            <Pressable style={[styles.btn, styles.btnSecondary, { flex: 1, marginTop: 0 }]} onPress={onClose}>
              <Text style={styles.btnText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, { flex: 1, marginTop: 0 }]}
              disabled={busy || !projectId}
              onPress={() => projectId && onPick(projectId, providerId ?? undefined)}
            >
              <Text style={styles.btnText}>{busy ? "Creating…" : "Create"}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
