/** Short-lived Clerk session handed off from jeetstack.com after Google/GitHub. */

const STORAGE_KEY = "rig.clerk.handoff.v1";
export const CLERK_HANDOFF_EVENT = "rig:clerk-handoff";

export type ClerkHandoffUser = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  imageUrl: string | null;
  provider: string | null;
};

export type ClerkHandoff = {
  jwt: string;
  ticket?: string | null;
  user: ClerkHandoffUser;
  savedAt: number;
};

function parsePayload(raw: string): ClerkHandoff | null {
  try {
    const json = decodeURIComponent(escape(atob(raw)));
    const data = JSON.parse(json) as { jwt?: string; ticket?: string; user?: ClerkHandoffUser };
    if (!data.jwt || !data.user?.id) return null;
    return { jwt: data.jwt, ticket: data.ticket, user: data.user, savedAt: Date.now() };
  } catch {
    return null;
  }
}

function persistHandoff(handoff: ClerkHandoff) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(handoff));
  window.dispatchEvent(new CustomEvent(CLERK_HANDOFF_EVENT, { detail: handoff }));
}

export function readClerkHandoffFromHash(): ClerkHandoff | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(hash.includes("=") ? hash : "");
  const raw = params.get("rig_clerk");
  if (!raw) return null;
  const handoff = parsePayload(raw);
  if (!handoff) return null;
  persistHandoff(handoff);
  // Drop handoff marker from the URL without losing other query params.
  const url = new URL(window.location.href);
  url.searchParams.delete("clerk_handoff");
  url.hash = "";
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  return handoff;
}

export function getStoredClerkHandoff(): ClerkHandoff | null {
  if (typeof window === "undefined") return null;
  const fromHash = readClerkHandoffFromHash();
  if (fromHash) return fromHash;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as ClerkHandoff;
    if (!data?.jwt || !data?.user?.id) return null;
    // Session JWTs are short-lived; drop after 50 minutes.
    if (Date.now() - (data.savedAt || 0) > 50 * 60 * 1000) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function clearStoredClerkHandoff() {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new CustomEvent(CLERK_HANDOFF_EVENT, { detail: null }));
}

export function clerkHandoffJwt(): string | null {
  return getStoredClerkHandoff()?.jwt ?? null;
}

/** Keep Account UI in sync when a deep link lands without a full remount. */
export function subscribeClerkHandoff(onChange: (handoff: ClerkHandoff | null) => void) {
  if (typeof window === "undefined") return () => {};
  const sync = () => onChange(getStoredClerkHandoff());
  const onEvent = (e: Event) => {
    const detail = (e as CustomEvent<ClerkHandoff | null>).detail;
    onChange(detail ?? getStoredClerkHandoff());
  };
  window.addEventListener("hashchange", sync);
  window.addEventListener(CLERK_HANDOFF_EVENT, onEvent as EventListener);
  // In case the hash arrived with this navigation.
  sync();
  return () => {
    window.removeEventListener("hashchange", sync);
    window.removeEventListener(CLERK_HANDOFF_EVENT, onEvent as EventListener);
  };
}
