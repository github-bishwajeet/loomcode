/**
 * Rig relay. A Mac connects out to /host/<room> and phones connect to /client/<room>; the relay
 * forwards bytes between them. Everything after the handshake is end-to-end encrypted by the two
 * ends (packages/contracts/src/relay.ts), so this code never sees a readable message.
 *
 * What it does enforce:
 * - Room ids are 22+ random base64url characters (128 bits), made by the Mac.
 * - The first Mac to claim a room sets its host key (only a SHA-256 of it is stored). Later host
 *   connections must present the same key, so nobody else can pose as that Mac.
 * - At most MAX_CLIENTS phones per room, and messages over MAX_BYTES are dropped.
 * - Nothing is logged or stored besides the host key hash.
 *
 * Host protocol: first text message {"t":"auth","key"}; then binary frames are
 * [channel u32 BE][payload] both ways, and text {"t":"open"|"close","ch"} manages channels.
 * Client protocol: text {"t":"waiting"} until the Mac is online, then {"t":"ready"}; binary
 * frames after that are passed through to the Mac on the client's channel.
 * Either end may send the text "ping" at any time; the relay answers "pong".
 */
import { DurableObject } from "cloudflare:workers";

const MAX_CLIENTS = 8;
const MAX_BYTES = 16 * 1024 * 1024;
const ROOM = /^[A-Za-z0-9_-]{22,64}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = /^\/(host|client)\/([^/]+)$/.exec(url.pathname);
    if (url.pathname === "/") return new Response("Rig relay\n");
    if (!m || !ROOM.test(m[2])) return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response("Expected a WebSocket", { status: 426 });
    const room = env.ROOMS.get(env.ROOMS.idFromName(m[2]));
    return room.fetch(new Request(`https://room/${m[1]}`, request));
  },
};

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Heartbeats from both ends, answered without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request) {
    const role = new URL(request.url).pathname.slice(1);
    const { 0: client, 1: server } = new WebSocketPair();
    if (role === "host") {
      this.ctx.acceptWebSocket(server, ["host"]);
      server.serializeAttachment({ role: "host-pending" });
    } else {
      if (this.ctx.getWebSockets("client").length >= MAX_CLIENTS) {
        return new Response("Too many phones on this Mac", { status: 429 });
      }
      const ch = ((await this.ctx.storage.get("nextChannel")) ?? 1) >>> 0;
      await this.ctx.storage.put("nextChannel", (ch % 0xfffffff0) + 1);
      this.ctx.acceptWebSocket(server, ["client"]);
      server.serializeAttachment({ role: "client", ch });
      const host = this.host();
      if (host) {
        host.send(JSON.stringify({ t: "open", ch }));
        server.send(JSON.stringify({ t: "ready" }));
      } else server.send(JSON.stringify({ t: "waiting" }));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** The authenticated Mac, if it's online. */
  host(except) {
    return (
      this.ctx
        .getWebSockets("host")
        .find((ws) => ws !== except && ws.deserializeAttachment()?.role === "host") ?? null
    );
  }

  client(ch) {
    return this.ctx.getWebSockets("client").find((ws) => ws.deserializeAttachment()?.ch === ch);
  }

  async webSocketMessage(ws, message) {
    const meta = ws.deserializeAttachment() ?? {};
    const size = typeof message === "string" ? message.length : message.byteLength;
    if (size > MAX_BYTES) return;

    if (meta.role === "host-pending") {
      let key = "";
      try {
        const msg = JSON.parse(String(message));
        if (msg.t === "auth" && typeof msg.key === "string" && msg.key.length >= 32) key = msg.key;
      } catch {}
      if (!key) return ws.close(4400, "auth first");
      const hash = await sha256(key);
      const known = await this.ctx.storage.get("hostKey");
      if (known && known !== hash) return ws.close(4403, "wrong host key");
      if (!known) await this.ctx.storage.put("hostKey", hash);
      // One Mac per room: a new connection from it replaces the old one.
      for (const old of this.ctx.getWebSockets("host"))
        if (old !== ws && old.deserializeAttachment()?.role === "host") {
          old.serializeAttachment({ role: "replaced" });
          old.close(4001, "replaced");
        }
      ws.serializeAttachment({ role: "host" });
      ws.send(JSON.stringify({ t: "ready" }));
      for (const c of this.ctx.getWebSockets("client")) {
        const ch = c.deserializeAttachment()?.ch;
        ws.send(JSON.stringify({ t: "open", ch }));
        c.send(JSON.stringify({ t: "ready" }));
      }
      return;
    }

    if (meta.role === "host") {
      if (typeof message === "string") {
        try {
          const msg = JSON.parse(message);
          if (msg.t === "close") this.client(msg.ch)?.close(4002, "closed by Mac");
        } catch {}
        return;
      }
      if (message.byteLength < 5) return;
      const ch = new DataView(message).getUint32(0);
      this.client(ch)?.send(message.slice(4));
      return;
    }

    if (meta.role === "client") {
      if (typeof message === "string") return;
      const host = this.host();
      if (!host) return;
      const out = new Uint8Array(message.byteLength + 4);
      new DataView(out.buffer).setUint32(0, meta.ch);
      out.set(new Uint8Array(message), 4);
      host.send(out);
    }
  }

  async webSocketClose(ws) {
    const meta = ws.deserializeAttachment() ?? {};
    if (meta.role === "client") this.host()?.send(JSON.stringify({ t: "close", ch: meta.ch }));
    if (meta.role === "host" && !this.host(ws)) {
      // The Mac went away: its sessions are gone, so the phones start over.
      for (const c of this.ctx.getWebSockets("client")) c.close(4003, "Mac went offline");
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }
}
