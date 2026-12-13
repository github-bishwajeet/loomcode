/** Subset of @rigcode/contracts used by the mobile console (kept local to avoid Expo workspace fights). */

export type Project = { id: string; name: string; path: string; createdAt: number };

export type Thread = {
  id: string;
  projectId: string;
  title: string;
  provider: string;
  status: "idle" | "running";
  updatedAt: number;
  archivedAt?: number | null;
};

export type ThreadEvent = {
  seq: number;
  threadId: string;
  createdAt: number;
  type: string;
  text?: string;
  [key: string]: unknown;
};

export type ServerInfo = {
  version: string;
  pid: number;
  dataDir: string;
  warnings: string[];
  pairingEnabled?: boolean;
};

export type ServerMessage =
  | {
      type: "snapshot";
      projects: Project[];
      threads: Thread[];
      providers: unknown[];
      server: ServerInfo;
    }
  | { type: "project.upserted"; project: Project }
  | { type: "project.removed"; projectId: string }
  | { type: "thread.upserted"; thread: Thread }
  | { type: "thread.removed"; threadId: string }
  | { type: "event"; event: ThreadEvent }
  | { type: "delta"; threadId: string; text: string; reasoning?: boolean }
  | { type: "ack"; id: string; ok: true; result?: unknown }
  | { type: "ack"; id: string; ok: false; error: string };

export type Command =
  | { type: "thread.history"; threadId: string; afterSeq: number }
  | { type: "turn.send"; threadId: string; text: string }
  | { type: "turn.interrupt"; threadId: string }
  | {
      type: "approval.respond";
      threadId: string;
      approvalId: string;
      decision: "allow" | "deny";
      optionId?: string;
    };

export type PairSession = {
  host: string;
  port: number;
  /** Legacy LAN pairing code, or empty when using clerkJwt. */
  token: string;
  /** Clerk session JWT — preferred when signed into the same Rig account. */
  clerkJwt?: string;
};

export type DiscoverInfo = {
  app: string;
  version: string;
  port: number;
  name: string;
  accountUserId: string | null;
  accountEmail: string | null;
  pairingEnabled: boolean;
};
