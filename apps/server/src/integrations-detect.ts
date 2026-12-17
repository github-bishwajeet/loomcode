/**
 * Probe this Mac for forge / tracker / chat tools Rig can use for empty-thread shortcuts.
 * Soft detection only — never throws; never logs secrets.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  DetectedIntegration,
  IntegrationId,
  IntegrationsDetectResult,
} from "@rigcode/contracts";
import { findBinary, runQuick } from "./agents/detect.js";
import { getIssueTrackersStatus } from "./issue-trackers.js";
import { slackStatus } from "./slack.js";
import { listForges } from "./wave-git.js";

function macAppExists(names: string[]): boolean {
  if (process.platform !== "darwin") return false;
  const roots = ["/Applications", join(homedir(), "Applications")];
  for (const root of roots) {
    for (const name of names) {
      if (existsSync(join(root, name))) return true;
    }
  }
  return false;
}

async function githubConnected(): Promise<boolean> {
  const bin = findBinary(["gh"]);
  if (!bin) return false;
  const r = await runQuick(bin, ["auth", "status"], 8_000);
  return r.ok;
}

async function gitlabCliConnected(): Promise<boolean> {
  const bin = findBinary(["glab"]);
  if (!bin) return false;
  const r = await runQuick(bin, ["auth", "status"], 8_000);
  return r.ok;
}

export async function detectIntegrations(opts?: {
  cwd?: string;
  projectId?: string;
  refresh?: boolean;
}): Promise<IntegrationsDetectResult> {
  void opts?.refresh;
  const [ghOk, glabOk, forges, trackers] = await Promise.all([
    githubConnected(),
    gitlabCliConnected(),
    listForges({ cwd: opts?.cwd, projectId: opts?.projectId }),
    Promise.resolve(getIssueTrackersStatus()),
  ]);

  const forgeKinds = new Set(forges.forges.map((f) => f.kind));
  const hasGithubRemote = forgeKinds.has("github");
  const hasGitlabRemote = forgeKinds.has("gitlab");
  const hasBitbucketRemote = forgeKinds.has("bitbucket");

  const slackApp = macAppExists(["Slack.app"]);
  const slackCli = Boolean(findBinary(["slack"]));
  const slack = slackStatus();
  const teamsApp = macAppExists([
    "Microsoft Teams.app",
    "Microsoft Teams (work or school).app",
    "Microsoft Teams classic.app",
  ]);

  const items: DetectedIntegration[] = [
    {
      id: "github",
      label: "GitHub",
      presence: ghOk
        ? "connected"
        : hasGithubRemote || findBinary(["gh"])
          ? "detected"
          : "available",
      detail: ghOk
        ? "Signed in with gh — list issues & PRs"
        : hasGithubRemote
          ? "Repo remote found — run gh auth login"
          : findBinary(["gh"])
            ? "gh installed — sign in to browse issues"
            : "Connect with the GitHub CLI",
      canBrowse: ghOk,
    },
    {
      id: "gitlab",
      label: "GitLab",
      presence: glabOk
        ? "connected"
        : hasGitlabRemote || findBinary(["glab"])
          ? "detected"
          : "available",
      detail: glabOk
        ? hasGitlabRemote
          ? "Signed in with glab — merge requests and branches"
          : "Signed in with glab; this repo isn't on GitLab"
        : hasGitlabRemote
          ? "Repo remote found — install/sign in with glab"
          : "Detects GitLab remotes and the glab CLI",
      canBrowse: glabOk && hasGitlabRemote,
    },
    {
      id: "bitbucket",
      label: "Bitbucket",
      presence: trackers.bitbucket.configured
        ? "connected"
        : hasBitbucketRemote
          ? "detected"
          : "available",
      detail: trackers.bitbucket.configured
        ? hasBitbucketRemote
          ? "API token saved — pull requests and branches"
          : "API token saved; this repo isn't on Bitbucket"
        : hasBitbucketRemote
          ? "Repo remote found — add an API token in Settings → Integrations"
          : "Shows up when a Bitbucket remote is present",
      canBrowse: trackers.bitbucket.configured && hasBitbucketRemote,
    },
    {
      id: "linear",
      label: "Linear",
      presence: trackers.linear.configured ? "connected" : "available",
      detail: trackers.linear.configured
        ? "API key saved — browse issues"
        : "Add an API key in Settings → Integrations",
      canBrowse: trackers.linear.configured,
    },
    {
      id: "jira",
      label: "Jira",
      presence: trackers.jira.configured ? "connected" : "available",
      detail: trackers.jira.configured
        ? "Credentials saved — your issues by status"
        : "Add Cloud credentials in Settings → Integrations",
      canBrowse: trackers.jira.configured,
    },
    {
      id: "slack",
      label: "Slack",
      presence: slack.configured ? "connected" : slackApp || slackCli ? "detected" : "available",
      detail: slack.configured
        ? `Connected to ${slack.team} as ${slack.user}`
        : "Connect Slack in Settings → Integrations",
      canBrowse: slack.configured,
    },
    {
      id: "teams",
      label: "Teams",
      presence: teamsApp ? "detected" : "available",
      detail: teamsApp
        ? "Found on this Mac — Graph API access not wired yet"
        : "Install Microsoft Teams to detect it here",
      canBrowse: false,
    },
  ];

  // Prefer what this Mac actually uses: connected + detected first; keep a few connectable.
  const rank = { connected: 0, detected: 1, available: 2 } as const;
  items.sort((a, b) => rank[a.presence] - rank[b.presence] || a.label.localeCompare(b.label));

  return { implemented: true, integrations: items };
}

export function isIntegrationId(v: string): v is IntegrationId {
  return (
    v === "github" ||
    v === "gitlab" ||
    v === "bitbucket" ||
    v === "linear" ||
    v === "jira" ||
    v === "slack" ||
    v === "teams"
  );
}
