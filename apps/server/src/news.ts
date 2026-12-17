/**
 * The News page: fresh tech news (Hacker News, Lobsters and a few tech sites' feeds) and the
 * status of the platforms developers lean on (GitHub, the AI providers, clouds, registries).
 * Everything is public and keyless; answers are cached for a few minutes so the page and the
 * sidebar's alert dot can ask often without hammering anyone.
 */
import type {
  NewsItem,
  NewsResult,
  NewsSource,
  PlatformIncident,
  PlatformStatus,
} from "@rigcode/contracts";

const TTL = 5 * 60_000;
const UA = "Rig (https://github.com/github-bishwajeet/rigcode)";

let fetcher: typeof fetch = (...a) => globalThis.fetch(...a);
/** Tests swap the network out. */
export function setNewsFetch(f: typeof fetch) {
  fetcher = f;
  cache = null;
}

async function get(url: string): Promise<Response> {
  const res = await fetcher(url, {
    headers: { "User-Agent": UA, Accept: "application/json, application/xml, text/xml, */*" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}
const json = async <T>(url: string) => (await (await get(url)).json()) as T;
const text = async (url: string) => (await get(url)).text();

// ---------- News ----------

type Feed = { id: string; name: string; load: () => Promise<NewsItem[]> };

function decode(s: string): string {
  return s
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

const tag = (xml: string, name: string) =>
  new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1];

/** RSS 2.0 items or Atom entries, enough for a headline list. Exported for tests. */
export function parseFeed(xml: string, source: string): NewsItem[] {
  const out: NewsItem[] = [];
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  for (const b of blocks.slice(0, 30)) {
    const title = decode(tag(b, "title") ?? "");
    const link =
      decode(tag(b, "link") ?? "") ||
      /<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(b)?.[1] ||
      /<link[^>]*href=["']([^"']+)["']/i.exec(b)?.[1] ||
      "";
    const when = tag(b, "pubDate") ?? tag(b, "published") ?? tag(b, "updated") ?? tag(b, "dc:date");
    const at = when ? Date.parse(decode(when)) : Number.NaN;
    if (!title || !/^https?:\/\//.test(link)) continue;
    out.push({
      id: `${source}:${link}`,
      source,
      title,
      url: link,
      discussion: null,
      points: null,
      comments: null,
      at: Number.isFinite(at) ? at : Date.now(),
    });
  }
  return out;
}

const FEEDS: Feed[] = [
  {
    id: "hn",
    name: "Hacker News",
    load: async () => {
      type Hit = {
        objectID: string;
        title: string;
        url: string | null;
        points: number;
        num_comments: number;
        created_at_i: number;
      };
      const r = await json<{ hits: Hit[] }>(
        "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30",
      );
      return r.hits.map((h) => {
        const discussion = `https://news.ycombinator.com/item?id=${h.objectID}`;
        return {
          id: `hn:${h.objectID}`,
          source: "hn",
          title: h.title,
          url: h.url || discussion,
          discussion,
          points: h.points ?? null,
          comments: h.num_comments ?? null,
          at: h.created_at_i * 1000,
        };
      });
    },
  },
  {
    id: "lobsters",
    name: "Lobsters",
    load: async () => {
      type Story = {
        short_id: string;
        title: string;
        url: string;
        comments_url: string;
        score: number;
        comment_count: number;
        created_at: string;
      };
      const r = await json<Story[]>("https://lobste.rs/hottest.json");
      return r.slice(0, 25).map((s) => ({
        id: `lobsters:${s.short_id}`,
        source: "lobsters",
        title: s.title,
        url: s.url || s.comments_url,
        discussion: s.comments_url,
        points: s.score,
        comments: s.comment_count,
        at: Date.parse(s.created_at),
      }));
    },
  },
  {
    id: "verge",
    name: "The Verge",
    load: async () => parseFeed(await text("https://www.theverge.com/rss/tech/index.xml"), "verge"),
  },
  {
    id: "ars",
    name: "Ars Technica",
    load: async () =>
      parseFeed(await text("https://feeds.arstechnica.com/arstechnica/technology-lab"), "ars"),
  },
  {
    id: "techcrunch",
    name: "TechCrunch",
    load: async () => parseFeed(await text("https://techcrunch.com/feed/"), "techcrunch"),
  },
];

// ---------- Platform status ----------

type Impact = PlatformIncident["impact"];

/** Pages on Atlassian Statuspage (or a compatible API): /api/v2/summary.json and incidents.json. */
const STATUSPAGES: { id: string; name: string; url: string; group: PlatformStatus["group"] }[] = [
  { id: "github", name: "GitHub", url: "https://www.githubstatus.com", group: "code" },
  { id: "claude", name: "Claude", url: "https://status.claude.com", group: "ai" },
  { id: "openai", name: "OpenAI", url: "https://status.openai.com", group: "ai" },
  { id: "cursor", name: "Cursor", url: "https://status.cursor.com", group: "ai" },
  { id: "cloudflare", name: "Cloudflare", url: "https://www.cloudflarestatus.com", group: "cloud" },
  { id: "vercel", name: "Vercel", url: "https://www.vercel-status.com", group: "cloud" },
  { id: "netlify", name: "Netlify", url: "https://www.netlifystatus.com", group: "cloud" },
  { id: "supabase", name: "Supabase", url: "https://status.supabase.com", group: "cloud" },
  {
    id: "digitalocean",
    name: "DigitalOcean",
    url: "https://status.digitalocean.com",
    group: "cloud",
  },
  { id: "npm", name: "npm", url: "https://status.npmjs.org", group: "code" },
  { id: "docker", name: "Docker", url: "https://www.dockerstatus.com", group: "code" },
  {
    id: "bitbucket",
    name: "Bitbucket",
    url: "https://bitbucket.status.atlassian.com",
    group: "code",
  },
  { id: "linear", name: "Linear", url: "https://linearstatus.com", group: "work" },
  { id: "figma", name: "Figma", url: "https://status.figma.com", group: "work" },
  { id: "discord", name: "Discord", url: "https://discordstatus.com", group: "work" },
];

const RECENT = 48 * 3600_000;
const RANK: Record<Impact, number> = { none: 0, maintenance: 1, minor: 2, major: 3, critical: 4 };

function worst(list: PlatformIncident[]): Impact {
  return list.reduce<Impact>((w, i) => (RANK[i.impact] > RANK[w] ? i.impact : w), "none");
}

type SpIncident = {
  id: string;
  name: string;
  status: string;
  impact: string;
  created_at: string;
  updated_at: string;
  resolved_at?: string | null;
  shortlink?: string;
  incident_updates?: { body: string }[];
};

function spIncident(i: SpIncident, page: string): PlatformIncident {
  const impact = (
    ["none", "minor", "major", "critical", "maintenance"].includes(i.impact) ? i.impact : "minor"
  ) as Impact;
  return {
    id: i.id,
    title: i.name,
    status: i.status,
    impact,
    startedAt: Date.parse(i.created_at),
    updatedAt: Date.parse(i.updated_at),
    resolvedAt: i.resolved_at ? Date.parse(i.resolved_at) : null,
    url: i.shortlink || `${page}/incidents/${i.id}`,
    update: i.incident_updates?.[0]?.body?.slice(0, 500) ?? null,
  };
}

async function statuspage(p: (typeof STATUSPAGES)[number]): Promise<PlatformStatus> {
  const [summary, history] = await Promise.all([
    json<{ status: { indicator: string; description: string }; incidents?: SpIncident[] }>(
      `${p.url}/api/v2/summary.json`,
    ),
    json<{ incidents?: SpIncident[] }>(`${p.url}/api/v2/incidents.json`).catch(() => ({
      incidents: [] as SpIncident[],
    })),
  ]);
  const active = (summary.incidents ?? []).map((i) => spIncident(i, p.url));
  const recent = (history.incidents ?? [])
    .filter((i) => ["resolved", "postmortem"].includes(i.status))
    .map((i) => spIncident(i, p.url))
    .filter((i) => Date.now() - (i.resolvedAt ?? i.updatedAt) < RECENT);
  const indicator = summary.status.indicator as Impact;
  return {
    id: p.id,
    name: p.name,
    url: p.url,
    group: p.group,
    impact: RANK[indicator] !== undefined ? indicator : worst(active),
    summary: summary.status.description,
    active,
    recent,
    error: null,
  };
}

async function slackPlatform(): Promise<PlatformStatus> {
  type SlackIncident = {
    id: number;
    title: string;
    type: "incident" | "notice" | "outage";
    status: string;
    url: string;
    date_created: string;
    date_updated: string;
  };
  const r = await json<{ status: string; active_incidents: SlackIncident[] }>(
    "https://slack-status.com/api/v2.0.0/current",
  );
  const active = r.active_incidents.map<PlatformIncident>((i) => ({
    id: String(i.id),
    title: i.title,
    status: i.status,
    impact: i.type === "outage" ? "major" : i.type === "incident" ? "minor" : "none",
    startedAt: Date.parse(i.date_created),
    updatedAt: Date.parse(i.date_updated),
    resolvedAt: null,
    url: i.url,
    update: null,
  }));
  const impact = worst(active);
  return {
    id: "slack",
    name: "Slack",
    url: "https://slack-status.com",
    group: "work",
    impact,
    summary: impact === "none" ? "All Systems Operational" : "Having trouble",
    active,
    recent: [],
    error: null,
  };
}

async function googleCloud(): Promise<PlatformStatus> {
  type GcpIncident = {
    id: string;
    external_desc: string;
    begin: string;
    end?: string | null;
    modified: string;
    severity: "low" | "medium" | "high";
    uri: string;
    status_impact?: string;
    most_recent_update?: { text?: string; status?: string };
  };
  const list = await json<GcpIncident[]>("https://status.cloud.google.com/incidents.json");
  const conv = (i: GcpIncident): PlatformIncident => ({
    id: i.id,
    title: i.external_desc,
    status: i.end ? "resolved" : (i.most_recent_update?.status ?? "ongoing").toLowerCase(),
    impact: i.severity === "high" ? "major" : i.severity === "medium" ? "minor" : "none",
    startedAt: Date.parse(i.begin),
    updatedAt: Date.parse(i.modified),
    resolvedAt: i.end ? Date.parse(i.end) : null,
    url: `https://status.cloud.google.com/${i.uri}`,
    update: i.most_recent_update?.text?.slice(0, 500) ?? null,
  });
  const active = list.filter((i) => !i.end).map(conv);
  const recent = list.filter((i) => i.end && Date.now() - Date.parse(i.end) < RECENT).map(conv);
  const impact = worst(active);
  return {
    id: "gcp",
    name: "Google Cloud",
    url: "https://status.cloud.google.com",
    group: "cloud",
    impact,
    summary: active.length ? `${active.length} ongoing` : "All Systems Operational",
    active,
    recent,
    error: null,
  };
}

async function aws(): Promise<PlatformStatus> {
  type AwsEvent = {
    date: string;
    arn: string;
    region_name: string;
    status: string;
    service_name: string;
    summary: string;
    event_log?: { timestamp: number; message: string; status: number }[];
  };
  // AWS serves this as UTF-16.
  const buf = new Uint8Array(
    await (await get("https://health.aws.amazon.com/public/currentevents")).arrayBuffer(),
  );
  const be = (buf[0] === 0xfe && buf[1] === 0xff) || buf[0] === 0;
  const le = (buf[0] === 0xff && buf[1] === 0xfe) || (!be && buf[1] === 0);
  const body = new TextDecoder(be ? "utf-16be" : le ? "utf-16le" : "utf-8")
    .decode(buf)
    .replace(/^\uFEFF/, "");
  const events = body.trim() ? (JSON.parse(body) as AwsEvent[]) : [];
  const active = events.map<PlatformIncident>((e) => {
    const last = e.event_log?.at(-1);
    const level = Number(e.status);
    return {
      id: e.arn,
      title: `${e.service_name} (${e.region_name}): ${e.summary}`,
      status: "ongoing",
      impact: level >= 3 ? "major" : level === 2 ? "minor" : "none",
      startedAt: Number(e.date) * 1000,
      updatedAt: last ? last.timestamp * 1000 : Number(e.date) * 1000,
      resolvedAt: null,
      url: "https://health.aws.amazon.com/health/status",
      update: last?.message?.slice(0, 500) ?? null,
    };
  });
  const impact = worst(active);
  return {
    id: "aws",
    name: "AWS",
    url: "https://health.aws.amazon.com/health/status",
    group: "cloud",
    impact,
    summary: active.length ? `${active.length} ongoing` : "All Systems Operational",
    active,
    recent: [],
    error: null,
  };
}

const PLATFORMS: {
  id: string;
  name: string;
  url: string;
  group: PlatformStatus["group"];
  load: () => Promise<PlatformStatus>;
}[] = [
  ...STATUSPAGES.map((p) => ({ ...p, load: () => statuspage(p) })),
  {
    id: "slack",
    name: "Slack",
    url: "https://slack-status.com",
    group: "work",
    load: slackPlatform,
  },
  {
    id: "gcp",
    name: "Google Cloud",
    url: "https://status.cloud.google.com",
    group: "cloud",
    load: googleCloud,
  },
  {
    id: "aws",
    name: "AWS",
    url: "https://health.aws.amazon.com/health/status",
    group: "cloud",
    load: aws,
  },
];

// ---------- Both, cached ----------

let cache: { at: number; value: NewsResult } | null = null;
let inflight: Promise<NewsResult> | null = null;

async function load(): Promise<NewsResult> {
  const sources: NewsSource[] = [];
  const [news, platforms] = await Promise.all([
    Promise.all(
      FEEDS.map(async (f) => {
        try {
          const items = await f.load();
          sources.push({ id: f.id, name: f.name, ok: true, error: null });
          return items;
        } catch (e) {
          sources.push({ id: f.id, name: f.name, ok: false, error: (e as Error).message });
          return [];
        }
      }),
    ),
    Promise.all(
      PLATFORMS.map(async (p) => {
        try {
          return await p.load();
        } catch (e) {
          return {
            id: p.id,
            name: p.name,
            url: p.url,
            group: p.group,
            impact: "none",
            summary: "Couldn't check",
            active: [],
            recent: [],
            error: (e as Error).message,
          } satisfies PlatformStatus;
        }
      }),
    ),
  ]);
  sources.sort(
    (a, b) => FEEDS.findIndex((f) => f.id === a.id) - FEEDS.findIndex((f) => f.id === b.id),
  );
  const items = news.flat().sort((a, b) => b.at - a.at);
  return { at: Date.now(), items, sources, platforms };
}

export async function getNews(refresh = false): Promise<NewsResult> {
  if (!refresh && cache && Date.now() - cache.at < TTL) return cache.value;
  inflight ??= load()
    .then((value) => {
      cache = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
