import type {
  SlackChannel,
  SlackHistory,
  SlackMentions,
  SlackMessage,
  SlackSearchResult,
  SlackStatus,
} from "@rigcode/contracts";
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Hash,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  SendHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { prefillComposer } from "../lib/shortcuts";

const LAST_KEY = "rig.slack.channel";
const ACTIVE_KEY = "rig.slack.activeOnly";
const COLLAPSED_KEY = "rig.slack.collapsed";
const WEEK = 7 * 86_400_000;

const load = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
};
const save = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

function errText(e: unknown) {
  return (e as Error).message || "Something went wrong";
}

const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function dayLabel(at: number) {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

function shortWhen(at: number) {
  const d = new Date(at);
  return new Date().toDateString() === d.toDateString()
    ? time(at)
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const label = (c: SlackChannel) =>
  c.kind === "channel" || c.kind === "private" ? `#${c.name}` : c.name;

const EMOJI: Record<string, string> = {
  "+1": "👍",
  thumbsup: "👍",
  "-1": "👎",
  heart: "❤️",
  eyes: "👀",
  white_check_mark: "✅",
  heavy_check_mark: "✔️",
  joy: "😂",
  tada: "🎉",
  fire: "🔥",
  pray: "🙏",
  raised_hands: "🙌",
  "100": "💯",
  rocket: "🚀",
  thinking_face: "🤔",
  smile: "😄",
  slightly_smiling_face: "🙂",
  ok_hand: "👌",
  clap: "👏",
  muscle: "💪",
  sob: "😭",
  warning: "⚠️",
  x: "❌",
};

/** Quoted Slack messages for the composer, with who said what and a link back. */
function quote(where: string, msgs: SlackMessage[]) {
  const body = msgs
    .map((m) => `> **${m.author}** (${shortWhen(m.at)}): ${m.text.replace(/\n/g, "\n> ")}`)
    .join("\n>\n");
  return `From Slack ${where}:\n\n${body}\n\n${msgs.length === 1 ? msgs[0]?.link : ""}`.trim();
}

// ---------- Slack-style text ----------

/** Links, `code`, ```blocks```, *bold*, _italic_ and ~strike~, the way Slack shows them. */
function SlackText({ text }: { text: string }) {
  const parts = text.split(/```([\s\S]*?)```/g);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <pre
            // biome-ignore lint/suspicious/noArrayIndexKey: split pieces have no ids
            key={i}
            className="my-1 overflow-x-auto rounded-md border bg-muted/50 px-3 py-2 font-mono text-xs"
          >
            {p.replace(/^\n/, "")}
          </pre>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: split pieces have no ids
          <Fragment key={i}>{inline(p)}</Fragment>
        ),
      )}
    </>
  );
}

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Like Slack: *bold*, _italic_ and ~strike~ only at word edges, so snake_case stays as it is.
  const re =
    /(`[^`\n]+`)|(https?:\/\/[^\s)]+)|((?<![\w*])\*[^*\n]+\*(?![\w*]))|((?<![\w])_[^_\n]+_(?![\w]))|((?<![\w~])~[^~\n]+~(?![\w~]))|(@[A-Za-z][\w.\- ]{0,30}?(?=[\s,.:;!?)]|$))/g;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    const t = m[0];
    k++;
    if (m[1])
      out.push(
        <code
          key={k}
          className="rounded border bg-muted/60 px-1 py-px font-mono text-[12px] text-rose-500"
        >
          {t.slice(1, -1)}
        </code>,
      );
    else if (m[2])
      out.push(
        <a
          key={k}
          href={t}
          target="_blank"
          rel="noreferrer"
          className="text-[#1264A3] hover:underline dark:text-sky-400"
        >
          {t}
        </a>,
      );
    else if (m[3]) out.push(<strong key={k}>{t.slice(1, -1)}</strong>);
    else if (m[4]) out.push(<em key={k}>{t.slice(1, -1)}</em>);
    else if (m[5]) out.push(<s key={k}>{t.slice(1, -1)}</s>);
    else
      out.push(
        <span
          key={k}
          className="rounded bg-[#1264A3]/10 px-0.5 text-[#1264A3] dark:bg-sky-400/15 dark:text-sky-300"
        >
          {t}
        </span>,
      );
    last = i + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Avatar({
  name,
  image,
  size = 36,
}: {
  name: string;
  image?: string | null;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const style = { width: size, height: size };
  if (image && !broken)
    return (
      <img
        src={image}
        alt=""
        style={style}
        className="shrink-0 rounded-md object-cover"
        onError={() => setBroken(true)}
      />
    );
  return (
    <span
      style={{ ...style, background: `hsl(${hue} 45% 45%)` }}
      className="flex shrink-0 items-center justify-center rounded-md text-xs font-semibold text-white"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

// ---------- The window ----------

type View =
  | { kind: "channel"; id: string }
  | { kind: "mentions" }
  | { kind: "search"; query: string };

/**
 * Slack in a thread, laid out like Slack: channels and DMs on the left (active ones first, quiet
 * ones folded away), messages in the middle, threads on the right. Messages go into the composer
 * as context for the agent; Mentions lists where you were tagged and haven't answered.
 */
export function SlackDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mark?: ReactNode;
}) {
  const [status, setStatus] = useState<SlackStatus | null>(null);
  const [channels, setChannels] = useState<SlackChannel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(() => {
    const id = load<string | null>(LAST_KEY, null);
    return id ? { kind: "channel", id } : null;
  });
  const [thread, setThread] = useState<{ channel: string; root: SlackMessage } | null>(null);
  const [mentions, setMentions] = useState<SlackMentions | null>(null);
  const [mentionsError, setMentionsError] = useState<string | null>(null);

  const loadMentions = useCallback(async (refresh = false) => {
    setMentionsError(null);
    try {
      setMentions(await request<SlackMentions>({ type: "slack.mentions", refresh }));
    } catch (e) {
      setMentionsError(errText(e));
    }
  }, []);

  const loadChannels = useCallback(async () => {
    setError(null);
    try {
      const [s, list] = await Promise.all([
        request<SlackStatus>({ type: "slack.status" }),
        request<SlackChannel[]>({ type: "slack.channels" }),
      ]);
      setStatus(s);
      setChannels(list);
      setView((v) => {
        if (v && (v.kind !== "channel" || list.some((x) => x.id === v.id))) return v;
        const first =
          [...list].sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0))[0] ?? null;
        return first ? { kind: "channel", id: first.id } : null;
      });
      if (s.canSearch) void loadMentions();
    } catch (e) {
      setError(errText(e));
    }
  }, [loadMentions]);

  useEffect(() => {
    if (open && !channels) void loadChannels();
  }, [open, channels, loadChannels]);

  const go = (v: View) => {
    setView(v);
    if (v.kind === "channel") save(LAST_KEY, v.id);
  };
  const toComposer = (text: string) => {
    prefillComposer(text);
    onOpenChange(false);
  };
  const byId = useMemo(() => new Map((channels ?? []).map((c) => [c.id, c])), [channels]);
  const waiting = mentions?.messages.filter((m) => !m.answered).length ?? 0;
  const current = view?.kind === "channel" ? (byId.get(view.id) ?? null) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(46rem,calc(100dvh-2rem))] flex-row gap-0 overflow-hidden p-0 sm:max-w-6xl"
      >
        <DialogTitle className="sr-only">Slack</DialogTitle>
        <DialogDescription className="sr-only">
          Your Slack channels, direct messages and mentions
        </DialogDescription>
        {error ? (
          <Centered>
            <p className="max-w-sm text-center text-destructive">{error}</p>
            <button
              type="button"
              className="rounded-md border px-3 py-1.5 text-xs hover:bg-muted"
              onClick={() => void loadChannels()}
            >
              Try again
            </button>
          </Centered>
        ) : !channels || !status ? (
          <Centered>
            <Spinner className="size-4" />
          </Centered>
        ) : (
          <>
            <Sidebar
              status={status}
              channels={channels}
              view={view}
              waiting={waiting}
              onGo={(v) => {
                go(v);
                setThread(null);
              }}
            />
            <div className="flex min-w-0 flex-1 flex-col bg-background">
              {view?.kind === "mentions" ? (
                <MentionsPane
                  data={mentions}
                  error={mentionsError}
                  onRefresh={() => void loadMentions(true)}
                  onThread={(m) =>
                    m.channel &&
                    setThread({ channel: m.channel, root: { ...m, ts: m.threadTs ?? m.ts } })
                  }
                  onOpenChannel={(id) => go({ kind: "channel", id })}
                  onAdd={(m) => toComposer(quote(m.channelName ?? "", [m]))}
                  onDraft={(m) =>
                    toComposer(
                      `${quote(m.channelName ?? "", [m])}\n\nDraft a reply I can post in that Slack thread. Check the code first if it's about this project.`,
                    )
                  }
                  onClose={() => onOpenChange(false)}
                />
              ) : view?.kind === "search" ? (
                <SearchPane
                  query={view.query}
                  onThread={(m) =>
                    m.channel &&
                    setThread({ channel: m.channel, root: { ...m, ts: m.threadTs ?? m.ts } })
                  }
                  onOpenChannel={(id) => go({ kind: "channel", id })}
                  onAdd={(m) => toComposer(quote(m.channelName ?? "", [m]))}
                  onClose={() => onOpenChange(false)}
                />
              ) : current ? (
                <ChannelPane
                  key={current.id}
                  channel={current}
                  canPost={status.canPost}
                  onThread={(root) => setThread({ channel: current.id, root })}
                  onAdd={(msgs) => toComposer(quote(label(current), msgs))}
                  onClose={() => onOpenChange(false)}
                />
              ) : (
                <Centered>Pick a channel.</Centered>
              )}
            </div>
            {thread && (
              <ThreadPane
                key={`${thread.channel}:${thread.root.ts}`}
                channel={byId.get(thread.channel) ?? null}
                channelId={thread.channel}
                root={thread.root}
                canPost={status.canPost}
                onAdd={(msgs) =>
                  toComposer(
                    quote(
                      `(thread in ${byId.get(thread.channel) ? label(byId.get(thread.channel) as SlackChannel) : "Slack"})`,
                      msgs,
                    ),
                  )
                }
                onClose={() => setThread(null)}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------- Sidebar ----------

function Sidebar({
  status,
  channels,
  view,
  waiting,
  onGo,
}: {
  status: SlackStatus;
  channels: SlackChannel[];
  view: View | null;
  waiting: number;
  onGo: (v: View) => void;
}) {
  const [filter, setFilter] = useState("");
  const [activeOnly, setActiveOnly] = useState(() => load(ACTIVE_KEY, true));
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() =>
    load(COLLAPSED_KEY, { quietChannels: true, quietDms: true }),
  );
  const toggle = (k: string) =>
    setCollapsed((c) => {
      const next = { ...c, [k]: !c[k] };
      save(COLLAPSED_KEY, next);
      return next;
    });

  const q = filter.trim().toLowerCase();
  const match = (c: SlackChannel) => !q || c.name.toLowerCase().includes(q);
  const isActive = (c: SlackChannel) =>
    Boolean(c.lastActivity && Date.now() - c.lastActivity < WEEK);
  const split = (list: SlackChannel[]) => {
    const shown = list.filter(match);
    if (!activeOnly || q) return { active: shown, quiet: [] as SlackChannel[] };
    return {
      active: shown.filter(isActive).sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0)),
      quiet: shown.filter((c) => !isActive(c)),
    };
  };
  const chans = split(channels.filter((c) => c.kind === "channel" || c.kind === "private"));
  const dms = split(channels.filter((c) => c.kind === "dm" || c.kind === "group"));
  const selected = (id: string) => view?.kind === "channel" && view.id === id;

  const row = (c: SlackChannel) => (
    <button
      key={c.id}
      type="button"
      onClick={() => onGo({ kind: "channel", id: c.id })}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-[3px] text-left text-[14px] leading-6 transition-colors",
        selected(c.id)
          ? "bg-[#1164A3] text-white"
          : isActive(c)
            ? "font-semibold text-white hover:bg-white/10"
            : "text-white/65 hover:bg-white/10",
      )}
    >
      {c.kind === "dm" ? (
        <Avatar name={c.name} image={c.image} size={20} />
      ) : c.kind === "group" ? (
        <span className="flex size-5 shrink-0 items-center justify-center rounded bg-white/15 text-[10px]">
          {c.name.split(",").length}
        </span>
      ) : c.kind === "private" ? (
        <Lock className="size-3.5 shrink-0 opacity-70" />
      ) : (
        <Hash className="size-3.5 shrink-0 opacity-70" />
      )}
      <span className="truncate">{c.name}</span>
    </button>
  );

  const section = (
    key: string,
    title: string,
    parts: { active: SlackChannel[]; quiet: SlackChannel[] },
  ) => (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => toggle(key)}
        className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-[14px] text-white/70 hover:text-white"
      >
        {collapsed[key] ? (
          <ChevronRight className="size-3.5" />
        ) : (
          <ChevronDown className="size-3.5" />
        )}
        {title}
      </button>
      {!collapsed[key] && (
        <div className="mt-0.5">
          {parts.active.map(row)}
          {parts.active.length === 0 && parts.quiet.length === 0 && (
            <p className="px-2 py-1 text-xs text-white/45">Nothing here.</p>
          )}
          {parts.quiet.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => toggle(`quiet${key}`)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-[3px] text-left text-[13px] text-white/50 hover:bg-white/10 hover:text-white/80"
              >
                {collapsed[`quiet${key}`] ? (
                  <ChevronRight className="size-3.5" />
                ) : (
                  <ChevronDown className="size-3.5" />
                )}
                {parts.quiet.length} quiet this week
              </button>
              {!collapsed[`quiet${key}`] && parts.quiet.map(row)}
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <aside className="flex w-64 shrink-0 flex-col bg-[#3F0E40] text-white dark:bg-[#19171D]">
      <div className="border-b border-white/10 px-4 pt-3.5 pb-3">
        <div className="truncate text-[17px] font-bold">{status.team}</div>
        <div className="flex items-center gap-1.5 text-xs text-white/60">
          <span className="size-2 rounded-full bg-emerald-400" />
          {status.user}
        </div>
      </div>
      <form
        className="px-3 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (status.canSearch && filter.trim()) onGo({ kind: "search", query: filter.trim() });
        }}
      >
        <div className="flex items-center gap-2 rounded-md bg-white/10 px-2.5 py-1.5 focus-within:bg-white/15">
          <Search className="size-3.5 shrink-0 text-white/60" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={status.canSearch ? "Find, or Enter to search" : "Find a conversation"}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/45"
          />
          {filter && (
            <button type="button" aria-label="Clear" onClick={() => setFilter("")}>
              <X className="size-3.5 text-white/60" />
            </button>
          )}
        </div>
      </form>
      <nav className="rig-scroll min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-3">
        {status.canSearch && (
          <button
            type="button"
            onClick={() => onGo({ kind: "mentions" })}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[14px]",
              view?.kind === "mentions"
                ? "bg-[#1164A3] text-white"
                : "text-white/85 hover:bg-white/10",
            )}
          >
            <AtSign className="size-4 shrink-0" />
            <span className="flex-1">Mentions to answer</span>
            {waiting > 0 && (
              <span className="rounded-full bg-[#E01E5A] px-1.5 text-[11px] font-bold leading-5">
                {waiting}
              </span>
            )}
          </button>
        )}
        <label className="mt-1 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] text-white/70 hover:bg-white/10">
          <Switch
            checked={activeOnly}
            onCheckedChange={(v) => {
              setActiveOnly(v);
              save(ACTIVE_KEY, v);
            }}
            className="data-[state=checked]:bg-emerald-500"
          />
          Active this week first
        </label>
        {section("Channels", "Channels", chans)}
        {section("Dms", "Direct messages", dms)}
      </nav>
    </aside>
  );
}

// ---------- Messages ----------

/** Messages with day dividers, and runs from one person within 5 minutes shown compact. */
function MessageList({
  msgs,
  onThread,
  onAdd,
}: {
  msgs: SlackMessage[];
  onThread?: (m: SlackMessage) => void;
  onAdd: (m: SlackMessage) => void;
}) {
  return (
    <div className="pb-2">
      {msgs.map((m, i) => {
        const prev = msgs[i - 1];
        const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString();
        const compact = !newDay && prev && prev.author === m.author && m.at - prev.at < 5 * 60_000;
        return (
          <Fragment key={m.ts}>
            {newDay && (
              <div className="relative my-3 flex justify-center">
                <div className="absolute inset-x-0 top-1/2 border-t" />
                <span className="relative rounded-full border bg-background px-3 py-0.5 text-[12px] font-semibold">
                  {dayLabel(m.at)}
                </span>
              </div>
            )}
            <MessageRow
              m={m}
              compact={Boolean(compact)}
              onThread={onThread}
              onAdd={() => onAdd(m)}
            />
          </Fragment>
        );
      })}
    </div>
  );
}

function MessageRow({
  m,
  compact,
  onThread,
  onAdd,
  where,
  badge,
}: {
  m: SlackMessage;
  compact?: boolean;
  onThread?: (m: SlackMessage) => void;
  onAdd: () => void;
  where?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "group/msg relative flex gap-2 px-5 hover:bg-muted/50",
        compact ? "py-0.5" : "pt-2 pb-1",
      )}
    >
      <div className="w-9 shrink-0">
        {compact ? (
          <span className="invisible block pt-0.5 text-right text-[10px] text-muted-foreground group-hover/msg:visible">
            {time(m.at)}
          </span>
        ) : (
          <Avatar name={m.author} image={m.authorImage} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[15px] font-bold">{m.author}</span>
            <a
              href={m.link}
              target="_blank"
              rel="noreferrer"
              className="text-[12px] text-muted-foreground hover:underline"
            >
              {shortWhen(m.at)}
            </a>
            {where}
            {badge}
          </div>
        )}
        <div className="text-[15px] leading-[1.46] break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
          <SlackText text={m.text} />
        </div>
        {m.reactions && m.reactions.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {m.reactions.map((r) => (
              <span
                key={r.name}
                className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-px text-[12px]"
              >
                {EMOJI[r.name] ?? `:${r.name}:`}{" "}
                <span className="text-muted-foreground">{r.count}</span>
              </span>
            ))}
          </div>
        )}
        {onThread && m.replies > 0 && (
          <button
            type="button"
            onClick={() => onThread(m)}
            className="mt-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[13px] font-bold text-[#1264A3] hover:bg-background hover:shadow-sm dark:text-sky-400"
          >
            <MessageSquare className="size-3.5" />
            {m.replies} {m.replies === 1 ? "reply" : "replies"}
          </button>
        )}
      </div>
      <div className="absolute -top-3 right-4 hidden items-center rounded-md border bg-background shadow-sm group-hover/msg:flex">
        <ToolButton label="Add to my message" onClick={onAdd}>
          <Plus className="size-4" />
        </ToolButton>
        {onThread && (
          <ToolButton label="Reply in thread" onClick={() => onThread(m)}>
            <MessageSquare className="size-4" />
          </ToolButton>
        )}
        <ToolButton label="Open in Slack" href={m.link}>
          <ExternalLink className="size-4" />
        </ToolButton>
      </div>
    </div>
  );
}

function ToolButton({
  label,
  onClick,
  href,
  children,
}: {
  label: string;
  onClick?: () => void;
  href?: string;
  children: ReactNode;
}) {
  const cls =
    "flex size-8 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <a href={href} target="_blank" rel="noreferrer" aria-label={label} className={cls}>
            {children}
          </a>
        ) : (
          <button type="button" aria-label={label} onClick={onClick} className={cls}>
            {children}
          </button>
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function Composer({
  placeholder,
  onSend,
}: {
  placeholder: string;
  onSend: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await onSend(text.trim());
      setText("");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="px-5 pt-1 pb-4">
      <div className="rounded-lg border border-foreground/20 bg-background focus-within:border-foreground/40 focus-within:shadow-sm">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          rows={1}
          placeholder={placeholder}
          className="block max-h-40 min-h-11 w-full resize-none bg-transparent px-3 pt-3 text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between px-2 pb-1.5">
          <span className="px-1 text-[11px] text-muted-foreground">
            Enter to send, Shift Enter for a new line
          </span>
          <button
            type="button"
            aria-label="Send"
            disabled={sending || !text.trim()}
            onClick={() => void send()}
            className={cn(
              "flex size-7 items-center justify-center rounded",
              text.trim() ? "bg-[#007A5A] text-white hover:bg-[#148567]" : "text-muted-foreground",
            )}
          >
            {sending ? <Spinner className="size-3.5" /> : <SendHorizontal className="size-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}

function PaneHeader({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex h-[52px] shrink-0 items-center gap-2 border-b px-5">
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </div>
  );
}

function HeaderButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground"
      title={label}
    >
      {children}
    </button>
  );
}

function ChannelPane({
  channel,
  canPost,
  onThread,
  onAdd,
  onClose,
}: {
  channel: SlackChannel;
  canPost: boolean;
  onThread: (m: SlackMessage) => void;
  onAdd: (msgs: SlackMessage[]) => void;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<SlackHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      setHistory(await request<SlackHistory>({ type: "slack.history", channel: channel.id }));
    } catch (e) {
      setError(errText(e));
    }
  }, [channel.id]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    if (history && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [history]);

  const msgs = history?.messages ?? [];
  return (
    <>
      <PaneHeader
        actions={
          <>
            <HeaderButton
              label="Put the latest messages in your message"
              onClick={() => onAdd(msgs.slice(-30))}
            >
              <Sparkles className="size-3.5" /> Ask the agent
            </HeaderButton>
            <HeaderButton label="Refresh" onClick={() => void reload()}>
              <RefreshCw className="size-3.5" />
            </HeaderButton>
            <HeaderButton label="Close" onClick={onClose}>
              <X className="size-4" />
            </HeaderButton>
          </>
        }
      >
        <div className="flex items-center gap-1.5 text-[17px] font-bold">
          {channel.kind === "dm" ? (
            <Avatar name={channel.name} image={channel.image} size={22} />
          ) : channel.kind === "private" ? (
            <Lock className="size-4" />
          ) : channel.kind === "channel" ? (
            <Hash className="size-4" />
          ) : null}
          <span className="truncate">{channel.name}</span>
        </div>
        {channel.topic && (
          <div className="truncate text-[12px] text-muted-foreground">{channel.topic}</div>
        )}
      </PaneHeader>
      <div ref={scroller} className="rig-scroll min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <Centered>
            <p className="max-w-sm text-center text-destructive">{error}</p>
          </Centered>
        ) : !history ? (
          <Centered>
            <Spinner className="size-4" />
          </Centered>
        ) : !msgs.length ? (
          <Centered>No messages yet.</Centered>
        ) : (
          <MessageList msgs={msgs} onThread={onThread} onAdd={(m) => onAdd([m])} />
        )}
      </div>
      {canPost && (
        <Composer
          placeholder={`Message ${label(channel)}`}
          onSend={async (text) => {
            await request({ type: "slack.post", channel: channel.id, text });
            await reload();
          }}
        />
      )}
    </>
  );
}

function ThreadPane({
  channel,
  channelId,
  root,
  canPost,
  onAdd,
  onClose,
}: {
  channel: SlackChannel | null;
  channelId: string;
  root: SlackMessage;
  canPost: boolean;
  onAdd: (msgs: SlackMessage[]) => void;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<SlackHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setError(null);
    try {
      setHistory(
        await request<SlackHistory>({
          type: "slack.history",
          channel: channelId,
          threadTs: root.ts,
        }),
      );
    } catch (e) {
      setError(errText(e));
    }
  }, [channelId, root.ts]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const msgs = history?.messages ?? [];
  const [first, ...replies] = msgs;
  return (
    <div className="flex w-[380px] shrink-0 flex-col border-l bg-background">
      <PaneHeader
        actions={
          <>
            <HeaderButton label="Put this thread in your message" onClick={() => onAdd(msgs)}>
              <Sparkles className="size-3.5" />
            </HeaderButton>
            <HeaderButton label="Close the thread" onClick={onClose}>
              <X className="size-4" />
            </HeaderButton>
          </>
        }
      >
        <div className="text-[17px] font-bold">Thread</div>
        <div className="truncate text-[12px] text-muted-foreground">
          {channel ? label(channel) : "Slack"}
        </div>
      </PaneHeader>
      <div className="rig-scroll min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <Centered>
            <p className="max-w-sm text-center text-destructive">{error}</p>
          </Centered>
        ) : !history ? (
          <Centered>
            <Spinner className="size-4" />
          </Centered>
        ) : (
          <>
            {first && <MessageRow m={first} onAdd={() => onAdd([first])} />}
            {replies.length > 0 && (
              <div className="my-2 flex items-center gap-2 px-5 text-[12px] text-muted-foreground">
                {replies.length} {replies.length === 1 ? "reply" : "replies"}
                <span className="flex-1 border-t" />
              </div>
            )}
            {replies.map((m, i) => (
              <MessageRow
                key={m.ts}
                m={m}
                compact={
                  replies[i - 1]?.author === m.author &&
                  m.at - (replies[i - 1]?.at ?? 0) < 5 * 60_000
                }
                onAdd={() => onAdd([m])}
              />
            ))}
          </>
        )}
      </div>
      {canPost && (
        <Composer
          placeholder="Reply…"
          onSend={async (text) => {
            await request({ type: "slack.post", channel: channelId, text, threadTs: root.ts });
            await reload();
          }}
        />
      )}
    </div>
  );
}

function MentionsPane({
  data,
  error,
  onRefresh,
  onThread,
  onOpenChannel,
  onAdd,
  onDraft,
  onClose,
}: {
  data: SlackMentions | null;
  error: string | null;
  onRefresh: () => void;
  onThread: (m: SlackMessage) => void;
  onOpenChannel: (id: string) => void;
  onAdd: (m: SlackMessage) => void;
  onDraft: (m: SlackMessage) => void;
  onClose: () => void;
}) {
  const [onlyWaiting, setOnlyWaiting] = useState(true);
  const list = (data?.messages ?? []).filter((m) => !onlyWaiting || !m.answered);
  return (
    <>
      <PaneHeader
        actions={
          <>
            <label className="mr-2 flex cursor-pointer items-center gap-2 text-[13px] text-muted-foreground">
              <Switch checked={onlyWaiting} onCheckedChange={setOnlyWaiting} />
              Not answered yet
            </label>
            <HeaderButton label="Refresh" onClick={onRefresh}>
              <RefreshCw className="size-3.5" />
            </HeaderButton>
            <HeaderButton label="Close" onClick={onClose}>
              <X className="size-4" />
            </HeaderButton>
          </>
        }
      >
        <div className="text-[17px] font-bold">Mentions</div>
        <div className="truncate text-[12px] text-muted-foreground">
          Where you were tagged in the last two weeks. A reply or a reaction from you counts as
          answered.
        </div>
      </PaneHeader>
      <div className="rig-scroll min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <Centered>
            <p className="max-w-sm text-center text-destructive">{error}</p>
          </Centered>
        ) : !data ? (
          <Centered>
            <Spinner className="size-4" />
            <p className="text-xs">Checking which ones you answered…</p>
          </Centered>
        ) : !list.length ? (
          <Centered>{onlyWaiting ? "You've answered every mention. 🎉" : "No mentions."}</Centered>
        ) : (
          <div className="py-2">
            {list.map((m) => (
              <div key={`${m.channel}:${m.ts}`} className="border-b last:border-b-0">
                <MessageRow
                  m={m}
                  onAdd={() => onAdd(m)}
                  onThread={() => onThread(m)}
                  where={
                    <button
                      type="button"
                      onClick={() => m.channel && onOpenChannel(m.channel)}
                      className="text-[12px] text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {m.channelName}
                    </button>
                  }
                  badge={
                    m.answered ? (
                      <span className="rounded bg-emerald-500/15 px-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        Answered
                      </span>
                    ) : (
                      <span className="rounded bg-[#E01E5A]/12 px-1.5 text-[11px] font-medium text-[#E01E5A]">
                        Waiting on you
                      </span>
                    )
                  }
                />
                <div className="flex gap-1 px-5 pb-2 pl-[64px]">
                  <SmallAction onClick={() => onThread(m)}>
                    <MessageSquare className="size-3.5" /> Reply in thread
                  </SmallAction>
                  <SmallAction onClick={() => onDraft(m)}>
                    <Sparkles className="size-3.5" /> Draft a reply with the agent
                  </SmallAction>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function SmallAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}

function SearchPane({
  query,
  onThread,
  onOpenChannel,
  onAdd,
  onClose,
}: {
  query: string;
  onThread: (m: SlackMessage) => void;
  onOpenChannel: (id: string) => void;
  onAdd: (m: SlackMessage) => void;
  onClose: () => void;
}) {
  const [result, setResult] = useState<SlackSearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setResult(null);
    setError(null);
    request<SlackSearchResult>({ type: "slack.search", query })
      .then(setResult)
      .catch((e) => setError(errText(e)));
  }, [query]);
  return (
    <>
      <PaneHeader
        actions={
          <HeaderButton label="Close" onClick={onClose}>
            <X className="size-4" />
          </HeaderButton>
        }
      >
        <div className="truncate text-[17px] font-bold">“{query}”</div>
        <div className="text-[12px] text-muted-foreground">
          {result ? `${result.total} results, newest first` : "Searching…"}
        </div>
      </PaneHeader>
      <div className="rig-scroll min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <Centered>
            <p className="max-w-sm text-center text-destructive">{error}</p>
          </Centered>
        ) : !result ? (
          <Centered>
            <Spinner className="size-4" />
          </Centered>
        ) : !result.messages.length ? (
          <Centered>Nothing found.</Centered>
        ) : (
          <div className="py-2">
            {result.messages.map((m) => (
              <div key={`${m.channel}:${m.ts}`} className="border-b last:border-b-0">
                <MessageRow
                  m={m}
                  onAdd={() => onAdd(m)}
                  onThread={() => onThread(m)}
                  where={
                    <button
                      type="button"
                      onClick={() => m.channel && onOpenChannel(m.channel)}
                      className="text-[12px] text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {m.channelName}
                    </button>
                  }
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-40 flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-sm text-muted-foreground">
      {children}
    </div>
  );
}
