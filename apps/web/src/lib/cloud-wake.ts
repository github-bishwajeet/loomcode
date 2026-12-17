/**
 * Phone app: wakes a stopped cloud computer (a GitHub Codespace) with the account's token the
 * computer shared. GitHub's API answers browsers (CORS), so this needs no Rig server at all.
 */
import { create } from "zustand";
import type { Computer } from "./computers";

export const useCloudWake = create<{ waking: string | null; error: string | null; at: number }>(
  () => ({
    waking: null,
    error: null,
    at: 0,
  }),
);

async function gh(token: string, method: string, path: string) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  const body = (await res.json().catch(() => null)) as { state?: string; message?: string } | null;
  if (!res.ok) throw new Error(body?.message ?? `GitHub answered ${res.status}`);
  return body;
}

/** Starts the codespace unless it's running or already starting. Returns its state. */
export async function wakeCloud(c: Computer): Promise<string | null> {
  if (!c.cloud) return null;
  const { codespace, githubToken } = c.cloud;
  // Asked a moment ago: don't hammer GitHub while it boots.
  const s = useCloudWake.getState();
  if (s.waking === c.id && Date.now() - s.at < 20_000) return "Starting";
  useCloudWake.setState({ waking: c.id, error: null, at: Date.now() });
  try {
    const cs = await gh(githubToken, "GET", `/user/codespaces/${codespace}`);
    const state = cs?.state ?? null;
    if (state === "Shutdown") await gh(githubToken, "POST", `/user/codespaces/${codespace}/start`);
    return state === "Shutdown" ? "Starting" : state;
  } catch (e) {
    useCloudWake.setState({ waking: null, error: (e as Error).message });
    return null;
  }
}

export function wakeDone() {
  if (useCloudWake.getState().waking) useCloudWake.setState({ waking: null });
}
