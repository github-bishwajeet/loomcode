import AsyncStorage from "@react-native-async-storage/async-storage";

const DRAFTS_KEY = "rig.localDrafts";

export type LocalDraft = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
};

export function isLocalDraftId(id: string): boolean {
  return id.startsWith("local:");
}

export async function loadLocalDrafts(): Promise<LocalDraft[]> {
  try {
    const raw = await AsyncStorage.getItem(DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LocalDraft[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveLocalDrafts(drafts: LocalDraft[]): Promise<void> {
  await AsyncStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
}

export async function createLocalDraft(title = "New thread"): Promise<LocalDraft> {
  const now = Date.now();
  const draft: LocalDraft = {
    id: `local:${now}`,
    title,
    createdAt: now,
    updatedAt: now,
  };
  const existing = await loadLocalDrafts();
  await saveLocalDrafts([draft, ...existing]);
  return draft;
}

export async function removeLocalDraft(id: string): Promise<void> {
  const existing = await loadLocalDrafts();
  await saveLocalDrafts(existing.filter((d) => d.id !== id));
}
