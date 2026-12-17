/**
 * Slack for threads: the user's own Slack token (from a Slack app they make from Rig's manifest)
 * lets Rig list their channels and DMs, read recent messages, search, and post. The token stays
 * in ~/.rigcode/slack.json (mode 600) and is only sent to slack.com.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  SlackChannel,
  SlackHistory,
  SlackMessage,
  SlackSearchResult,
  SlackStatus,
} from "@rigcode/contracts";
import { dataDir } from "./config.js";

/** A Slack problem worth showing to the user as is. */
export class SlackError extends Error {}

const FILE = "slack.json";

type SlackFile = {
  token: string;
  teamId: string;
  team: string;
  userId: string;
  user: string;
  url: string;
  scopes: string[];
};

/** Scopes Rig's Slack app asks for, all as the user (no bot). */
export const SLACK_USER_SCOPES = [
  "channels:history",
  "channels:read",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "mpim:history",
  "mpim:read",
  "users:read",
  "search:read",
  "chat:write",
];

let fetcher: typeof fetch = (...a) => globalThis.fetch(...a);
/** Tests swap Slack out. */
export function setSlackFetch(f: typeof fetch) {
  fetcher = f;
}

const path = () => join(dataDir(), FILE);

function readSaved(): SlackFile | null {
  if (!existsSync(path())) return null;
  try {
    const o = JSON.parse(readFileSync(path(), "utf8")) as SlackFile;
    return typeof o.token === "string" && o.token ? o : null;
  } catch {
    return null;
  }
}

type SlackReply = { ok: boolean; error?: string; needed?: string } & Record<string, unknown>;

async function call<T extends SlackReply>(
  token: string,
  method: string,
  params: Record<string, string | number | boolean | undefined> = {},
): Promise<{ body: T; scopes: string[] }> {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) form.set(k, String(v));
  let res: Response;
  try {
    // RIG_SLACK_API: a stand-in Slack for tests.
    res = await fetcher(`${process.env.RIG_SLACK_API ?? "https://slack.com/api"}/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new SlackError(`Couldn't reach Slack: ${(e as Error).message}`);
  }
  if (res.status === 429) {
    const wait = res.headers.get("retry-after") ?? "a few";
    throw new SlackError(`Slack asked Rig to slow down. Try again in ${wait} seconds.`);
  }
  const body = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as T;
  if (!body.ok) throw new SlackError(slackError(body));
  const scopes = (res.headers.get("x-oauth-scopes") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return { body, scopes };
}

function slackError(b: SlackReply): string {
  switch (b.error) {
    case "invalid_auth":
    case "not_authed":
    case "token_revoked":
    case "account_inactive":
      return "Slack didn't accept the token. Connect Slack again in Settings → Integrations.";
    case "missing_scope":
      return `The Slack app is missing the ${b.needed ?? "needed"} permission. Add it under OAuth & Permissions, reinstall the app, and connect again.`;
    case "not_in_channel":
      return "You're not in that channel.";
    case "channel_not_found":
      return "Slack can't find that channel.";
    case "not_allowed_token_type":
      return "Use the User OAuth Token (xoxp-…). Bot tokens can't search or read your DMs.";
    default:
      return `Slack: ${b.error ?? "unknown error"}`;
  }
}

function saved(): SlackFile {
  const s = readSaved();
  if (!s) throw new SlackError("Connect Slack first in Settings → Integrations.");
  return s;
}

function mask(t: string) {
  return t.length > 12 ? `${t.slice(0, 5)}…${t.slice(-4)}` : "••••";
}

export function slackStatus(): SlackStatus {
  const s = readSaved();
  if (!s)
    return {
      configured: false,
      team: null,
      user: null,
      url: null,
      tokenPreview: null,
      canSearch: false,
      canPost: false,
    };
  return {
    configured: true,
    team: s.team,
    user: s.user,
    url: s.url,
    tokenPreview: mask(s.token),
    canSearch: s.scopes.length === 0 || s.scopes.includes("search:read"),
    canPost: s.scopes.length === 0 || s.scopes.includes("chat:write"),
  };
}

/** Checks the token with Slack and saves it. */
export async function slackConnect(token: string): Promise<SlackStatus> {
  const t = token.trim();
  if (!/^xox[pbe]-/.test(t))
    throw new SlackError("That doesn't look like a Slack token. It starts with xoxp-.");
  const { body, scopes } = await call<
    SlackReply & { team_id: string; team: string; user_id: string; user: string; url: string }
  >(t, "auth.test").catch((e: Error) => {
    throw /didn't accept/.test(e.message)
      ? new SlackError(
          "Slack didn't accept that token. Copy the User OAuth Token (xoxp-…) from OAuth & Permissions again.",
        )
      : e;
  });
  const file: SlackFile = {
    token: t,
    teamId: body.team_id,
    team: body.team,
    userId: body.user_id,
    user: body.user,
    url: body.url,
    scopes,
  };
  writeFileSync(path(), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  users = null;
  return slackStatus();
}

export function slackDisconnect(): SlackStatus {
  rmSync(path(), { force: true });
  users = null;
  return slackStatus();
}

// ---------- People ----------

type SlackUser = {
  id: string;
  name: string;
  deleted?: boolean;
  is_bot?: boolean;
  profile?: { display_name?: string; real_name?: string };
  real_name?: string;
};
let users: { at: number; byId: Map<string, string> } | null = null;

async function userNames(token: string): Promise<Map<string, string>> {
  if (users && Date.now() - users.at < 10 * 60_000) return users.byId;
  const byId = new Map<string, string>();
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const { body } = await call<
      SlackReply & { members: SlackUser[]; response_metadata?: { next_cursor?: string } }
    >(token, "users.list", { limit: 500, cursor });
    for (const u of body.members)
      byId.set(
        u.id,
        u.profile?.display_name || u.profile?.real_name || u.real_name || u.name || u.id,
      );
    cursor = body.response_metadata?.next_cursor || undefined;
    if (!cursor) break;
  }
  users = { at: Date.now(), byId };
  return byId;
}

/** Slack's markup to plain text: mentions, channel links and links. */
export function slackText(text: string, names: Map<string, string>): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => `@${names.get(id) ?? id}`)
    .replace(/<#[CG][A-Z0-9]+\|([^>]*)>/g, "#$1")
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, "$2 ($1)")
    .replace(/<(https?:[^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// ---------- Channels and messages ----------

type RawChannel = {
  id: string;
  name?: string;
  is_im?: boolean;
  is_mpim?: boolean;
  is_private?: boolean;
  is_member?: boolean;
  is_archived?: boolean;
  user?: string;
  updated?: number;
  purpose?: { value?: string };
};

export async function slackChannels(): Promise<SlackChannel[]> {
  const s = saved();
  const names = await userNames(s.token);
  const out: SlackChannel[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const { body } = await call<
      SlackReply & { channels: RawChannel[]; response_metadata?: { next_cursor?: string } }
    >(s.token, "users.conversations", {
      types: "public_channel,private_channel,mpim,im",
      exclude_archived: true,
      limit: 200,
      cursor,
    });
    for (const c of body.channels) {
      if (c.is_archived) continue;
      const kind = c.is_im ? "dm" : c.is_mpim ? "group" : c.is_private ? "private" : "channel";
      const name = c.is_im
        ? (names.get(c.user ?? "") ?? c.user ?? "Direct message")
        : c.is_mpim
          ? (c.name ?? "Group")
              .replace(/^mpdm-/, "")
              .replace(/-\d+$/, "")
              .split("--")
              .join(", ")
          : (c.name ?? c.id);
      out.push({ id: c.id, name, kind, updated: c.updated ?? null });
    }
    cursor = body.response_metadata?.next_cursor || undefined;
    if (!cursor) break;
  }
  const rank = { channel: 0, private: 1, group: 2, dm: 3 } as const;
  out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name));
  return out;
}

type RawMessage = {
  ts: string;
  user?: string;
  username?: string;
  bot_profile?: { name?: string };
  text?: string;
  thread_ts?: string;
  reply_count?: number;
  subtype?: string;
  files?: { name?: string }[];
};

function toMessage(m: RawMessage, names: Map<string, string>, base: string, channel: string) {
  const files = (m.files ?? []).map((f) => f.name).filter(Boolean);
  const text =
    slackText(m.text ?? "", names) + (files.length ? `\n[files: ${files.join(", ")}]` : "");
  const msg: SlackMessage = {
    ts: m.ts,
    author: m.user ? (names.get(m.user) ?? m.user) : (m.bot_profile?.name ?? m.username ?? "Slack"),
    text,
    at: Math.round(Number(m.ts) * 1000),
    replies: m.reply_count ?? 0,
    threadTs: m.thread_ts ?? null,
    link: `${base.replace(/\/$/, "")}/archives/${channel}/p${m.ts.replace(".", "")}`,
  };
  return msg;
}

/** The latest messages in a channel or DM (oldest first), or the replies of one thread. */
export async function slackHistory(
  channel: string,
  opts: { threadTs?: string; limit?: number } = {},
): Promise<SlackHistory> {
  const s = saved();
  const names = await userNames(s.token);
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 100);
  const { body } = opts.threadTs
    ? await call<SlackReply & { messages: RawMessage[]; has_more?: boolean }>(
        s.token,
        "conversations.replies",
        { channel, ts: opts.threadTs, limit },
      )
    : await call<SlackReply & { messages: RawMessage[]; has_more?: boolean }>(
        s.token,
        "conversations.history",
        { channel, limit },
      );
  const shown = body.messages.filter(
    (m) =>
      !m.subtype ||
      ["bot_message", "thread_broadcast", "file_share", "me_message"].includes(m.subtype),
  );
  const messages = shown.map((m) => toMessage(m, names, s.url, channel));
  messages.sort((a, b) => a.at - b.at);
  return { channel, messages, more: Boolean(body.has_more) };
}

export async function slackSearch(query: string): Promise<SlackSearchResult> {
  const s = saved();
  const names = await userNames(s.token);
  const { body } = await call<
    SlackReply & {
      messages: {
        total: number;
        matches: (RawMessage & {
          channel: { id: string; name?: string; is_im?: boolean };
          permalink?: string;
        })[];
      };
    }
  >(s.token, "search.messages", { query, count: 30, sort: "timestamp" });
  return {
    total: body.messages.total,
    messages: body.messages.matches.map((m) => ({
      ...toMessage(m, names, s.url, m.channel.id),
      ...(m.permalink ? { link: m.permalink } : {}),
      channel: m.channel.id,
      channelName: m.channel.is_im ? "Direct message" : `#${m.channel.name ?? m.channel.id}`,
    })),
  };
}

/** Posts as the user. */
export async function slackPost(
  channel: string,
  text: string,
  threadTs?: string,
): Promise<{ ts: string; link: string }> {
  const s = saved();
  const { body } = await call<SlackReply & { ts: string; channel: string }>(
    s.token,
    "chat.postMessage",
    { channel, text, thread_ts: threadTs, unfurl_links: false },
  );
  return {
    ts: body.ts,
    link: `${s.url.replace(/\/$/, "")}/archives/${body.channel}/p${body.ts.replace(".", "")}`,
  };
}

/** Link that opens Slack's "create app" page with Rig's manifest filled in. */
export function slackManifestUrl(): string {
  const manifest = {
    display_information: {
      name: "Rig",
      description: "Lets Rig read and post Slack messages for you, from your own computer.",
    },
    oauth_config: { scopes: { user: SLACK_USER_SCOPES } },
    settings: {
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`;
}
