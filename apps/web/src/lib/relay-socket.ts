import {
  ACK,
  DATA,
  frame,
  fromBase64Url,
  HELLO,
  RELAY_URL,
  RelaySession,
  randomBytes,
} from "@rigcode/contracts/relay";

/**
 * A WebSocket look-alike that reaches the Mac through the Rig relay, for connection.ts. It opens
 * (`onopen`) only after the encrypted session is set up, so the rest of the app can't tell it
 * apart from a direct connection. Until the Mac is online it sits in `waiting`; `onwaiting`
 * fires once so the caller can stop treating it as a pending attempt and keep it as a doorbell.
 */
const HEARTBEAT_MS = 10_000;

export class RelaySocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = 0;
  waiting = false;
  onopen: (() => void) | null = null;
  private handler: ((e: { data: string }) => void) | null = null;
  /** The Mac's first message arrives with "open", before anyone has set onmessage. */
  private early: string[] = [];
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onwaiting: (() => void) | null = null;

  get onmessage() {
    return this.handler;
  }

  set onmessage(fn: ((e: { data: string }) => void) | null) {
    this.handler = fn;
    if (fn && this.early.length) {
      const early = this.early.splice(0);
      queueMicrotask(() => {
        for (const data of early) this.handler?.({ data });
      });
    }
  }

  private ws: WebSocket;
  private session: RelaySession | null = null;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private lastHeard = Date.now();
  private nonce = randomBytes(32);

  constructor(
    room: string,
    private secret: string,
    url = RELAY_URL,
  ) {
    this.ws = new WebSocket(`${url}/client/${room}`);
    this.ws.binaryType = "arraybuffer";
    this.ws.onopen = () => this.startHeartbeat();
    this.ws.onmessage = (e) => {
      this.lastHeard = Date.now();
      if (typeof e.data === "string") this.control(e.data);
      else void this.data(new Uint8Array(e.data as ArrayBuffer));
    };
    this.ws.onclose = () => this.finish();
    this.ws.onerror = () => this.onerror?.();
  }

  /**
   * The relay answers "ping" with "pong". A socket that stays quiet is dead (the network changed
   * or the phone slept), so it's closed and connection.ts connects again. After the app was in
   * the background the timer fires late; that tick only pings and waits for an answer.
   */
  private startHeartbeat() {
    let lastTick = Date.now();
    this.heartbeat = setInterval(() => {
      const now = Date.now();
      // Back from the background: give the relay one ping (about 10 s) to answer.
      if (now - lastTick > HEARTBEAT_MS * 2) this.lastHeard = now - HEARTBEAT_MS * 1.5;
      lastTick = now;
      if (now - this.lastHeard > HEARTBEAT_MS * 2.5) return this.close();
      if (this.ws.readyState === WebSocket.OPEN) this.ws.send("ping");
    }, HEARTBEAT_MS);
  }

  private control(text: string) {
    if (text === "pong") return;
    let msg: { t?: string };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.t === "offline") {
      this.close(); // the Mac went away; connection.ts goes offline and waits for it
    } else if (msg.t === "waiting") {
      this.waiting = true;
      this.onwaiting?.();
    } else if (msg.t === "ready" && !this.session) {
      this.waiting = false;
      this.ws.send(frame(HELLO, this.nonce));
    }
  }

  private async data(buf: Uint8Array) {
    try {
      if (buf[0] === ACK && !this.session) {
        this.session = await RelaySession.create(
          fromBase64Url(this.secret),
          this.nonce,
          buf.slice(1),
          "client",
        );
        // Proves to the Mac that this phone holds the key; it attaches us after this.
        this.ws.send(await this.session.seal("hello"));
        return;
      }
      if (buf[0] !== DATA || !this.session) throw new Error("unexpected frame");
      const text = await this.session.open(buf);
      if (this.readyState >= 2) return;
      if (this.readyState === 0) {
        // The Mac's first message decrypted: it's really our Mac. Only now is this "open".
        this.readyState = 1;
        this.onopen?.();
      }
      if (this.handler && !this.early.length) this.handler({ data: text });
      else this.early.push(text);
    } catch {
      // Didn't decrypt: not our Mac, or tampered with. Never use this connection.
      this.close();
    }
  }

  send(text: string) {
    const session = this.session;
    if (!session || this.readyState !== 1) return;
    // (Before open, connection.ts queues commands itself.)
    void session.seal(text).then((f) => {
      if (this.ws.readyState === WebSocket.OPEN) this.ws.send(f);
    });
  }

  close() {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.ws.close();
    this.finish();
  }

  private finish() {
    clearInterval(this.heartbeat);
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
}
