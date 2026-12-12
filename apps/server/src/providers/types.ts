import type {
  ApprovalKind,
  ApprovalMode,
  ApprovalOption,
  EventBody,
  ModelOption,
  ProviderCapabilities,
  ProviderId,
} from "@rigcode/contracts";

/** What a provider yields while running a turn. */
export type ProviderOutput =
  | { kind: "event"; body: EventBody }
  /** Live text as it streams. `reasoning` marks the model's thinking rather than its answer. */
  | { kind: "delta"; text: string; reasoning?: boolean }
  | { kind: "session"; sessionId: string; model: string };

export type ApprovalDecision = "allow" | "deny";

/** What an adapter asks the user. `options` defaults to Allow / Deny. */
export type ApprovalRequest = {
  toolName: string;
  input: unknown;
  kind?: ApprovalKind;
  title?: string;
  options?: ApprovalOption[];
  /**
   * Lets the user allow this kind of action for the rest of the thread. Requests with the same
   * key are then allowed without asking. Only used with the default Allow / Deny choices.
   */
  always?: { key: string; label: string };
};

export type ApprovalAnswer = { decision: ApprovalDecision; optionId: string };

export type TurnInput = {
  cwd: string;
  prompt: string;
  sessionId: string | null;
  /** null = provider default. */
  model: string | null;
  /** Adapters without per-tool approvals use this to pick read-only vs auto. */
  mode: ApprovalMode;
  signal: AbortSignal;
  requestApproval: (request: ApprovalRequest, signal: AbortSignal) => Promise<ApprovalAnswer>;
};

/** Result of looking for the agent on this machine. */
export type Detection = {
  /** The agent can be used right now (installed, new enough, not known to be signed out). */
  ok: boolean;
  installed: boolean;
  version: string | null;
  signedIn: boolean | null;
  detail: string | null;
  fix: string | null;
};

export interface ProviderAdapter {
  id: ProviderId | "fake";
  name: string;
  capabilities: ProviderCapabilities;
  /** Checks install + sign-in. Must not throw and must finish within a few seconds. */
  detect(): Promise<Detection>;
  /** Suggested models for the picker. Must not throw. */
  listModels?(): Promise<ModelOption[]>;
  /** Runs one turn. Must end by yielding a `turn.completed` event or throwing. */
  runTurn(input: TurnInput): AsyncIterable<ProviderOutput>;
  /** Stops any long-lived processes. */
  shutdown?(): Promise<void>;
}
