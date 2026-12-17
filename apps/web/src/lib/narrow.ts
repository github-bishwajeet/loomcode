import { useSyncExternalStore } from "react";
import { desktop } from "./desktop";
import { mobile } from "./native";
import { isPopOutWindow } from "./pop-out-params";

const isMacDesktop = desktop?.platform === "darwin";

/** Below this width Rig uses its phone layout (drawer sidebar, full-screen panels). */
const QUERY = "(max-width: 767px)";

const media = typeof window !== "undefined" ? window.matchMedia(QUERY) : null;

export const isNarrow = () => mobile || !!media?.matches;

/** True in the phone app and in windows narrower than a tablet. */
export function useNarrow() {
  return useSyncExternalStore(
    (fn) => {
      media?.addEventListener("change", fn);
      return () => media?.removeEventListener("change", fn);
    },
    isNarrow,
    isNarrow,
  );
}

/**
 * macOS desktop app, with this pane's title bar starting at the window's left edge (a pop-out
 * window, or the narrow layout without the sidebar): it must leave room for the window buttons.
 */
export function useMacInset() {
  const narrow = useNarrow();
  return isMacDesktop && (narrow || isPopOutWindow());
}
