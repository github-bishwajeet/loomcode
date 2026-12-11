import type { EventBody } from "@loomcode/contracts";

/** What a provider yields while running a turn. */
export type ProviderOutput =
  | { kind: "event"; body: EventBody }
  | { kind: "delta"; text: string }
  | { kind: "session"; sessionId: string; model: string };

export type ApprovalDecision = "allow" | "deny";

export type TurnInput = {
  cwd: string;
  prompt: string;
  sessionId: string | null;
  signal: AbortSignal;
  requestApproval: (
    toolName: string,
    input: unknown,
    signal: AbortSignal,
  ) => Promise<ApprovalDecision>;
};

export interface ProviderAdapter {
  id: string;
  /** Runs one turn. Must end by yielding a `turn.completed` event or throwing. */
  runTurn(input: TurnInput): AsyncIterable<ProviderOutput>;
}
