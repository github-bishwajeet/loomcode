import type {
  TrackerBoard,
  TrackerIssue,
  TrackerKind,
  TrackerPerson,
  TrackerStatus,
  TrackerStatusGroup,
} from "@rigcode/contracts";
import {
  CheckIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { prefillComposer } from "../lib/shortcuts";

type Tab = "todo" | "in_progress" | "backlog" | "done";

const LABEL: Record<TrackerKind, string> = { linear: "Linear", jira: "Jira" };
const TAB_OF: Record<TrackerStatusGroup, Tab> = {
  todo: "todo",
  in_progress: "in_progress",
  backlog: "backlog",
  done: "done",
  canceled: "done",
};
const GROUP_COLOR: Record<TrackerStatusGroup, string> = {
  backlog: "#a78bfa",
  todo: "#5e9cf5",
  in_progress: "#f2b33d",
  done: "#4cb782",
  canceled: "#8b8d98",
};
/** Each tab's color, so To do, In progress and Backlog read apart at a glance. */
const TAB_COLOR: Record<Tab, string> = {
  todo: GROUP_COLOR.todo,
  in_progress: GROUP_COLOR.in_progress,
  backlog: GROUP_COLOR.backlog,
  done: GROUP_COLOR.done,
};

function ago(iso: string | null): string {
  if (!iso) return "";
  const sec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}m ago`;
  const hr = Math.round(sec / 3600);
  if (hr < 48) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 60) return `${day}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function errText(e: unknown) {
  return (e as Error).message || "Something went wrong";
}

function StatusDot({ status }: { status: Pick<TrackerStatus, "group" | "color"> }) {
  const color = GROUP_COLOR[status.group];
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 shrink-0 rounded-full border-2"
      style={{
        borderColor: color,
        background: status.group === "done" || status.group === "canceled" ? color : "transparent",
        ...(status.group === "in_progress" ? { borderRightColor: "transparent" } : {}),
      }}
    />
  );
}

/** Linear / Jira issues assigned to you, by status, with status changes right here. */
export function TrackerDialog({
  tracker,
  mark,
  open,
  onOpenChange,
}: {
  tracker: TrackerKind;
  mark: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [board, setBoard] = useState<TrackerBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("todo");
  const [query, setQuery] = useState("");
  /** Whose issues: undefined is you. */
  const [assignee, setAssignee] = useState<string | undefined>(undefined);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const b = await request<TrackerBoard>({ type: "tracker.board", tracker, assignee });
      setBoard(b);
      // Open on In progress when there's nothing to do but something under way.
      setTab((cur) =>
        cur === "todo" &&
        !b.issues.some((i) => TAB_OF[i.status.group] === "todo") &&
        b.issues.some((i) => i.status.group === "in_progress")
          ? "in_progress"
          : cur,
      );
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [tracker, assignee]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const pickAssignee = (id: string | undefined) => {
    setBoard(null);
    setAssignee(id);
  };

  const byTab = useMemo(() => {
    const out: Record<Tab, TrackerIssue[]> = { todo: [], in_progress: [], backlog: [], done: [] };
    const q = query.trim().toLowerCase();
    for (const i of board?.issues ?? []) {
      if (q && !`${i.key} ${i.title} ${i.project ?? ""}`.toLowerCase().includes(q)) continue;
      out[TAB_OF[i.status.group]].push(i);
    }
    return out;
  }, [board, query]);

  const replace = (next: TrackerIssue) =>
    setBoard((b) => b && { ...b, issues: b.issues.map((i) => (i.id === next.id ? next : i)) });

  const tabs: { id: Tab; label: string }[] = [
    { id: "todo", label: "To do" },
    { id: "in_progress", label: "In progress" },
    { id: "backlog", label: "Backlog" },
    { id: "done", label: "Done" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(40rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="gap-1 border-b px-5 pt-4 pb-3 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            {mark}
            {LABEL[tracker]} issues
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
            <AssigneePicker
              board={board}
              assignee={assignee}
              disabled={loading && !board}
              onPick={pickAssignee}
            />
            <span className="ml-auto flex items-center gap-2">
              <span className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter"
                  aria-label="Filter issues"
                  className="h-7 w-36 rounded-md border bg-background pr-2 pl-6 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
                />
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Refresh"
                disabled={loading}
                onClick={() => void load()}
              >
                <RefreshCwIcon className={cn(loading && "animate-spin")} />
              </Button>
            </span>
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          <div className="overflow-x-auto border-b px-3 py-2">
            <TabsList className="flex-nowrap">
              {tabs.map((t) => (
                <TabsTrigger key={t.id} value={t.id} className="shrink-0 gap-1.5">
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ background: TAB_COLOR[t.id] }}
                  />
                  {t.label}
                  {board && (
                    <span
                      className="rounded-full px-1.5 text-2xs font-medium tabular-nums"
                      style={{
                        background: `color-mix(in srgb, ${TAB_COLOR[t.id]} 16%, transparent)`,
                        color: TAB_COLOR[t.id],
                      }}
                    >
                      {byTab[t.id].length}
                    </span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <div className="rig-scroll min-h-0 flex-1 overflow-y-auto">
            {error ? (
              <Centered>
                <p className="max-w-sm text-center text-destructive">{error}</p>
                <Button variant="outline" size="sm" onClick={() => void load()}>
                  Try again
                </Button>
              </Centered>
            ) : !board ? (
              <Centered>
                <Spinner className="size-4" />
              </Centered>
            ) : (
              tabs.map((t) => (
                <TabsContent key={t.id} value={t.id}>
                  {byTab[t.id].length === 0 ? (
                    <Centered>
                      {query.trim()
                        ? "Nothing matches the filter."
                        : t.id === "done"
                          ? `Nothing finished in the last ${board.recentDoneDays} days.`
                          : "Nothing here."}
                    </Centered>
                  ) : (
                    <ul className="divide-y divide-border/60">
                      {byTab[t.id].map((issue) => (
                        <IssueRow
                          key={issue.id}
                          tracker={tracker}
                          issue={issue}
                          onChanged={replace}
                          onWork={() => onOpenChange(false)}
                        />
                      ))}
                    </ul>
                  )}
                </TabsContent>
              ))
            )}
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

/** Whose issues the board shows: you by default, anyone on the workspace, or nobody. */
function AssigneePicker({
  board,
  assignee,
  disabled,
  onPick,
}: {
  board: TrackerBoard | null;
  assignee: string | undefined;
  disabled: boolean;
  onPick: (id: string | undefined) => void;
}) {
  const [filter, setFilter] = useState("");
  const people = board?.people ?? [];
  const me = people.find((p) => p.me);
  const current =
    assignee === "none"
      ? null
      : (people.find((p) => p.id === (assignee ?? board?.assignee)) ?? me ?? null);
  const label =
    assignee === "none"
      ? "Unassigned"
      : current
        ? `${current.name}${current.me ? " (you)" : ""}`
        : (board?.viewer ?? "You");
  const q = filter.trim().toLowerCase();
  const shown = people.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, 60);
  const choose = (p: TrackerPerson | "none") => {
    setFilter("");
    onPick(p === "none" ? "none" : p.me ? undefined : p.id);
  };
  return (
    <span className="flex items-center gap-1 whitespace-nowrap">
      Assigned to
      <DropdownMenu onOpenChange={(o) => !o && setFilter("")}>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border bg-background px-1.5 py-0.5 font-medium text-foreground transition-colors hover:bg-accent"
          >
            {assignee === "none" ? (
              <span className="size-4 rounded-full border border-dashed border-muted-foreground/60" />
            ) : (
              <PersonAvatar person={current} fallback={label} />
            )}
            <span className="max-w-48 truncate">{label}</span>
            <ChevronDownIcon className="size-3 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64 p-1">
          {people.length > 8 && (
            <div className="p-1">
              <Input
                autoFocus
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Find someone"
                className="h-7 text-xs"
              />
            </div>
          )}
          <DropdownMenuLabel className="text-2xs font-normal text-muted-foreground">
            Show issues assigned to
          </DropdownMenuLabel>
          <div className="rig-scroll max-h-72 overflow-y-auto">
            {shown.map((p) => (
              <DropdownMenuItem key={p.id} onSelect={() => choose(p)} className="gap-2">
                <PersonAvatar person={p} fallback={p.name} />
                <span className="min-w-0 flex-1 truncate">
                  {p.name}
                  {p.me && <span className="text-muted-foreground"> (you)</span>}
                </span>
                {assignee !== "none" && current?.id === p.id && <CheckIcon className="size-3.5" />}
              </DropdownMenuItem>
            ))}
            {!people.length && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {board ? "Only your own issues are available." : "Loading people…"}
              </p>
            )}
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => choose("none")} className="gap-2">
            <span className="size-4 rounded-full border border-dashed border-muted-foreground/60" />
            <span className="flex-1">Unassigned</span>
            {assignee === "none" && <CheckIcon className="size-3.5" />}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

function PersonAvatar({ person, fallback }: { person: TrackerPerson | null; fallback: string }) {
  const [failed, setFailed] = useState(false);
  if (person?.image && !failed)
    return (
      <img
        src={person.image}
        alt=""
        className="size-4 shrink-0 rounded-full bg-muted object-cover"
        onError={() => setFailed(true)}
      />
    );
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[9px] font-semibold uppercase text-primary">
      {fallback.trim()[0] ?? "?"}
    </span>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 px-6 py-10 text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function IssueRow({
  tracker,
  issue,
  onChanged,
  onWork,
}: {
  tracker: TrackerKind;
  issue: TrackerIssue;
  onChanged: (issue: TrackerIssue) => void;
  onWork: () => void;
}) {
  const [options, setOptions] = useState<TrackerStatus[] | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadOptions = async () => {
    setOptions(null);
    setOptionsError(null);
    try {
      setOptions(
        await request<TrackerStatus[]>({ type: "tracker.statuses", tracker, issueId: issue.id }),
      );
    } catch (e) {
      setOptionsError(errText(e));
    }
  };

  const move = async (to: TrackerStatus) => {
    setBusy(true);
    try {
      const next = await request<TrackerIssue>({
        type: "tracker.setStatus",
        tracker,
        issueId: issue.id,
        statusId: to.id,
      });
      onChanged(next);
      toast.success(`${issue.key} moved to ${next.status.name}`);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex items-start gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <a
          href={issue.url}
          target="_blank"
          rel="noreferrer"
          className="line-clamp-2 text-[13px] font-medium leading-snug hover:underline"
        >
          {issue.title || "Untitled"}
        </a>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
          <span className="font-mono">{issue.key}</span>
          {issue.project && <span className="max-w-[12rem] truncate">{issue.project}</span>}
          {issue.priority && <span>{issue.priority}</span>}
          {issue.updatedAt && <span>updated {ago(issue.updatedAt)}</span>}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <DropdownMenu onOpenChange={(o) => o && void loadOptions()}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="xs"
              disabled={busy}
              className="max-w-[11rem] border-transparent"
              style={{
                background: `color-mix(in srgb, ${GROUP_COLOR[issue.status.group]} 14%, transparent)`,
                color: `color-mix(in srgb, ${GROUP_COLOR[issue.status.group]} 75%, var(--foreground))`,
              }}
            >
              {busy ? <Spinner className="size-3" /> : <StatusDot status={issue.status} />}
              <span className="truncate">{issue.status.name}</span>
              <ChevronDownIcon className="opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            {optionsError ? (
              <p className="max-w-60 px-2 py-1.5 text-xs text-destructive">{optionsError}</p>
            ) : !options ? (
              <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
                <Spinner className="size-3" /> Loading…
              </div>
            ) : options.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">No moves available.</p>
            ) : (
              options.map((s) => {
                const current = s.name === issue.status.name;
                return (
                  <DropdownMenuItem
                    key={s.id}
                    disabled={current}
                    onSelect={() => void move(s)}
                    className="gap-2"
                  >
                    <StatusDot status={s} />
                    <span className="flex-1">{s.name}</span>
                    {current && <CheckIcon className="size-3.5" />}
                  </DropdownMenuItem>
                );
              })
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            prefillComposer(`Work on ${issue.key}: ${issue.title || "Untitled"} (${issue.url})`);
            onWork();
          }}
        >
          Work on it
        </Button>
        <a
          href={issue.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${issue.key} in ${LABEL[tracker]}`}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ExternalLinkIcon className="size-3.5" />
        </a>
      </div>
    </li>
  );
}
