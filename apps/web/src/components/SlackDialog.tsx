import type {
  SlackChannel,
  SlackHistory,
  SlackMessage,
  SlackSearchResult,
  SlackStatus,
} from "@rigcode/contracts";
import {
  ArrowLeftIcon,
  ExternalLinkIcon,
  HashIcon,
  LockIcon,
  MessageSquareIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  SparklesIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { prefillComposer } from "../lib/shortcuts";

const LAST_KEY = "rig.slack.channel";

function errText(e: unknown) {
  return (e as Error).message || "Something went wrong";
}

function when(at: number) {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

function label(c: SlackChannel) {
  return c.kind === "channel" || c.kind === "private" ? `#${c.name}` : c.name;
}

function KindIcon({ kind }: { kind: SlackChannel["kind"] }) {
  const cls = "size-3.5 shrink-0 opacity-60";
  if (kind === "private") return <LockIcon className={cls} />;
  if (kind === "dm") return <UserIcon className={cls} />;
  if (kind === "group") return <UsersIcon className={cls} />;
  return <HashIcon className={cls} />;
}

/** Quoted Slack messages for the composer, with who said what and a link back. */
function quote(where: string, msgs: SlackMessage[]) {
  const body = msgs
    .map((m) => `> **${m.author}** (${when(m.at)}): ${m.text.replace(/\n/g, "\n> ")}`)
    .join("\n>\n");
  return `From Slack ${where}:\n\n${body}\n\n${msgs.length === 1 ? msgs[0]?.link : ""}`.trim();
}

/**
 * Slack in a thread: the user's channels and DMs, the latest messages, search, and posting.
 * Messages go into the composer as context for the agent.
 */
export function SlackDialog({
  open,
  onOpenChange,
  mark,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mark: ReactNode;
}) {
  const [status, setStatus] = useState<SlackStatus | null>(null);
  const [channels, setChannels] = useState<SlackChannel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [current, setCurrent] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_KEY);
    } catch {
      return null;
    }
  });
  const [thread, setThread] = useState<SlackMessage | null>(null);
  const [history, setHistory] = useState<SlackHistory | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [search, setSearch] = useState<{ query: string; result: SlackSearchResult | null } | null>(
    null,
  );

  const loadChannels = useCallback(async () => {
    setError(null);
    try {
      const [s, list] = await Promise.all([
        request<SlackStatus>({ type: "slack.status" }),
        request<SlackChannel[]>({ type: "slack.channels" }),
      ]);
      setStatus(s);
      setChannels(list);
      setCurrent((c) =>
        c && list.some((x) => x.id === c)
          ? c
          : (list.find((x) => x.kind === "channel")?.id ?? null),
      );
    } catch (e) {
      setError(errText(e));
    }
  }, []);

  useEffect(() => {
    if (open && !channels) void loadChannels();
  }, [open, channels, loadChannels]);

  const loadHistory = useCallback(async () => {
    if (!current) return;
    setHistoryError(null);
    try {
      setHistory(
        await request<SlackHistory>({
          type: "slack.history",
          channel: current,
          ...(thread ? { threadTs: thread.ts } : {}),
        }),
      );
    } catch (e) {
      setHistoryError(errText(e));
    }
  }, [current, thread]);

  useEffect(() => {
    if (!open || !current) return;
    setHistory(null);
    void loadHistory();
  }, [open, current, loadHistory]);

  const pick = (id: string) => {
    setSearch(null);
    setThread(null);
    setCurrent(id);
    try {
      localStorage.setItem(LAST_KEY, id);
    } catch {}
  };

  const runSearch = async (query: string) => {
    if (!query.trim()) return;
    setSearch({ query, result: null });
    try {
      const result = await request<SlackSearchResult>({ type: "slack.search", query });
      setSearch({ query, result });
    } catch (e) {
      toast.error(errText(e));
      setSearch(null);
    }
  };

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (channels ?? []).filter((c) => !q || c.name.toLowerCase().includes(q));
  }, [channels, filter]);
  const channel = channels?.find((c) => c.id === current) ?? null;

  const toComposer = (text: string) => {
    prefillComposer(text);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(42rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="gap-1 border-b px-5 pt-4 pb-3 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            {mark}
            Slack
          </DialogTitle>
          <DialogDescription className="text-xs">
            {status?.team ? `${status.team} as ${status.user}` : "Your channels and messages"}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <Centered>
            <p className="max-w-sm text-center text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => void loadChannels()}>
              Try again
            </Button>
          </Centered>
        ) : !channels ? (
          <Centered>
            <Spinner className="size-4" />
          </Centered>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* Channels */}
            <div className="flex w-60 shrink-0 flex-col border-r">
              <form
                className="border-b p-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (status?.canSearch) void runSearch(filter);
                }}
              >
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
                  <Input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder={status?.canSearch ? "Find, or Enter to search" : "Find a channel"}
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              </form>
              <ul className="rig-scroll min-h-0 flex-1 overflow-y-auto p-1.5">
                {shown.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => pick(c.id)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-muted",
                        c.id === current && !search && "bg-muted font-medium",
                      )}
                    >
                      <KindIcon kind={c.kind} />
                      <span className="truncate">{c.name}</span>
                    </button>
                  </li>
                ))}
                {!shown.length && (
                  <li className="px-2 py-4 text-xs text-muted-foreground">
                    {status?.canSearch && filter.trim()
                      ? "No channel matches. Press Enter to search messages."
                      : "No channels."}
                  </li>
                )}
              </ul>
            </div>

            {/* Messages */}
            <div className="flex min-w-0 flex-1 flex-col">
              {search ? (
                <SearchPane
                  query={search.query}
                  result={search.result}
                  onBack={() => setSearch(null)}
                  onAdd={(m) => toComposer(quote(m.channelName ?? "", [m]))}
                  onOpen={(m) => {
                    if (m.channel) pick(m.channel);
                  }}
                />
              ) : !channel ? (
                <Centered>Pick a channel.</Centered>
              ) : (
                <ChannelPane
                  key={`${channel.id}:${thread?.ts ?? ""}`}
                  channel={channel}
                  thread={thread}
                  history={history}
                  error={historyError}
                  canPost={Boolean(status?.canPost)}
                  onReload={() => void loadHistory()}
                  onThread={setThread}
                  onAdd={(msgs) =>
                    toComposer(
                      quote(thread ? `(thread in ${label(channel)})` : label(channel), msgs),
                    )
                  }
                />
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChannelPane({
  channel,
  thread,
  history,
  error,
  canPost,
  onReload,
  onThread,
  onAdd,
}: {
  channel: SlackChannel;
  thread: SlackMessage | null;
  history: SlackHistory | null;
  error: string | null;
  canPost: boolean;
  onReload: () => void;
  onThread: (m: SlackMessage | null) => void;
  onAdd: (msgs: SlackMessage[]) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  // Newest at the bottom, like Slack.
  useEffect(() => {
    if (history && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [history]);

  const send = async () => {
    if (!text.trim()) return;
    setSending(true);
    try {
      await request({
        type: "slack.post",
        channel: channel.id,
        text: text.trim(),
        ...(thread ? { threadTs: thread.ts } : {}),
      });
      setText("");
      toast.success(`Sent to ${label(channel)}`);
      onReload();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSending(false);
    }
  };

  const msgs = history?.messages ?? [];
  return (
    <>
      <div className="flex items-center gap-2 border-b px-4 py-2">
        {thread ? (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Back to the channel"
            onClick={() => onThread(null)}
          >
            <ArrowLeftIcon />
          </Button>
        ) : (
          <KindIcon kind={channel.kind} />
        )}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
          {thread ? `Thread in ${label(channel)}` : label(channel)}
        </span>
        <Button
          variant="ghost"
          size="xs"
          disabled={!msgs.length}
          onClick={() => onAdd(msgs.slice(-30))}
          title="Puts the latest messages in your message, for the agent to work from"
        >
          <SparklesIcon /> Ask the agent about this
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Refresh" onClick={onReload}>
          <RefreshCwIcon />
        </Button>
      </div>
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
          <ul className="py-2">
            {msgs.map((m) => (
              <MessageRow
                key={m.ts}
                m={m}
                onAdd={() => onAdd([m])}
                onReplies={!thread && m.replies > 0 ? () => onThread(m) : undefined}
              />
            ))}
          </ul>
        )}
      </div>
      {canPost && (
        <div className="flex items-end gap-2 border-t p-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            placeholder={thread ? "Reply in the thread" : `Message ${label(channel)}`}
            className="max-h-32 min-h-9 resize-none text-[13px]"
          />
          <Button
            size="icon-sm"
            aria-label="Send"
            disabled={sending || !text.trim()}
            onClick={() => void send()}
          >
            {sending ? <Spinner /> : <SendIcon />}
          </Button>
        </div>
      )}
    </>
  );
}

function MessageRow({
  m,
  onAdd,
  onReplies,
  where,
}: {
  m: SlackMessage;
  onAdd: () => void;
  onReplies?: () => void;
  where?: ReactNode;
}) {
  return (
    <li className="group/msg relative px-4 py-1.5 hover:bg-muted/40">
      <div className="flex items-baseline gap-2">
        <span className="text-[13px] font-medium">{m.author}</span>
        {where}
        <span className="text-2xs text-muted-foreground">{when(m.at)}</span>
      </div>
      <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90 [overflow-wrap:anywhere]">
        {m.text}
      </p>
      {onReplies && (
        <button
          type="button"
          onClick={onReplies}
          className="mt-0.5 inline-flex items-center gap-1 text-2xs font-medium text-sky-500 hover:underline"
        >
          <MessageSquareIcon className="size-3" />
          {m.replies} {m.replies === 1 ? "reply" : "replies"}
        </button>
      )}
      <div className="absolute top-1 right-3 hidden items-center gap-0.5 rounded-md border bg-popover p-0.5 shadow-sm group-hover/msg:flex">
        <Button variant="ghost" size="xs" onClick={onAdd}>
          <PlusIcon /> Add to message
        </Button>
        <Button variant="ghost" size="icon-xs" asChild aria-label="Open in Slack">
          <a href={m.link} target="_blank" rel="noreferrer">
            <ExternalLinkIcon />
          </a>
        </Button>
      </div>
    </li>
  );
}

function SearchPane({
  query,
  result,
  onBack,
  onAdd,
  onOpen,
}: {
  query: string;
  result: SlackSearchResult | null;
  onBack: () => void;
  onAdd: (m: SlackMessage) => void;
  onOpen: (m: SlackMessage) => void;
}) {
  return (
    <>
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <Button variant="ghost" size="icon-xs" aria-label="Back" onClick={onBack}>
          <ArrowLeftIcon />
        </Button>
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
          {result ? `${result.total} results for “${query}”` : `Searching for “${query}”…`}
        </span>
      </div>
      <div className="rig-scroll min-h-0 flex-1 overflow-y-auto">
        {!result ? (
          <Centered>
            <Spinner className="size-4" />
          </Centered>
        ) : !result.messages.length ? (
          <Centered>Nothing found.</Centered>
        ) : (
          <ul className="py-2">
            {result.messages.map((m) => (
              <MessageRow
                key={`${m.channel}:${m.ts}`}
                m={m}
                onAdd={() => onAdd(m)}
                where={
                  <button
                    type="button"
                    onClick={() => onOpen(m)}
                    className="text-2xs text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {m.channelName}
                  </button>
                }
              />
            ))}
          </ul>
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
