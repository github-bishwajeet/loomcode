import { useSyncExternalStore } from "react";
import { mobile } from "./native";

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
