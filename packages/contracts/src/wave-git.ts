import { z } from "zod";

// ---------- Wave 5 git universe (`forge.list` + GitHub/Linear/Jira `issues.list` + heuristic `prStack.list` + `repos.list`) ----------

/** Hosting forge for a git remote (GitHub exists today; others are Wave 5). */
export const ForgeKind = z.enum(["github", "gitlab", "bitbucket", "other"]);
export type ForgeKind = z.infer<typeof ForgeKind>;

/** Issue tracker linked from commits / PRs / branches. */
export const IssueTrackerKind = z.enum(["linear", "jira", "github", "none"]);
export type IssueTrackerKind = z.infer<typeof IssueTrackerKind>;

/** A detected forge remote (origin or configured). */
export const ForgeRemote = z.object({
  id: z.string().min(1).max(128),
  kind: ForgeKind,
  label: z.string().min(1).max(200),
  /** Hostname without scheme, e.g. github.com / gitlab.com. */
  host: z.string().min(1).max(255),
  owner: z.string().min(1).max(200).nullable(),
  repo: z.string().min(1).max(200).nullable(),
  url: z.string().nullable(),
  /** True when this remote is the project's current `origin`. */
  isOrigin: z.boolean().optional(),
});
export type ForgeRemote = z.infer<typeof ForgeRemote>;

/** A linked issue from Linear / Jira / GitHub Issues. */
export const IssueLink = z.object({
  id: z.string().min(1).max(128),
  tracker: IssueTrackerKind,
  /** Human key, e.g. ENG-123 or #42. */
  key: z.string().min(1).max(64),
  title: z.string().max(500).nullable(),
  url: z.string().nullable(),
  state: z.string().max(64).nullable().optional(),
});
export type IssueLink = z.infer<typeof IssueLink>;

/** One PR / MR in a stack (dependent branch chain). */
export const PrStackEntry = z.object({
  /** Forge PR/MR number when known. */
  number: z.number().int().positive().nullable(),
  branch: z.string().min(1).max(255),
  title: z.string().max(500).nullable(),
  url: z.string().nullable(),
  /** Branch this entry merges into (previous stack entry or base). */
  base: z.string().max(255).nullable(),
  state: z.enum(["open", "closed", "merged", "draft", "unknown"]).optional(),
});
export type PrStackEntry = z.infer<typeof PrStackEntry>;

/** Ordered stack of dependent PRs for one project / thread. */
export const PrStack = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(200).nullable().optional(),
  projectId: z.string().nullable().optional(),
  forge: ForgeKind.optional(),
  entries: z.array(PrStackEntry).default([]),
});
export type PrStack = z.infer<typeof PrStack>;

/** One root folder inside a multi-repo workspace. */
export const MultiRepoRoot = z.object({
  id: z.string().min(1).max(128),
  path: z.string().min(1),
  label: z.string().min(1).max(200).optional(),
  /** Linked Rig project id when this root is already a project. */
  projectId: z.string().nullable().optional(),
  /** Reachability hint when known; null/omitted until remote multi-repo lands. */
  online: z.boolean().nullable().optional(),
});
export type MultiRepoRoot = z.infer<typeof MultiRepoRoot>;

/** A workspace that spans several git checkouts. */
export const MultiRepoWorkspace = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(200),
  roots: z.array(MultiRepoRoot).default([]),
});
export type MultiRepoWorkspace = z.infer<typeof MultiRepoWorkspace>;

/** Result for `forge.list` — remote detection from project git remotes. */
export const ForgeListResult = z.object({
  forges: z.array(ForgeRemote),
  /** True when this payload reports real forge detection (not a stub). */
  implemented: z.boolean(),
});
export type ForgeListResult = z.infer<typeof ForgeListResult>;

/**
 * Result for `issues.list`.
 * Priority: GitHub (`gh` when origin is GitHub and works) → Linear (`LINEAR_API_KEY` /
 * `RIG_LINEAR_API_KEY`) → thin Jira stub (`JIRA_*` env) → empty `tracker: none`.
 */
export const IssuesListResult = z.object({
  issues: z.array(IssueLink),
  /** Active tracker for this response (github / linear / jira, or none when no path applied). */
  tracker: IssueTrackerKind.optional(),
  /** True once an issues path is live (soft-fails still return implemented: true). */
  implemented: z.boolean(),
});
export type IssuesListResult = z.infer<typeof IssuesListResult>;

/**
 * Result for `prStack.list`.
 * Heuristic stacks from open GitHub PRs via `gh` (base→head chains); empty when unavailable.
 */
export const PrStackListResult = z.object({
  stacks: z.array(PrStack),
  /** True once the GitHub PR-stack heuristic is live (soft-fails still return implemented: true). */
  implemented: z.boolean(),
});
export type PrStackListResult = z.infer<typeof PrStackListResult>;

/**
 * Result for `repos.list`.
 * One "Rig projects" workspace built from Store open projects (path/label per root).
 */
export const ReposListResult = z.object({
  workspaces: z.array(MultiRepoWorkspace),
  /** True once multi-repo is built from Rig projects (empty list still counts as implemented). */
  implemented: z.boolean(),
});
export type ReposListResult = z.infer<typeof ReposListResult>;
