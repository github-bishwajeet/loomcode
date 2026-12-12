import {
  type ApprovalOption,
  DEFAULT_APPROVAL_OPTIONS,
  type Thread,
  type ThreadEvent,
} from "@rigcode/contracts";
import {
  Brain,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleAlert,
  GitBranch,
  Info,
  ShieldAlert,
  ShieldCheck,
  SquareTerminal,
  X,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { loadThread, run } from "../lib/connection";
import { displayName, rememberProvider } from "../lib/providers";
import { set, useRig } from "../store";
import { ChangesPanel } from "./ChangesPanel";
import { Composer } from "./Composer";
import { PrBadge } from "./GitHubSection";
import { Markdown } from "./Markdown";
import { ProviderIcon } from "./ProviderIcon";
import { RenameInput } from "./RenameInput";
import { TerminalPanel } from "./TerminalPanel";
import { ToolGroup, ToolPreview, type ToolStep } from "./ToolCall";

const EMPTY: ThreadEvent[] = [];
/** Threads whose terminal panel is open, kept while Rig runs. */
const openTerminals = new Set<string>();
type Results = Map<string, { isError: boolean; content: string }>;
type Resolved = Map<string, { decision: "allow" | "deny"; optionId?: string }>;

/** Display name of the agent behind a thread, e.g. "Claude" or "Codex". */
function useAgentName(thread: Thread) {
  const name = useRig((s) => s.providers.find((p) => p.id === thread.provider)?.name);
  if (thread.provider === "claude") return "Claude";
  return name?.replace(/ \(simulated\)$/, "") ?? thread.provider;
}

/** Wraps a control in a tooltip. Disabled buttons need a span around them for it to show. */
function Hint({ text, children }: { text: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="max-w-72">{text}</TooltipContent>
    </Tooltip>
  );
}

export function ThreadView({ thread }: { thread: Thread }) {
  const events = useRig((s) => s.events[thread.id] ?? EMPTY);
  // Only whether text is streaming; the text itself is read by <LiveReply>, so a streaming reply
  // doesn't re-render the whole thread.
  const streaming = useRig((s) => Boolean(s.streaming[thread.id]));
  const project = useRig((s) => s.projects[thread.projectId]);
  const running = thread.status === "running";
  const agent = useAgentName(thread);

  useEffect(() => {
    void loadThread(thread.id);
  }, [thread.id]);

  // Index tool results and approval decisions so each card can find its partner.
  const { results, resolved } = useMemo(() => {
    const results: Results = new Map();
    const resolved: Resolved = new Map();
    for (const e of events) {
      if (e.type === "tool.result") results.set(e.toolUseId, e);
      if (e.type === "approval.resolved") resolved.set(e.approvalId, e);
    }
    return { results, resolved };
  }, [events]);
  const items = useMemo(() => groupEvents(events, results, resolved), [events, results, resolved]);

  // Stick to the bottom while new output arrives, unless the user scrolled up.
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const focus = useRig((s) => (s.focus?.threadId === thread.id ? s.focus.seq : null));
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Jump to a message picked in search, once it has loaded.
    if (focus !== null) {
      const target = el.querySelector<HTMLElement>(`[data-seq="${focus}"]`);
      if (!target) return;
      pinned.current = false;
      target.scrollIntoView({ block: "center" });
      target.classList.add("rig-flash");
      setTimeout(() => target.classList.remove("rig-flash"), 1600);
      set({ focus: null });
      return;
    }
    if (pinned.current) el.scrollTop = el.scrollHeight;
  });
  // Streaming text grows without re-rendering this component, so follow its size too.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);
  const [renaming, setRenaming] = useState(false);

  const cwd = project?.path ?? "";
  // Changes panel: open state is remembered; commits wait until no agent works in the project.
  const [showChanges, setShowChanges] = useState(() => localStorage.getItem("rig.changes") === "1");
  const [changeCount, setChangeCount] = useState<number | null>(null);
  // Commits wait for agents working in the same folder (this worktree, or the shared project folder).
  const folderBusy = useRig((s) =>
    thread.worktree
      ? thread.status === "running"
      : Object.values(s.threads).some(
          (t) => t.projectId === thread.projectId && !t.worktree && t.status === "running",
        ),
  );
  // The terminal's open state is per thread, for this session; ⌘J toggles it.
  const [showTerminal, setShowTerminal] = useState(() => openTerminals.has(thread.id));
  const toggleTerminal = () =>
    setShowTerminal((v) => {
      if (v) openTerminals.delete(thread.id);
      else openTerminals.add(thread.id);
      return !v;
    });
  const toggleTerminalRef = useRef(toggleTerminal);
  toggleTerminalRef.current = toggleTerminal;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggleTerminalRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleChanges = () =>
    setShowChanges((v) => {
      localStorage.setItem("rig.changes", v ? "0" : "1");
      return !v;
    });

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Controls wrap onto a second line when the window (or Changes panel) leaves too little room. */}
        <header className="titlebar flex min-h-[52px] flex-wrap items-center justify-end gap-x-2 gap-y-2 border-b px-5 py-2">
          <div className="min-w-48 flex-1 basis-48">
            {renaming ? (
              <RenameInput
                thread={thread}
                onDone={() => setRenaming(false)}
                className="h-7 w-full text-sm font-medium"
              />
            ) : (
              <button
                type="button"
                title="Click to rename"
                onClick={() => setRenaming(true)}
                className="block max-w-full truncate rounded text-left text-sm font-medium outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {thread.title}
              </button>
            )}
            <div
              className="truncate font-mono text-2xs text-muted-foreground"
              title={thread.worktree?.path ?? cwd}
            >
              {thread.worktree?.path ?? cwd}
            </div>
          </div>
          <WorktreeToggle thread={thread} />
          <AgentPicker thread={thread} />
          <ModelPicker thread={thread} />
          <ModeToggle thread={thread} agent={agent} />
          <PrBadge
            projectId={thread.projectId}
            threadId={thread.worktree ? thread.id : undefined}
            running={running}
          />
          <Hint text="A shell in this thread's folder (⌘J)">
            <Button
              variant="outline"
              size="sm"
              aria-pressed={showTerminal}
              onClick={toggleTerminal}
              className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            >
              <SquareTerminal /> Terminal
            </Button>
          </Hint>
          <Hint text="Show changed files and commit">
            <Button
              variant="outline"
              size="sm"
              aria-pressed={showChanges}
              onClick={toggleChanges}
              className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            >
              <GitBranch /> Changes
              {changeCount ? (
                <Badge variant="secondary" className="h-4 min-w-4 px-1 text-3xs">
                  {changeCount}
                </Badge>
              ) : null}
            </Button>
          </Hint>
        </header>

        {thread.archivedAt && (
          <div className="flex items-center gap-3 border-b bg-muted/40 px-5 py-1.5 text-2xs text-muted-foreground">
            This thread is archived. Sending a message brings it back.
            <Button
              variant="outline"
              size="xs"
              onClick={() =>
                void run({ type: "thread.setArchived", threadId: thread.id, archived: false })
              }
            >
              Unarchive
            </Button>
          </div>
        )}
        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="flex-1 overflow-y-auto"
        >
          <div ref={content} className="mx-auto max-w-[46rem] space-y-4 px-5 py-6 text-sm">
            {events.length === 0 && !running && (
              <div className="flex flex-col items-center gap-3 pt-20 text-center">
                <ProviderIcon id={thread.provider} size={28} className="opacity-90" />
                <p className="text-muted-foreground">
                  Ask {agent} to do something in {project?.name}.
                </p>
              </div>
            )}
            {items.map((item, i) =>
              item.kind === "tools" ? (
                <div key={item.seq} data-seq={item.seq}>
                  <ToolGroup
                    steps={item.steps}
                    cwd={cwd}
                    live={running && i === items.length - 1}
                  />
                </div>
              ) : (
                <div
                  key={item.event.seq}
                  data-seq={item.event.seq}
                  className="rounded-lg empty:hidden"
                >
                  <EventItem
                    event={item.event}
                    resolved={resolved}
                    running={running}
                    threadId={thread.id}
                    agent={agent}
                  />
                </div>
              ),
            )}
            {streaming && <LiveReply threadId={thread.id} />}
            {running && !streaming && (
              <Activity thread={thread} agent={agent} events={events} results={results} />
            )}
          </div>
        </div>

        <Composer thread={thread} agent={agent} events={events} />
        {showTerminal && (
          <TerminalPanel
            projectId={thread.projectId}
            threadId={thread.id}
            onClose={toggleTerminal}
          />
        )}
      </div>
      {showChanges && (
        <ChangesPanel
          key={thread.worktree?.path ?? thread.projectId}
          projectId={thread.projectId}
          threadId={thread.worktree ? thread.id : undefined}
          agentRunning={folderBusy}
          onClose={toggleChanges}
          onCount={setChangeCount}
          defaultTitle={thread.title === "New thread" ? "" : thread.title}
        />
      )}
    </div>
  );
}

const HIDDEN_TOOLS = new Set(["ToolSearch"]);

type Item =
  | { kind: "event"; event: ThreadEvent }
  | { kind: "tools"; seq: number; steps: ToolStep[] };

/**
 * Folds tool calls in a row into one item, like T3 Code's work log. Events that show nothing
 * (results, session info, approvals that were allowed) don't break a run.
 */
function groupEvents(events: ThreadEvent[], results: Results, resolved: Resolved): Item[] {
  const items: Item[] = [];
  let run: Extract<Item, { kind: "tools" }> | null = null;
  for (const e of events) {
    // Claude loading its own tool list: bookkeeping, not work.
    if (e.type === "tool.call" && HIDDEN_TOOLS.has(e.name)) continue;
    if (e.type === "tool.call") {
      const step = {
        id: e.toolUseId,
        name: e.name,
        input: (e.input ?? {}) as Record<string, unknown>,
        result: results.get(e.toolUseId),
      };
      if (run) run.steps.push(step);
      else {
        run = { kind: "tools", seq: e.seq, steps: [step] };
        items.push(run);
      }
      continue;
    }
    const silent =
      e.type === "tool.result" ||
      e.type === "approval.resolved" ||
      e.type === "session.init" ||
      e.type === "plan.updated" ||
      e.type === "turn.started" ||
      (e.type === "approval.requested" && resolved.get(e.approvalId)?.decision === "allow");
    if (silent) continue;
    run = null;
    items.push({ kind: "event", event: e });
  }
  return items;
}

/** The reply as it streams in. */
function LiveReply({ threadId }: { threadId: string }) {
  const text = useRig((s) => s.streaming[threadId] ?? "");
  return (
    <div>
      <Markdown text={text} />
    </div>
  );
}

/**
 * What the agent is doing while nothing is streaming: its live thinking when the provider shares
 * it, otherwise "<agent> is thinking". Hidden while a tool runs, since its card shows that.
 */
function Activity(props: {
  thread: Thread;
  agent: string;
  events: ThreadEvent[];
  results: Results;
}) {
  const { thread, agent, events, results } = props;
  const thinking = useRig((s) => s.thinking[thread.id] ?? "");
  const last = events[events.length - 1];
  const since = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--)
      if (events[i]?.type === "user.message") return events[i]?.createdAt ?? Date.now();
    return Date.now();
  }, [events]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (last?.type === "tool.call" && !results.has(last.toolUseId)) return null;
  if (last?.type === "approval.requested") return null;
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  const tail = thinking.trim().split("\n").filter(Boolean).slice(-3).join("\n");
  return (
    <div className="space-y-1.5 text-muted-foreground">
      <div className="flex items-center gap-2 text-xs">
        <ProviderIcon id={thread.provider} size={14} className="rig-pulse" />
        <span className="rig-shimmer">{tail ? "Thinking" : `${agent} is thinking`}</span>
        {seconds >= 2 && <span className="text-muted-foreground/60 tabular-nums">{seconds}s</span>}
      </div>
      {tail && (
        <div className="line-clamp-3 border-l pl-3 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground/80">
          {tail}
        </div>
      )}
    </div>
  );
}

function formatDone(durationMs?: number, costUsd?: number) {
  let s = "Done";
  if (durationMs) s += ` · ${(durationMs / 1000).toFixed(1)}s`;
  if (costUsd) s += ` · $${costUsd.toFixed(3)}`;
  return s;
}

const EventItem = memo(function EventItem(props: {
  event: ThreadEvent;
  resolved: Resolved;
  running: boolean;
  threadId: string;
  agent: string;
}) {
  const { event: e, resolved, running, threadId, agent } = props;
  switch (e.type) {
    case "user.message":
      return (
        <div className="flex justify-end">
          <div className="flex max-w-[85%] flex-col items-end gap-1.5">
            {e.images?.length ? (
              <div className="flex flex-wrap justify-end gap-1.5">
                {e.images.map((img) => (
                  <a
                    key={img.id}
                    href={`/__rig/attachments/${img.id}`}
                    target="_blank"
                    rel="noreferrer"
                    title={img.name}
                  >
                    <img
                      src={`/__rig/attachments/${img.id}`}
                      alt={img.name}
                      className="max-h-40 max-w-60 rounded-xl border object-cover"
                    />
                  </a>
                ))}
              </div>
            ) : null}
            {e.text && (
              <div className="rounded-[18px] bg-secondary px-3.5 py-2 leading-relaxed whitespace-pre-wrap text-secondary-foreground">
                {e.text}
              </div>
            )}
          </div>
        </div>
      );
    case "assistant.text":
      return (
        <div>
          <Markdown text={e.text} />
        </div>
      );
    case "tool.call": // shown by <ToolGroup>
      return null;
    case "approval.requested": {
      const answer = resolved.get(e.approvalId);
      if (answer) {
        const option = (e.options ?? DEFAULT_APPROVAL_OPTIONS).find(
          (o) => o.id === answer.optionId,
        );
        const label =
          option && option.id !== option.kind
            ? option.label
            : answer.decision === "allow"
              ? "Allowed"
              : "Denied";
        return (
          <div className="flex items-center gap-1 text-2xs text-muted-foreground">
            {answer.decision === "allow" ? (
              <Check className="size-3 text-emerald-400" />
            ) : (
              <X className="size-3 text-red-400" />
            )}
            {label}: {e.title ?? e.toolName}
          </div>
        );
      }
      if (!running) return null;
      return <ApprovalCard event={e} threadId={threadId} agent={agent} />;
    }
    case "notice":
      return (
        <div
          className={cn(
            "flex items-start gap-2 text-xs",
            e.level === "warning" ? "text-amber-300" : "text-muted-foreground",
          )}
        >
          <Info className="mt-0.5 size-3.5 shrink-0" /> {e.text}
        </div>
      );
    case "reasoning.text":
      return (
        <Collapsible className="text-muted-foreground">
          <CollapsibleTrigger className="group/think flex cursor-pointer items-center gap-1.5 rounded text-xs outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
            <ChevronRight className="size-3 transition-transform group-data-[state=open]/think:rotate-90" />
            <Brain className="size-3.5" /> Thinking
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-1 ml-1.5 border-l pl-3 whitespace-pre-wrap">{e.text}</div>
          </CollapsibleContent>
        </Collapsible>
      );
    case "turn.completed":
      if (e.outcome === "success")
        return (
          <div className="text-2xs text-muted-foreground/70 tabular-nums">
            {formatDone(e.durationMs, e.costUsd)}
          </div>
        );
      if (e.outcome === "error")
        return (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>The turn failed</AlertTitle>
            <AlertDescription className="whitespace-pre-wrap">
              {e.message ?? "Unknown error"}
            </AlertDescription>
          </Alert>
        );
      return <div className="text-sm text-muted-foreground">{e.message ?? "Stopped."}</div>;
    default:
      return null;
  }
});

function ApprovalCard({
  event,
  threadId,
  agent,
}: {
  event: Extract<ThreadEvent, { type: "approval.requested" }>;
  threadId: string;
  agent: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const options = event.options?.length ? event.options : DEFAULT_APPROVAL_OPTIONS;
  const respond = async (o: ApprovalOption) => {
    setBusy(o.id);
    await run({
      type: "approval.respond",
      threadId,
      approvalId: event.approvalId,
      decision: o.kind,
      optionId: o.id,
    });
    setBusy(null);
  };
  // The first allow option is the primary action.
  const primary = options.find((o) => o.kind === "allow");
  return (
    <Card size="sm" className="gap-3 bg-amber-500/5 ring-amber-500/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-[13px] font-normal text-amber-200">
          <ShieldAlert className="size-4 shrink-0" />
          {event.title ? (
            <span>
              {agent} wants to: <span className="font-semibold">{event.title}</span>
            </span>
          ) : (
            <span>
              {agent} wants to use <span className="font-semibold">{event.toolName}</span>
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ToolPreview name={event.toolName} input={(event.input ?? {}) as Record<string, unknown>} />
      </CardContent>
      <CardFooter className="flex-wrap gap-2 border-amber-500/20 bg-transparent">
        {options.map((o) => (
          <Button
            key={o.id}
            size="sm"
            disabled={busy !== null}
            variant={o === primary ? "default" : o.kind === "deny" ? "outline" : "secondary"}
            onClick={() => void respond(o)}
          >
            {busy === o.id ? <Spinner /> : o.kind === "allow" ? <Check /> : <X />} {o.label}
          </Button>
        ))}
      </CardFooter>
    </Card>
  );
}

/** Opt-in isolated Git worktree, only before the first message; afterwards shows the branch. */
function WorktreeToggle({ thread }: { thread: Thread }) {
  const [busy, setBusy] = useState(false);
  const canChange = thread.lastSeq === 0 && thread.status !== "running";
  const toggle = async (enabled: boolean) => {
    setBusy(true);
    await run({ type: "thread.setWorktree", threadId: thread.id, enabled });
    setBusy(false);
  };
  if (thread.worktree) {
    const where = `Works in its own checkout: ${thread.worktree.path}${thread.worktree.baseBranch ? ` (from ${thread.worktree.baseBranch})` : ""}`;
    return (
      <Hint text={canChange ? `${where}. Click to work in the project folder instead.` : where}>
        <span>
          <Button
            variant="outline"
            size="sm"
            disabled={!canChange || busy}
            onClick={() => void toggle(false)}
            className="max-w-52 border-violet-500/40 bg-violet-500/10 font-mono text-violet-200 disabled:opacity-100 dark:bg-violet-500/10"
          >
            {busy ? <Spinner /> : <GitBranch />}
            <span className="truncate">{thread.worktree.branch}</span>
          </Button>
        </span>
      </Hint>
    );
  }
  if (!canChange) return null;
  return (
    <Hint text="Give this thread its own Git worktree and branch, so its changes don't touch your project folder or other threads">
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => void toggle(true)}
        className="border-dashed text-muted-foreground"
      >
        {busy ? <Spinner /> : <GitBranch />} Worktree
      </Button>
    </Hint>
  );
}

/** The agent, changeable until the first message. */
function AgentPicker({ thread }: { thread: Thread }) {
  const providers = useRig((s) => s.providers);
  const status = providers.find((p) => p.id === thread.provider);
  const canSwitch = thread.lastSeq === 0 && thread.status !== "running";

  if (!canSwitch)
    return (
      <Hint text="The agent can't change after the conversation starts">
        <span className="flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium">
          <ProviderIcon id={thread.provider} size={14} />
          {displayName(status, thread.provider)}
        </span>
      </Hint>
    );

  const options = providers.filter((p) => p.supported);
  return (
    <Select
      value={thread.provider}
      onValueChange={async (value) => {
        const provider = value as Thread["provider"];
        const t = await run<Thread>({ type: "thread.setProvider", threadId: thread.id, provider });
        if (t) rememberProvider(provider);
      }}
    >
      <SelectTrigger size="sm" aria-label="Agent" className="text-xs font-medium">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        {(options.length ? options : status ? [status] : []).map((p) => (
          <SelectItem key={p.id} value={p.id} disabled={!p.ready && p.id !== thread.provider}>
            <ProviderIcon id={p.id} size={14} />
            {displayName(p, p.id)}
            {!p.ready && <span className="text-xs text-muted-foreground">needs setup</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Model for the thread: pick a suggestion or type any model id. Changeable while idle. */
function ModelPicker({ thread }: { thread: Thread }) {
  const models = useRig((s) => s.providers.find((p) => p.id === thread.provider)?.models);
  const running = thread.status === "running";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const choose = (model: string | null) => {
    setOpen(false);
    setQuery("");
    if (model !== thread.model) void run({ type: "thread.setModel", threadId: thread.id, model });
  };
  const list = models ?? [];
  const current = list.find((m) => m.id === thread.model);
  const typed = query.trim();
  const custom = typed && !list.some((m) => m.id === typed);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={running}
          aria-label="Model"
          className="max-w-44 justify-between font-normal"
        >
          <span className={cn("truncate", !thread.model && "text-muted-foreground")}>
            {current?.label ?? thread.model ?? "Default model"}
          </span>
          <ChevronsUpDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-0">
        <Command>
          <CommandInput
            placeholder="Search or type a model id"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>No suggestions for this agent.</CommandEmpty>
            {custom && (
              <CommandGroup>
                <CommandItem value={`custom:${typed}`} onSelect={() => choose(typed)}>
                  Use <span className="font-mono">{typed}</span>
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup heading="Models">
              <CommandItem value="default model" onSelect={() => choose(null)}>
                Default model
                {!thread.model && <Check className="ml-auto" />}
              </CommandItem>
              {list.map((m) => (
                <CommandItem key={m.id} value={`${m.label} ${m.id}`} onSelect={() => choose(m.id)}>
                  <span className="truncate">{m.label}</span>
                  <span className="truncate font-mono text-xs text-muted-foreground">{m.id}</span>
                  {thread.model === m.id && <Check className="ml-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function ModeToggle({ thread, agent }: { thread: Thread; agent: string }) {
  const auto = thread.mode === "auto";
  // Agents that can't ask per action (Cursor) run either read-only or fully automatic.
  const perTool =
    useRig((s) => s.providers.find((p) => p.id === thread.provider)?.capabilities.approvals) !==
    "none";
  return (
    <Hint
      text={
        auto
          ? `${agent} runs edits and commands without asking. Click to ask first.`
          : perTool
            ? `${agent} asks before editing files or running commands. Click to auto-approve.`
            : `${agent} can read your project but not change it. Click to auto-approve.`
      }
    >
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          run({ type: "thread.setMode", threadId: thread.id, mode: auto ? "ask" : "auto" })
        }
        className={cn(auto && "border-amber-500/50 text-amber-300 hover:text-amber-200")}
      >
        {auto ? <ShieldAlert /> : <ShieldCheck />}
        {auto ? "Auto-approve" : perTool ? "Ask first" : "Read-only"}
      </Button>
    </Hint>
  );
}
