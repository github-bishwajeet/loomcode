import { useEffect, useState } from "react";
import { create } from "zustand";
import { request, serverUrl } from "./connection";

/** True while the phone talks to the Mac through the relay (set by connection.ts). */
export const useRelayed = create<{ on: boolean }>(() => ({ on: false }));

/** Loaded images as blob URLs, newest last; the oldest are released past LIMIT. */
const LIMIT = 60;
const loaded = new Map<string, string>();
const loading = new Map<string, Promise<string>>();
/** An src that fails to load, so the <img>'s onError fires as it would over HTTP. */
const BROKEN = "about:invalid";

function remember(url: string, blobUrl: string) {
  loaded.set(url, blobUrl);
  while (loaded.size > LIMIT) {
    const [oldest, old] = loaded.entries().next().value as [string, string];
    loaded.delete(oldest);
    URL.revokeObjectURL(old);
  }
}

function load(url: string): Promise<string> {
  const hit = loaded.get(url);
  if (hit) return Promise.resolve(hit);
  let p = loading.get(url);
  if (!p) {
    p = request<{ contentType: string; base64: string } | null>({ type: "media.get", url })
      .then((m) => {
        if (!m) return BROKEN;
        const bytes = Uint8Array.from(atob(m.base64), (c) => c.charCodeAt(0));
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: m.contentType }));
        remember(url, blobUrl);
        return blobUrl;
      })
      .catch(() => BROKEN)
      .finally(() => loading.delete(url));
    loading.set(url, p);
  }
  return p;
}

/**
 * The src for an image the Mac serves (`/__rig/…`). Direct connections load it over HTTP as
 * before; through the relay, where the Mac's HTTP server is out of reach, it comes over the
 * encrypted socket instead. Undefined while that is loading.
 */
export function useServerSrc(url: string): string | undefined {
  const relayed = useRelayed((s) => s.on);
  const viaSocket = relayed && url.startsWith("/__rig/");
  const [src, setSrc] = useState<string | undefined>(() =>
    viaSocket ? loaded.get(url) : undefined,
  );
  useEffect(() => {
    if (!viaSocket) return;
    let live = true;
    setSrc(loaded.get(url));
    void load(url).then((s) => {
      if (live) setSrc(s);
    });
    return () => {
      live = false;
    };
  }, [viaSocket, url]);
  return viaSocket ? src : serverUrl(url);
}
