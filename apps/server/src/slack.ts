/**
 * Slack for threads: the user's own Slack token (from a Slack app they make from Rig's manifest)
 * lets Rig list their channels and DMs, read recent messages, search, and post. The token stays
 * in ~/.rigcode/slack.json (mode 600) and is only sent to slack.com.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  SlackChannel,
  SlackFileInfo,
  SlackHistory,
  SlackMentions,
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
  "files:read",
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
    canReadFiles: s.scopes.length === 0 || s.scopes.includes("files:read"),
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
  activity = null;
  readMarks.clear();
  mentionCache = null;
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
  profile?: { display_name?: string; real_name?: string; image_48?: string; image_72?: string };
  real_name?: string;
};
type Person = { name: string; image: string | null };
let users: { at: number; byId: Map<string, Person> } | null = null;

async function people(token: string): Promise<Map<string, Person>> {
  if (users && Date.now() - users.at < 10 * 60_000) return users.byId;
  const byId = new Map<string, Person>();
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const { body } = await call<
      SlackReply & { members: SlackUser[]; response_metadata?: { next_cursor?: string } }
    >(token, "users.list", { limit: 500, cursor });
    for (const u of body.members)
      byId.set(u.id, {
        name: u.profile?.display_name || u.profile?.real_name || u.real_name || u.name || u.id,
        image: u.profile?.image_72 ?? u.profile?.image_48 ?? null,
      });
    cursor = body.response_metadata?.next_cursor || undefined;
    if (!cursor) break;
  }
  users = { at: Date.now(), byId };
  return byId;
}

const nameMap = (p: Map<string, Person>) => new Map([...p].map(([id, v]) => [id, v.name]));

/**
 * Slack's markup to plain text: mentions, channel links and links. With `keepLinks`, labelled
 * links stay as <url|label> so the window can show the label as the link.
 */
export function slackText(
  text: string,
  names: Map<string, string>,
  opts: { keepLinks?: boolean } = {},
): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => `@${names.get(id) ?? id}`)
    .replace(/<#[CG][A-Z0-9]+\|([^>]*)>/g, "#$1")
    .replace(/<#([CG][A-Z0-9]+)>/g, "#$1")
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
    .replace(/<!subteam\^[A-Z0-9]+\|?([^>]*)>/g, (_, n: string) => n || "@team")
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, opts.keepLinks ? "\uE000$1|$2\uE001" : "$2 ($1)")
    .replace(/<(https?:[^>]+)>/g, "$1")
    .replace(/<mailto:[^|>]+\|([^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\uE000([^|\uE001]+)\|([^\uE001]+)\uE001/g, "<$1|$2>");
}

// ---------- Recent activity ----------

type SearchMatch = RawMessage & {
  channel: { id: string; name?: string; is_im?: boolean; is_mpim?: boolean };
  permalink?: string;
};

async function search(token: string, query: string, pages = 1, count = 100) {
  const out: SearchMatch[] = [];
  let total = 0;
  for (let page = 1; page <= pages; page++) {
    const { body } = await call<
      SlackReply & {
        messages: { total: number; matches: SearchMatch[]; paging?: { pages?: number } };
      }
    >(token, "search.messages", { query, count, page, sort: "timestamp" });
    total = body.messages.total;
    out.push(...body.messages.matches);
    if (page >= (body.messages.paging?.pages ?? 1)) break;
  }
  return { total, matches: out };
}

const day = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

type Activity = { last: Map<string, number>; fromOthers: Map<string, number> };
let activity: (Activity & { at: number }) | null = null;

/**
 * When each conversation last had a message, and a message from someone else, from a search of
 * the last week.
 */
async function recentActivity(token: string, canSearch: boolean, me: string): Promise<Activity> {
  const none = { last: new Map<string, number>(), fromOthers: new Map<string, number>() };
  if (!canSearch) return none;
  if (activity && Date.now() - activity.at < 3 * 60_000) return activity;
  const { last, fromOthers } = none;
  try {
    const { matches } = await search(token, `after:${day(8)}`, 3);
    for (const m of matches) {
      const at = Math.round(Number(m.ts) * 1000);
      if (at > (last.get(m.channel.id) ?? 0)) last.set(m.channel.id, at);
      // Thread replies don't move the channel's read mark, so they can't make it unread.
      const reply = /[?&]thread_ts=/.test(m.permalink ?? "") && !m.permalink?.includes(m.ts);
      if (m.user !== me && !reply && at > (fromOthers.get(m.channel.id) ?? 0))
        fromOthers.set(m.channel.id, at);
    }
  } catch {
    // Activity is a nicety; the channel list works without it.
  }
  activity = { at: Date.now(), last, fromOthers };
  return activity;
}

/** Where the user last read each conversation (Slack's last_read), by channel id. */
const readMarks = new Map<string, { lastRead: number | null; activity: number; at: number }>();

/**
 * last_read of the conversations with recent messages from others. Slack only gives it one
 * conversation at a time, so only those are asked, a few at once, and kept until new activity.
 */
async function lastReads(token: string, recent: Map<string, number>) {
  const ids = [...recent.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 80)
    .filter(([id, at]) => {
      const c = readMarks.get(id);
      return !c || c.activity !== at || Date.now() - c.at > 10 * 60_000;
    })
    .map(([id]) => id);
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const { body } = await call<SlackReply & { channel?: { last_read?: string } }>(
          token,
          "conversations.info",
          { channel: id },
        );
        const lr = body.channel?.last_read;
        readMarks.set(id, {
          lastRead: lr && lr !== "0000000000.000000" ? Math.round(Number(lr) * 1000) : null,
          activity: recent.get(id) ?? 0,
          at: Date.now(),
        });
      } catch {
        return; // rate limited or offline: the rest stay unknown
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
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
  topic?: { value?: string };
};

const canSearch = (s: SlackFile) => s.scopes.length === 0 || s.scopes.includes("search:read");

export async function slackChannels(): Promise<SlackChannel[]> {
  const s = saved();
  const [who, { last, fromOthers }] = await Promise.all([
    people(s.token),
    recentActivity(s.token, canSearch(s), s.userId),
  ]);
  await lastReads(s.token, fromOthers);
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
      const person = c.is_im ? who.get(c.user ?? "") : undefined;
      const name = c.is_im
        ? (person?.name ?? c.user ?? "Direct message")
        : c.is_mpim
          ? (c.name ?? "Group")
              .replace(/^mpdm-/, "")
              .replace(/-\d+$/, "")
              .split("--")
              .join(", ")
          : (c.name ?? c.id);
      out.push({
        id: c.id,
        name,
        kind,
        updated: c.updated ?? null,
        lastActivity: last.get(c.id) ?? null,
        lastFromOthers: fromOthers.get(c.id) ?? null,
        // 0: never read; left out: not known (Slack wasn't asked, or said slow down).
        lastRead: readMarks.has(c.id) ? (readMarks.get(c.id)?.lastRead ?? 0) : undefined,
        topic: c.topic?.value || c.purpose?.value || null,
        image: person?.image ?? null,
        userId: c.is_im ? (c.user ?? null) : null,
      });
    }
    cursor = body.response_metadata?.next_cursor || undefined;
    if (!cursor) break;
  }
  const rank = { channel: 0, private: 0, group: 1, dm: 1 } as const;
  out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name));
  return out;
}

type RawMessage = {
  ts: string;
  user?: string;
  username?: string;
  bot_profile?: { name?: string; icons?: { image_72?: string; image_48?: string } };
  text?: string;
  thread_ts?: string;
  reply_count?: number;
  subtype?: string;
  files?: RawFile[];
  reactions?: { name: string; count: number; users?: string[] }[];
  /** Old-style attachments, where many bots put their text. */
  attachments?: { fallback?: string; pretext?: string; title?: string; text?: string }[];
};

/** A bot message's text when it only has attachments. */
function attachmentText(m: RawMessage): string {
  return (m.attachments ?? [])
    .map(
      (a) => [a.pretext, a.title, a.text].filter(Boolean).join("\n").trim() || (a.fallback ?? ""),
    )
    .filter(Boolean)
    .join("\n\n");
}

type RawFile = {
  id?: string;
  name?: string;
  title?: string;
  mimetype?: string;
  filetype?: string;
  size?: number;
  url_private?: string;
  thumb_480?: string;
  thumb_360?: string;
  thumb_pdf?: string;
  thumb_video?: string;
  permalink?: string;
  mode?: string;
};

function toFile(f: RawFile): SlackFileInfo | null {
  if (!f.id || f.mode === "tombstone" || f.mode === "hidden_by_limit") return null;
  return {
    id: f.id,
    name: f.name || f.title || "file",
    mimetype: f.mimetype ?? "application/octet-stream",
    filetype: f.filetype ?? "",
    size: f.size ?? 0,
    url: f.url_private ?? null,
    thumb: f.thumb_480 ?? f.thumb_360 ?? f.thumb_pdf ?? f.thumb_video ?? null,
    permalink: f.permalink ?? null,
  };
}

function toMessage(m: RawMessage, who: Map<string, Person>, base: string, channel: string) {
  const files = (m.files ?? []).map(toFile).filter((f): f is SlackFileInfo => f !== null);
  const raw = m.text?.trim() ? m.text : attachmentText(m);
  const text = slackText(raw, nameMap(who), { keepLinks: true });
  const person = m.user ? who.get(m.user) : undefined;
  const msg: SlackMessage = {
    ts: m.ts,
    author: person?.name ?? (m.user || m.bot_profile?.name || m.username || "Slack"),
    authorId: m.user ?? null,
    authorImage:
      person?.image ?? m.bot_profile?.icons?.image_72 ?? m.bot_profile?.icons?.image_48 ?? null,
    text,
    at: Math.round(Number(m.ts) * 1000),
    replies: m.reply_count ?? 0,
    threadTs: m.thread_ts ?? null,
    reactions: (m.reactions ?? []).map((r) => ({ name: r.name, count: r.count })),
    ...(files.length ? { files } : {}),
    link: `${base.replace(/\/$/, "")}/archives/${channel}/p${m.ts.replace(".", "")}`,
  };
  return msg;
}

const SHOWN_SUBTYPES = ["bot_message", "thread_broadcast", "file_share", "me_message"];

/** The latest messages in a channel or DM (oldest first), or the replies of one thread. */
export async function slackHistory(
  channel: string,
  opts: { threadTs?: string; limit?: number } = {},
): Promise<SlackHistory> {
  const s = saved();
  const who = await people(s.token);
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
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
  const shown = body.messages.filter((m) => !m.subtype || SHOWN_SUBTYPES.includes(m.subtype));
  const messages = shown.map((m) => toMessage(m, who, s.url, channel));
  messages.sort((a, b) => a.at - b.at);
  return { channel, messages, more: Boolean(body.has_more), me: s.userId };
}

function channelLabel(c: SearchMatch["channel"]) {
  return c.is_im ? "Direct message" : c.is_mpim ? "Group message" : `#${c.name ?? c.id}`;
}

export async function slackSearch(query: string): Promise<SlackSearchResult> {
  const s = saved();
  const who = await people(s.token);
  const { total, matches } = await search(s.token, query, 1, 30);
  return {
    total,
    messages: matches.map((m) => ({
      ...toMessage(m, who, s.url, m.channel.id),
      ...(m.permalink ? { link: m.permalink } : {}),
      threadTs: m.thread_ts ?? threadOf(m.permalink) ?? null,
      channel: m.channel.id,
      channelName: channelLabel(m.channel),
    })),
  };
}

/** A search hit's thread, from its permalink (…?thread_ts=…). */
function threadOf(permalink?: string): string | null {
  return permalink ? (/[?&]thread_ts=(\d+\.\d+)/.exec(permalink)?.[1] ?? null) : null;
}

let mentionCache: { at: number; value: SlackMentions } | null = null;

/**
 * Where the user was @mentioned in the last two weeks, and whether they answered: a reply of
 * theirs later in the same thread (or, outside threads, later in the conversation), or a reaction
 * on the message. Also DMs whose last message is someone else's.
 */
export async function slackMentions(refresh = false): Promise<SlackMentions> {
  const s = saved();
  if (!canSearch(s))
    throw new SlackError(
      "Finding mentions needs Slack's search:read permission. Add it to the app, reinstall it, and connect again.",
    );
  if (!refresh && mentionCache && Date.now() - mentionCache.at < 2 * 60_000)
    return mentionCache.value;
  const who = await people(s.token);
  const { matches } = await search(s.token, `<@${s.userId}> after:${day(15)}`, 1, 40);
  const mine = (m: RawMessage) => m.user === s.userId;
  const items = matches.filter((m) => !mine(m)).slice(0, 30);

  const answered = async (m: SearchMatch): Promise<boolean> => {
    const root = m.thread_ts ?? threadOf(m.permalink) ?? m.ts;
    try {
      const { body } = await call<SlackReply & { messages: RawMessage[] }>(
        s.token,
        "conversations.replies",
        { channel: m.channel.id, ts: root, limit: 100 },
      );
      const self = body.messages.find((x) => x.ts === m.ts);
      if (self?.reactions?.some((r) => r.users?.includes(s.userId))) return true;
      if (body.messages.some((x) => mine(x) && Number(x.ts) > Number(m.ts))) return true;
      // Not in a thread: a message of theirs later in the conversation counts.
      if (body.messages.length <= 1) {
        const later = await call<SlackReply & { messages: RawMessage[] }>(
          s.token,
          "conversations.history",
          { channel: m.channel.id, oldest: m.ts, limit: 50 },
        );
        return later.body.messages.some((x) => mine(x));
      }
      return false;
    } catch {
      return false;
    }
  };

  const out: SlackMessage[] = [];
  for (let i = 0; i < items.length; i += 4) {
    const batch = items.slice(i, i + 4);
    const done = await Promise.all(batch.map(answered));
    for (const [j, m] of batch.entries())
      out.push({
        ...toMessage(m, who, s.url, m.channel.id),
        ...(m.permalink ? { link: m.permalink } : {}),
        threadTs: m.thread_ts ?? threadOf(m.permalink) ?? null,
        channel: m.channel.id,
        channelName: channelLabel(m.channel),
        answered: done[j],
      });
  }
  const value: SlackMentions = { me: s.userId, messages: out };
  mentionCache = { at: Date.now(), value };
  return value;
}

/** The biggest file Rig fetches for showing in the window (it goes over the socket). */
export const MAX_SLACK_FILE = 10 * 1024 * 1024;

const slackHost = (h: string) =>
  h === "slack.com" ||
  h.endsWith(".slack.com") ||
  h.endsWith(".slack-edge.com") ||
  h.endsWith(".slack-files.com");

/** A file (or thumbnail) from Slack, fetched with the token, which only goes to Slack's hosts. */
export async function slackFile(url: string): Promise<{ contentType: string; base64: string }> {
  const s = saved();
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new SlackError("That isn't a Slack file link.");
  }
  if (u.protocol !== "https:" || !slackHost(u.hostname))
    throw new SlackError("That isn't a Slack file link.");
  let res: Response;
  try {
    res = await fetcher(u.toString(), {
      headers: { Authorization: `Bearer ${s.token}` },
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SlackError(`Couldn't reach Slack: ${(e as Error).message}`);
  }
  const type = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0] ?? "";
  // Without files:read Slack answers with its sign-in page instead of the file.
  if (!res.ok || type === "text/html")
    throw new SlackError(
      s.scopes.length && !s.scopes.includes("files:read")
        ? "Showing Slack files needs the files:read permission. Add it to the Rig app under OAuth & Permissions, reinstall it, and connect again."
        : `Slack didn't send the file (${res.status}).`,
    );
  const size = Number(res.headers.get("content-length") ?? 0);
  if (size > MAX_SLACK_FILE)
    throw new SlackError("That file is too big to show here. Open it in Slack.");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_SLACK_FILE)
    throw new SlackError("That file is too big to show here. Open it in Slack.");
  return { contentType: type, base64: buf.toString("base64") };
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
