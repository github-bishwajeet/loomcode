import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { request, type RigState } from "../connection";
import { colors, styles } from "../theme";

export function AgentsScreen({
  state,
  connected,
  onBack,
  onOpenSettings,
}: {
  state: RigState;
  connected: boolean;
  onBack: () => void;
  onOpenSettings: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const providers = [...state.providers].sort((a, b) => {
    if (a.ready !== b.ready) return a.ready ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const refresh = async () => {
    if (!connected) {
      onOpenSettings();
      return;
    }
    setRefreshing(true);
    try {
      await request({ type: "providers.list", refresh: true });
    } catch {
      // snapshot/providers push may still update
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Pressable onPress={onBack}>
          <Text style={styles.link}>← Threads</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Agents</Text>
        <Pressable onPress={() => void refresh()} disabled={refreshing}>
          <Text style={styles.link}>
            {!connected ? "Connect" : refreshing ? "…" : "Refresh"}
          </Text>
        </Pressable>
      </View>
      <Text style={[styles.sub, { paddingHorizontal: 16 }]}>
        Same agents as on your Mac. Install or sign in from the desktop Agents panel.
      </Text>
      {!connected ? (
        <View style={[styles.center, { padding: 24, flex: 1 }]}>
          <Text style={[styles.sub, { textAlign: "center" }]}>
            Connect to your Mac in Settings to see agents.
          </Text>
          <Pressable style={[styles.btn, { paddingHorizontal: 20 }]} onPress={onOpenSettings}>
            <Text style={styles.btnText}>Open Settings</Text>
          </Pressable>
        </View>
      ) : providers.length === 0 ? (
        <View style={[styles.center, { padding: 24 }]}>
          <ActivityIndicator color={colors.accentSoft} />
          <Text style={styles.sub}>Waiting for agent list from the Mac…</Text>
        </View>
      ) : (
        <FlatList
          data={providers}
          keyExtractor={(p) => p.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <Text style={styles.rowTitle}>
                {item.name}
                {item.ready ? "" : " · not ready"}
              </Text>
              <Text style={styles.rowMeta}>
                {item.ready
                  ? item.version
                    ? `Ready · ${item.version}`
                    : "Ready"
                  : item.detail || item.fix || "Needs setup on the Mac"}
              </Text>
            </View>
          )}
        />
      )}
      <View style={styles.tabBar}>
        <Pressable style={styles.tab} onPress={onBack}>
          <Text style={styles.tabText}>Threads</Text>
        </Pressable>
        <Pressable style={styles.tab}>
          <Text style={[styles.tabText, styles.tabTextOn]}>Agents</Text>
        </Pressable>
        <Pressable style={styles.tab} onPress={onOpenSettings}>
          <Text style={styles.tabText}>Settings</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
