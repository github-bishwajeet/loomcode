import {
  type ApprovalOption,
  DEFAULT_APPROVAL_OPTIONS,
  type Thread,
  type ThreadEvent,
} from "@rigcode/contracts";
import {
  ArrowUp,
  Brain,
  Check,
  GitBranch,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadThread, request, run } from "../lib/connection";
import { displayName, rememberProvider } from "../lib/providers";
import { set, showToast, useRig } from "../store";
import { ChangesPanel } from "./ChangesPanel";
import { Markdown } from "./Markdown";
import { ProviderIcon } from "./ProviderIcon";
import { RenameInput } from "./RenameInput";
import { ToolCall, ToolPreview } from "./ToolCall";

const EMPTY: ThreadEvent[] = [];
type Results = Map<string, { isError: boolean; content: string }>;
type Resolved = Map<string, { decision: "allow" | "deny"; optionId?: string }>;

/** Display name of the agent behind a thread, e.g. "Claude" or "Codex". */
function useAgentName(thread: Thread) {
  const name = useRig((s) => s.providers.find((p) => p.id === thread.provider)?.name);
  if (thread.provider === "claude") return "Claude";
  return name?.replace(/ \(simulated\)$/, "") ?? thread.provider;
}

export function ThreadView({ thread }: { thread: Thread }) {
  const events = useRig((s) => s.events[thread.id] ?? EMPTY);
  const streaming = useRig((s) => s.streaming[thread.id] ?? "");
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
  const toggleChanges = () =>
    setShowChanges((v) => {
      localStorage.setItem("rig.changes", v ? "0" : "1");
      return !v;
    });

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Controls wrap onto a second line when the window (or Changes panel) leaves too little room. */}
        <header className="titlebar flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-b border-neutral-800 px-5 py-2.5">
          <div className="min-w-48 flex-1 basis-48">
            {renaming ? (
              <RenameInput
                thread={thread}
                onDone={() => setRenaming(false)}
                className="w-full font-medium text-neutral-100"
              />
            ) : (
              <button
                type="button"
                title="Click to rename"
                onClick={() => setRenaming(true)}
                className="block max-w-full truncate text-left font-medium text-neutral-100 hover:text-white"
              >
                {thread.title}
              </button>
            )}
            <div
              className="truncate font-mono text-xs text-neutral-500"
              title={thread.worktree?.path ?? cwd}
            >
              {thread.worktree?.path ?? cwd}
            </div>
          </div>
          <WorktreeToggle thread={thread} />
          <AgentPicker thread={thread} />
          <ModeToggle thread={thread} agent={agent} />
          <button
            type="button"
            onClick={toggleChanges}
            title="Show changed files and commit"
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${showChanges ? "border-neutral-500 bg-neutral-800 text-neutral-100" : "border-neutral-700 text-neutral-300"}`}
          >
            <GitBranch size={13} /> Changes
            {changeCount ? (
              <span className="rounded bg-neutral-700 px-1 text-[10px]">{changeCount}</span>
            ) : null}
          </button>
        </header>

        {thread.archivedAt && (
          <div className="flex items-center gap-2 border-b border-neutral-800 bg-neutral-900 px-5 py-1.5 text-xs text-neutral-400">
            This thread is archived. Sending a message brings it back.
            <button
              type="button"
              onClick={() =>
                void run({ type: "thread.setArchived", threadId: thread.id, archived: false })
              }
              className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300 hover:bg-neutral-800"
            >
              Unarchive
            </button>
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
          <div className="mx-auto max-w-3xl space-y-3 px-5 py-6">
            {events.length === 0 && !running && (
              <p className="pt-16 text-center text-neutral-500">
                Ask {agent} to do something in {project?.name}.
              </p>
            )}
            {events.map((e) => (
              <div key={e.seq} data-seq={e.seq} className="rounded-lg empty:hidden">
                <EventItem
                  event={e}
                  cwd={cwd}
                  results={results}
                  resolved={resolved}
                  running={running}
                  threadId={thread.id}
                  agent={agent}
                />
              </div>
            ))}
            {streaming && (
              <div className="text-neutral-200">
                <Markdown text={streaming} />
              </div>
            )}
            {running && !streaming && (
              <div className="flex items-center gap-2 text-sm text-neutral-500">
                <Loader2 size={14} className="animate-spin" /> Working…
              </div>
            )}
          </div>
        </div>

        <Composer thread={thread} agent={agent} />
      </div>
      {showChanges && (
        <ChangesPanel
          key={thread.worktree?.path ?? thread.projectId}
          projectId={thread.projectId}
          threadId={thread.worktree ? thread.id : undefined}
          agentRunning={folderBusy}
          onClose={toggleChanges}
          onCount={setChangeCount}
        />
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

function EventItem(props: {
  event: ThreadEvent;
  cwd: string;
  results: Results;
  resolved: Resolved;
  running: boolean;
  threadId: string;
  agent: string;
}) {
  const { event: e, cwd, results, resolved, running, threadId, agent } = props;
  switch (e.type) {
    case "user.message":
      return (
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-2xl bg-neutral-800 px-4 py-2 whitespace-pre-wrap text-neutral-100">
            {e.text}
          </div>
        </div>
      );
    case "assistant.text":
      return (
        <div className="text-neutral-200">
          <Markdown text={e.text} />
        </div>
      );
    case "tool.call":
      return (
        <ToolCall
          name={e.name}
          input={(e.input ?? {}) as Record<string, unknown>}
          result={results.get(e.toolUseId)}
          cwd={cwd}
        />
      );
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
          <div className="text-xs text-neutral-500">
            {answer.decision === "allow" ? "✓" : "✕"} {label}: {e.title ?? e.toolName}
          </div>
        );
      }
      if (!running) return null;
      return <ApprovalCard event={e} threadId={threadId} agent={agent} />;
    }
    case "notice":
      return (
        <div
          className={`flex items-start gap-2 text-sm ${e.level === "warning" ? "text-amber-300" : "text-neutral-400"}`}
        >
          <Info size={14} className="mt-0.5 shrink-0" /> {e.text}
        </div>
      );
    case "reasoning.text":
      return (
        <details className="text-sm text-neutral-500">
          <summary className="flex cursor-pointer items-center gap-1.5 select-none">
            <Brain size={13} /> Thinking
          </summary>
          <div className="mt-1 border-l border-neutral-800 pl-3 whitespace-pre-wrap">{e.text}</div>
        </details>
      );
    case "turn.completed":
      if (e.outcome === "success")
        return (
          <div className="text-xs text-neutral-600">{formatDone(e.durationMs, e.costUsd)}</div>
        );
      if (e.outcome === "error")
        return (
          <div className="rounded-md border border-red-900 bg-red-950/50 px-3 py-2 text-sm whitespace-pre-wrap text-red-200">
            Error: {e.message ?? "unknown error"}
          </div>
        );
      return <div className="text-sm text-neutral-500">{e.message ?? "Stopped."}</div>;
    default:
      return null;
  }
}

function ApprovalCard({
  event,
  threadId,
  agent,
}: {
  event: Extract<ThreadEvent, { type: "approval.requested" }>;
  threadId: string;
  agent: string;
}) {
  const [busy, setBusy] = useState(false);
  const options = event.options?.length ? event.options : DEFAULT_APPROVAL_OPTIONS;
  const respond = async (o: ApprovalOption) => {
    setBusy(true);
    await run({
      type: "approval.respond",
      threadId,
      approvalId: event.approvalId,
      decision: o.kind,
      optionId: o.id,
    });
    setBusy(false);
  };
  // The first allow option is the primary action.
  const primary = options.find((o) => o.kind === "allow");
  return (
    <div className="space-y-2 rounded-md border border-amber-800/70 bg-amber-950/30 p-3">
      <div className="flex items-center gap-2 text-sm text-amber-200">
        <ShieldAlert size={15} className="shrink-0" />
        {event.title ? (
          <span>
            {agent} wants to: <span className="font-semibold">{event.title}</span>
          </span>
        ) : (
          <span>
            {agent} wants to use <span className="font-semibold">{event.toolName}</span>
          </span>
        )}
      </div>
      <ToolPreview name={event.toolName} input={(event.input ?? {}) as Record<string, unknown>} />
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            disabled={busy}
            onClick={() => void respond(o)}
            className={`flex items-center gap-1 rounded-md px-3 py-1 text-sm disabled:opacity-50 ${
              o === primary
                ? "bg-emerald-600 font-medium text-white hover:bg-emerald-500"
                : "bg-neutral-700 text-neutral-100 hover:bg-neutral-600"
            }`}
          >
            {o.kind === "allow" ? <Check size={14} /> : <X size={14} />} {o.label}
          </button>
        ))}
      </div>
    </div>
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
  if (thread.worktree)
    return (
      <button
        type="button"
        disabled={!canChange || busy}
        onClick={() => void toggle(false)}
        title={`Works in its own checkout: ${thread.worktree.path}${thread.worktree.baseBranch ? ` (from ${thread.worktree.baseBranch})` : ""}${canChange ? ". Click to work in the project folder instead." : ""}`}
        className="flex max-w-52 items-center gap-1.5 rounded-md border border-violet-800/70 bg-violet-950/40 px-2 py-1 font-mono text-xs text-violet-200 enabled:hover:bg-violet-900/40"
      >
        {busy ? (
          <Loader2 size={12} className="shrink-0 animate-spin" />
        ) : (
          <GitBranch size={12} className="shrink-0" />
        )}
        <span className="truncate">{thread.worktree.branch}</span>
      </button>
    );
  if (!canChange) return null;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void toggle(true)}
      title="Give this thread its own Git worktree and branch, so its changes don't touch your project folder or other threads"
      className="flex items-center gap-1.5 rounded-md border border-dashed border-neutral-700 px-2.5 py-1 text-xs text-neutral-400 hover:border-neutral-500 hover:text-neutral-200 disabled:opacity-50"
    >
      {busy ? <Loader2 size={13} className="animate-spin" /> : <GitBranch size={13} />} Worktree
    </button>
  );
}

/** Agent (changeable until the first message) and model (changeable while idle). */
function AgentPicker({ thread }: { thread: Thread }) {
  const providers = useRig((s) => s.providers);
  const status = providers.find((p) => p.id === thread.provider);
  const running = thread.status === "running";
  const canSwitch = thread.lastSeq === 0 && !running;
  const [model, setModel] = useState(thread.model ?? "");
  useEffect(() => setModel(thread.model ?? ""), [thread.model]);

  const saveModel = () => {
    const next = model.trim() || null;
    if (next !== thread.model)
      void run({ type: "thread.setModel", threadId: thread.id, model: next });
  };
  const listId = `models-${thread.id}`;

  return (
    <div className="flex items-center gap-1.5">
      {canSwitch && <ProviderIcon id={thread.provider} size={16} />}
      {canSwitch ? (
        <select
          aria-label="Agent"
          value={thread.provider}
          onChange={async (e) => {
            const provider = e.target.value as Thread["provider"];
            const t = await run<Thread>({
              type: "thread.setProvider",
              threadId: thread.id,
              provider,
            });
            if (t) rememberProvider(provider);
          }}
          className="rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs text-neutral-200 outline-none focus:border-neutral-500"
        >
          {providers.length === 0 && <option value={thread.provider}>{thread.provider}</option>}
          {providers
            .filter((p) => p.supported)
            .map((p) => (
              <option key={p.id} value={p.id} disabled={!p.ready && p.id !== thread.provider}>
                {displayName(p, p.id)}
                {p.ready ? "" : " (needs setup)"}
              </option>
            ))}
        </select>
      ) : (
        <span
          title="The agent can't change after the conversation starts"
          className="flex items-center gap-1.5 rounded-md border border-neutral-800 px-2 py-1 text-xs text-neutral-200"
        >
          <ProviderIcon id={thread.provider} size={14} />
          {displayName(status, thread.provider)}
        </span>
      )}
      <input
        aria-label="Model"
        list={listId}
        value={model}
        disabled={running}
        placeholder="Default model"
        onChange={(e) => setModel(e.target.value)}
        onBlur={saveModel}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setModel(thread.model ?? "");
            e.currentTarget.blur();
          }
        }}
        className="w-36 rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 font-mono text-xs text-neutral-200 outline-none placeholder:font-sans placeholder:text-neutral-500 focus:border-neutral-500 disabled:opacity-50"
      />
      <datalist id={listId}>
        {status?.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </datalist>
    </div>
  );
}

function ModeToggle({ thread, agent }: { thread: Thread; agent: string }) {
  const auto = thread.mode === "auto";
  // Agents that can't ask per action (Cursor) run either read-only or fully automatic.
  const perTool =
    useRig((s) => s.providers.find((p) => p.id === thread.provider)?.capabilities.approvals) !==
    "none";
  return (
    <button
      type="button"
      title={
        auto
          ? `${agent} runs edits and commands without asking`
          : perTool
            ? `${agent} asks before editing files or running commands`
            : `${agent} can read your project but not change it`
      }
      onClick={() =>
        run({ type: "thread.setMode", threadId: thread.id, mode: auto ? "ask" : "auto" })
      }
      className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${auto ? "border-amber-700 text-amber-300" : "border-neutral-700 text-neutral-300"}`}
    >
      {auto ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
      {auto ? "Auto-approve" : perTool ? "Ask first" : "Read-only"}
    </button>
  );
}

function Composer({ thread, agent }: { thread: Thread; agent: string }) {
  const [text, setText] = useState("");
  const connected = useRig((s) => s.status === "connected");
  const running = thread.status === "running";
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => input.current?.focus(), []);

  const send = async () => {
    const value = text.trim();
    if (!value || running || !connected) return;
    setText("");
    try {
      await request({ type: "turn.send", threadId: thread.id, text: value });
    } catch (err) {
      setText(value); // give the text back so nothing is lost
      showToast((err as Error).message);
    }
  };

  return (
    <div className="border-t border-neutral-800 px-5 py-3">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-neutral-700 bg-neutral-900 p-2 focus-within:border-neutral-500">
        <textarea
          ref={input}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={
            running ? `${agent} is working…` : `Ask ${agent} to build, fix, or explain something`
          }
          className="field-sizing-content max-h-60 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-neutral-600"
        />
        {running ? (
          <button
            type="button"
            title="Stop"
            onClick={() => run({ type: "turn.interrupt", threadId: thread.id })}
            className="rounded-lg bg-neutral-200 p-2 text-neutral-900 hover:bg-white"
          >
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            title="Send (Enter)"
            disabled={!text.trim() || !connected}
            onClick={() => void send()}
            className="rounded-lg bg-neutral-100 p-2 text-neutral-900 disabled:opacity-30"
          >
            <ArrowUp size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
