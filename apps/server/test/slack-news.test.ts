import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getNews, parseFeed, setNewsFetch } from "../src/news.js";
import {
  setSlackFetch,
  slackChannels,
  slackConnect,
  slackDisconnect,
  slackFile,
  slackHistory,
  slackPost,
  slackSearch,
  slackStatus,
  slackText,
} from "../src/slack.js";

const reply = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers });

describe("slack", () => {
  const calls: { method: string; params: URLSearchParams; auth: string | null }[] = [];
  const old = process.env.RIG_DATA_DIR;
  beforeAll(() => {
    process.env.RIG_DATA_DIR = mkdtempSync(join(tmpdir(), "rig-slack-"));
    setSlackFetch(async (url, init) => {
      // Slack answers file links with its sign-in page when the token lacks files:read.
      if (String(url).startsWith("https://files.slack.com/"))
        return new Response("<html>sign in</html>", { headers: { "content-type": "text/html" } });
      const method = String(url).split("/").pop() ?? "";
      const params = new URLSearchParams(String(init?.body ?? ""));
      calls.push({ method, params, auth: new Headers(init?.headers).get("authorization") });
      switch (method) {
        case "auth.test":
          return init?.headers &&
            new Headers(init.headers).get("authorization") === "Bearer xoxp-bad-token"
            ? reply({ ok: false, error: "invalid_auth" })
            : reply(
                {
                  ok: true,
                  team_id: "T1",
                  team: "Acme",
                  user_id: "U1",
                  user: "jeet",
                  url: "https://acme.slack.com/",
                },
                {
                  "x-oauth-scopes":
                    "channels:read,channels:history,search:read,chat:write,users:read",
                },
              );
        case "users.list":
          return reply({
            ok: true,
            members: [
              { id: "U1", name: "jeet", profile: { display_name: "Jeet" } },
              { id: "U2", name: "sam", profile: { real_name: "Sam Lee" } },
            ],
          });
        case "users.conversations":
          return reply({
            ok: true,
            channels: [
              { id: "D1", is_im: true, user: "U2" },
              { id: "C2", name: "random" },
              { id: "G1", name: "secret", is_private: true },
              { id: "C1", name: "general" },
            ],
          });
        case "conversations.history":
          return reply({
            ok: true,
            has_more: false,
            messages: [
              {
                ts: "1700000002.000200",
                user: "U2",
                text: "<@U1> ship it? <https://x.dev|docs>",
                reply_count: 2,
                thread_ts: "1700000002.000200",
              },
              {
                ts: "1700000001.000100",
                user: "U1",
                text: "hello &amp; welcome",
                files: [
                  {
                    id: "F1",
                    name: "plan.pdf",
                    mimetype: "application/pdf",
                    filetype: "pdf",
                    size: 2048,
                    url_private: "https://files.slack.com/files-pri/T1-F1/plan.pdf",
                    thumb_pdf: "https://files.slack.com/files-tmb/T1-F1/plan_thumb_pdf.png",
                    permalink: "https://acme.slack.com/files/U1/F1/plan.pdf",
                  },
                  { id: "F2", mode: "tombstone" },
                ],
              },
              { ts: "1700000000.000000", subtype: "channel_join", user: "U2", text: "joined" },
            ],
          });
        case "search.messages":
          return reply({
            ok: true,
            messages: {
              total: 1,
              matches: [
                {
                  ts: "1700000003.000300",
                  user: "U2",
                  text: "deploy failed",
                  channel: { id: "C1", name: "general" },
                  permalink: "https://acme.slack.com/archives/C1/p1700000003000300",
                },
              ],
            },
          });
        case "chat.postMessage":
          return reply({ ok: true, ts: "1700000009.000900", channel: params.get("channel") });
        default:
          return reply({ ok: false, error: "unknown_method" });
      }
    });
  });
  afterAll(() => {
    process.env.RIG_DATA_DIR = old;
  });

  it("refuses a bad token and keeps nothing", async () => {
    await expect(slackConnect("xoxp-bad-token")).rejects.toThrow(/didn't accept that token/);
    expect(slackStatus().configured).toBe(false);
    await expect(slackConnect("hello")).rejects.toThrow(/doesn't look like a Slack token/);
  });

  it("connects, lists channels, reads, searches and posts as the user", async () => {
    const s = await slackConnect("xoxp-good-token-1234");
    expect(s).toMatchObject({
      configured: true,
      team: "Acme",
      user: "jeet",
      canSearch: true,
      canPost: true,
    });
    expect(s.tokenPreview).not.toContain("good-token");

    const channels = await slackChannels();
    expect(channels.map((c) => [c.name, c.kind])).toEqual([
      ["general", "channel"],
      ["random", "channel"],
      ["secret", "private"],
      ["Sam Lee", "dm"],
    ]);

    const h = await slackHistory("C1");
    expect(h.messages.map((m) => m.text)).toEqual([
      "hello & welcome",
      "@Jeet ship it? <https://x.dev|docs>",
    ]);
    expect(h.messages[1]).toMatchObject({ author: "Sam Lee", replies: 2 });
    expect(h.messages[0]?.files).toEqual([
      {
        id: "F1",
        name: "plan.pdf",
        mimetype: "application/pdf",
        filetype: "pdf",
        size: 2048,
        url: "https://files.slack.com/files-pri/T1-F1/plan.pdf",
        thumb: "https://files.slack.com/files-tmb/T1-F1/plan_thumb_pdf.png",
        permalink: "https://acme.slack.com/files/U1/F1/plan.pdf",
      },
    ]);
    // The token only goes to Slack's own hosts, and files:read is missing from this one.
    await expect(slackFile("https://evil.example/x.png")).rejects.toThrow(/isn't a Slack file/);
    await expect(slackFile("http://files.slack.com/x.png")).rejects.toThrow(/isn't a Slack file/);
    await expect(slackFile("https://files.slack.com/files-pri/T1-F1/plan.pdf")).rejects.toThrow(
      /files:read/,
    );
    expect(h.messages[1]?.link).toBe("https://acme.slack.com/archives/C1/p1700000002000200");

    const found = await slackSearch("deploy");
    expect(found.messages[0]).toMatchObject({ channelName: "#general", text: "deploy failed" });

    const posted = await slackPost("C1", "on it", "1700000002.000200");
    expect(posted.link).toBe("https://acme.slack.com/archives/C1/p1700000009000900");
    const post = calls.find((c) => c.method === "chat.postMessage");
    expect(post?.params.get("thread_ts")).toBe("1700000002.000200");
    expect(post?.auth).toBe("Bearer xoxp-good-token-1234");

    expect(slackDisconnect().configured).toBe(false);
    await expect(slackChannels()).rejects.toThrow(/Connect Slack first/);
  });

  it("turns Slack markup into plain text", () => {
    const names = new Map([["U9", "Ana"]]);
    expect(slackText("<!here> <#C1|dev> <@U9> <https://a.b>", names)).toBe(
      "@here #dev @Ana https://a.b",
    );
  });
});

describe("news", () => {
  it("reads RSS and Atom headlines", () => {
    const rss = `<rss><channel><item><title><![CDATA[Big &amp; new]]></title><link>https://ex.com/a</link><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
    const atom = `<feed><entry><title type="html">Atom one</title><link rel="alternate" type="text/html" href="https://ex.com/b"/><published>2026-12-16T11:00:00Z</published></entry></feed>`;
    expect(parseFeed(rss, "x")[0]).toMatchObject({
      title: "Big & new",
      url: "https://ex.com/a",
      at: Date.parse("2026-12-16T10:00:00Z"),
    });
    expect(parseFeed(atom, "y")[0]).toMatchObject({ title: "Atom one", url: "https://ex.com/b" });
  });

  it("keeps going when a feed or a status page is down", async () => {
    setNewsFetch(async (url) => {
      const u = String(url);
      if (u.includes("hn.algolia.com"))
        return reply({
          hits: [
            {
              objectID: "1",
              title: "Show HN",
              url: null,
              points: null,
              num_comments: null,
              created_at_i: 1_700_000_000,
            },
          ],
        });
      if (u.includes("githubstatus.com/api/v2/summary"))
        return reply({
          status: { indicator: "major", description: "Partial outage" },
          incidents: [
            {
              id: "i1",
              name: "Actions delayed",
              status: "investigating",
              impact: "major",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              shortlink: "https://stspg.io/x",
            },
          ],
        });
      if (u.includes("status.openai.com/api/v2/summary"))
        return reply({ status: { indicator: "none", description: "All Systems Operational" } });
      return new Response("nope", { status: 503 });
    });
    const r = await getNews(true);
    expect(r.items[0]).toMatchObject({
      title: "Show HN",
      points: null,
      url: "https://news.ycombinator.com/item?id=1",
    });
    expect(r.sources.find((s) => s.id === "lobsters")?.ok).toBe(false);
    const gh = r.platforms.find((p) => p.id === "github");
    expect(gh).toMatchObject({ impact: "major", error: null });
    expect(gh?.active[0]).toMatchObject({ title: "Actions delayed", url: "https://stspg.io/x" });
    expect(r.platforms.find((p) => p.id === "openai")).toMatchObject({
      impact: "none",
      active: [],
      error: null,
    });
    expect(r.platforms.find((p) => p.id === "aws")?.error).toBeTruthy();
  });

  it("reads incident feeds that list updates oldest or newest first", async () => {
    const now = new Date().toUTCString();
    const item = (title: string, body: string) =>
      `<item><title>${title}</title><link>https://s.example/${encodeURIComponent(title)}</link><pubDate>${now}</pubDate><description><![CDATA[${body}]]></description></item>`;
    setNewsFetch(async (url) => {
      const u = String(url);
      if (u.includes("status.gitlab.com"))
        return new Response(
          `<rss><channel>${item("Slow downloads", "<small>17:54 UTC</small><br /><b>Investigating</b> - Looking.<br /><small>18:08 UTC</small><br /><b>Monitoring</b> - Better.")}${item("Repo access", "<small>14:40 UTC</small><b>Investigating</b> - Hm.<small>16:00 UTC</small><b>Resolved</b> - Fixed.")}</channel></rss>`,
        );
      if (u.includes("datadoghq.com"))
        return new Response(
          `<rss><channel>${item("Delayed monitors", "&lt;p&gt;&lt;small&gt;15:47 UTC&lt;/small&gt;&lt;strong&gt;Resolved&lt;/strong&gt; - Done.&lt;/p&gt;&lt;p&gt;&lt;strong&gt;Monitoring&lt;/strong&gt; - Watching.&lt;/p&gt;")}</channel></rss>`,
        );
      return new Response("nope", { status: 503 });
    });
    const r = await getNews({ refresh: true, platforms: ["gitlab", "datadog"] });
    const gitlab = r.platforms.find((p) => p.id === "gitlab");
    expect(gitlab?.active.map((i) => [i.title, i.status])).toEqual([
      ["Slow downloads", "monitoring"],
    ]);
    expect(gitlab?.recent.map((i) => i.title)).toEqual(["Repo access"]);
    const datadog = r.platforms.find((p) => p.id === "datadog");
    expect(datadog?.active).toEqual([]);
    expect(datadog?.recent.map((i) => i.title)).toEqual(["Delayed monitors"]);
    expect(r.catalog?.length).toBeGreaterThan(100);
    expect(r.platforms.map((p) => p.id).sort()).toEqual(["datadog", "gitlab"]);
  });
});
