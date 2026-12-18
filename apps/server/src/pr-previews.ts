import type { PrPreviewLink } from "@rigcode/contracts";

/** Hosts that only ever serve preview or app deployments. */
const PREVIEW_HOST =
  /\.(pages\.dev|workers\.dev|vercel\.app|netlify\.app|onrender\.com|fly\.dev|up\.railway\.app|amplifyapp\.com|surge\.sh|azurestaticapps\.net|web\.app|firebaseapp\.com|deno\.dev|herokuapp\.com)$/i;

/** Dashboards, code hosts and trackers: links bots post next to a preview, never the preview. */
const NOT_PREVIEW_HOST =
  /(^|\.)(github\.com|githubusercontent\.com|githubassets\.com|linear\.app|dash\.cloudflare\.com|vercel\.com|app\.netlify\.com|sentry\.io|slack\.com|atlassian\.net|codecov\.io|shields\.io)$/i;

/** Link texts of the build and log links that sit beside a preview link. */
const NOT_PREVIEW_TEXT = /\b(logs?|dashboard|build|inspect|settings|details|commit)\b/i;

const IMAGE = /\.(png|jpe?g|gif|svg|webp|ico)(\?|$)/i;

type Found = { url: string; text: string; before: string; at: number };

function strip(s: string): string {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function clean(url: string): string {
  return url.replace(/[.,;:!?]+$/, "").replace(/&amp;/g, "&");
}

/** Every link in a markdown or HTML body, with its text and what's written just before it. */
function links(body: string): Found[] {
  const out: Found[] = [];
  const add = (url: string, text: string, at: number) =>
    out.push({
      url: clean(url),
      text: strip(text),
      before: strip(body.slice(Math.max(0, at - 80), at)),
      at,
    });
  for (const m of body.matchAll(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi))
    add(m[1] ?? "", m[2] ?? "", m.index ?? 0);
  for (const m of body.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g))
    add(m[2] ?? "", m[1] ?? "", m.index ?? 0);
  // Bare URLs, except those already read as a link (their text says what they are).
  const linked = new Set(out.map((f) => f.url));
  for (const m of body.matchAll(/https?:\/\/[^\s<>"'`)\]|]+/g))
    if (!linked.has(clean(m[0]))) add(m[0], "", m.index ?? 0);
  return out;
}

/**
 * Preview deployment links in a PR body or bot comment: Cloudflare's "Preview URL" and "Branch
 * Preview URL", Vercel's "Visit Preview", Coolify's "Open Preview", and links on hosts that only
 * serve previews. Build logs and dashboards next to them are left out.
 */
export function previewLinks(body: string): PrPreviewLink[] {
  const seen = new Map<string, PrPreviewLink>();
  for (const f of links(body)) {
    let host: string;
    try {
      const u = new URL(f.url);
      if (u.protocol !== "https:" && u.protocol !== "http:") continue;
      host = u.hostname;
    } catch {
      continue;
    }
    if (NOT_PREVIEW_HOST.test(host) || IMAGE.test(f.url)) continue;
    if (f.text && NOT_PREVIEW_TEXT.test(f.text) && !/preview/i.test(f.text)) continue;
    // Only the label right before the link counts ("Branch Preview URL:" in Cloudflare's table).
    const near = f.before.slice(-40);
    const preview = PREVIEW_HOST.test(host) || /preview/i.test(`${near} ${f.text} ${host}`);
    if (!preview) continue;
    const label = /branch/i.test(near) ? "Branch preview" : "Preview";
    const old = seen.get(f.url);
    if (!old || (old.label === "Preview" && label !== "Preview"))
      seen.set(f.url, { url: f.url, label });
  }
  return [...seen.values()];
}

export type LinkedPr = { owner: string; repo: string; number: number; backend: boolean };

const BACKEND_REPO = /(^|[-_.])(be|api|backend|server)([-_.]|$)/i;

/** Pull requests in other repos that a PR body links to ("Goes with backend PR …"). */
export function linkedPrs(body: string, self: { owner: string; repo: string }): LinkedPr[] {
  const out: LinkedPr[] = [];
  const add = (owner: string, repo: string, n: string, at: number) => {
    if (
      owner.toLowerCase() === self.owner.toLowerCase() &&
      repo.toLowerCase() === self.repo.toLowerCase()
    )
      return;
    const number = Number(n);
    if (!number || out.some((l) => l.owner === owner && l.repo === repo && l.number === number))
      return;
    const near = body.slice(Math.max(0, at - 60), at);
    out.push({
      owner,
      repo,
      number,
      backend: BACKEND_REPO.test(repo) || /back[\s-]?end|\bapi\b|\bBE\b/i.test(near),
    });
  };
  for (const m of body.matchAll(/https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/g))
    add(m[1] ?? "", m[2] ?? "", m[3] ?? "", m.index ?? 0);
  for (const m of body.matchAll(/(?:^|[\s(])([\w.-]+)\/([\w.-]+)#(\d+)\b/g))
    add(m[1] ?? "", m[2] ?? "", m[3] ?? "", m.index ?? 0);
  return out.slice(0, 3);
}

/** The repo itself looks like a backend: no frontend?be= link for it. */
export function isBackendRepo(repo: string): boolean {
  return BACKEND_REPO.test(repo);
}
