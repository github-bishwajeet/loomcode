import type { CreatePrResult, GitCommitResult, GitPushResult } from "@rigcode/contracts";
import { request } from "./connection";

export type ShipCommitInput = { message: string; paths: string[] };
export type ShipPrInput = { title: string; body: string; base: string; draft: boolean };

export type ShipResult = {
  committed?: GitCommitResult;
  pushed?: GitPushResult;
  pr?: CreatePrResult;
};

/** Commit (optional), then push and/or open a pull request using existing git RPCs. */
export async function runShip(
  projectId: string,
  threadId: string | undefined,
  steps: { commit?: ShipCommitInput; pr?: ShipPrInput; push?: boolean },
): Promise<ShipResult> {
  const result: ShipResult = {};
  if (steps.commit) {
    result.committed = await request<GitCommitResult>({
      type: "git.commit",
      projectId,
      threadId,
      message: steps.commit.message,
      paths: steps.commit.paths,
    });
  }
  if (steps.pr) {
    result.pr = await request<CreatePrResult>({
      type: "git.createPr",
      projectId,
      threadId,
      ...steps.pr,
    });
  } else if (steps.push) {
    result.pushed = await request<GitPushResult>({ type: "git.push", projectId, threadId });
  }
  return result;
}
