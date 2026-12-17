import { useRig } from "../store";
import { desktop } from "./desktop";
import { mobile } from "./native";
import { settings, useSettings } from "./settings";

/**
 * Opt-in usage count: at most once a day, the desktop app tells jeetstack.com it was opened.
 * The ping carries only a random install id (made here, tied to nothing), the Rig version, the
 * operating system and which agents are ready. No paths, prompts, code, names or accounts.
 * Off until the user says yes.
 */
const ENDPOINT = "https://jeetstack.com/api/rig-ping";
const ID = "rig.installId";
const LAST = "rig.lastPing";
const DAY = 24 * 60 * 60 * 1000;

export const usageCountsAvailable = Boolean(desktop) && !mobile;

function installId(): { id: string; first: boolean } {
  const id = localStorage.getItem(ID);
  if (id) return { id, first: false };
  const fresh = crypto.randomUUID();
  localStorage.setItem(ID, fresh);
  return { id: fresh, first: true };
}

async function ping() {
  if (!usageCountsAvailable || settings().usagePing !== true) return;
  const last = Number(localStorage.getItem(LAST) ?? 0);
  if (Date.now() - last < DAY) return;
  const { server, providers } = useRig.getState();
  if (!server?.version) return;
  const { id, first } = installId();
  const body = {
    id,
    first,
    version: server.version,
    platform:
      desktop?.platform === "win32" ? "windows" : desktop?.platform === "darwin" ? "mac" : "other",
    agents: providers.filter((p) => p.ready).map((p) => p.id),
  };
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      // Never let a slow network hold anything up.
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) localStorage.setItem(LAST, String(Date.now()));
  } catch {}
}

export function startUsageCounts() {
  if (!usageCountsAvailable) return;
  // Once the server has said hello (version and agents known), then daily while Rig stays open.
  const unsub = useRig.subscribe((s) => {
    if (s.server?.version && s.providers.length) {
      unsub();
      void ping();
    }
  });
  useSettings.subscribe((s, prev) => {
    if (s.usagePing === true && prev.usagePing !== true) void ping();
  });
  setInterval(() => void ping(), 60 * 60 * 1000);
}
