import type { Project, Thread, ThreadSearchHit } from "@rigcode/contracts";
import {
  Archive,
  ArchiveRestore,
  Bot,
  ChevronRight,
  FolderMinus,
  FolderPlus,
  GitBranch,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { request, run } from "../lib/connection";
import { createThread } from "../lib/providers";
import { selectThread, set, showToast, useRig } from "../store";
import { AddProject } from "./AddProject";
import { confirmAction } from "./confirm";
import { IconButton } from "./IconButton";
import { ProviderIcon } from "./ProviderIcon";
import { RenameInput } from "./RenameInput";
import { UpdateCard } from "./UpdateCard";
import { Wordmark } from "./Wordmark";

export function Sidebar() {
  const projects = useRig((s) => s.projects);
  const view = useRig((s) => s.view);
  const providers = useRig((s) => s.providers);
  const notReady = providers.filter((p) => p.supported && !p.ready).length;
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // ⌘K / Ctrl+K focuses search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sortedProjects = Object.values(projects).sort((a, b) => a.createdAt - b.createdAt);

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground">
      <div className="titlebar titlebar-mac-inset flex h-[52px] shrink-0 items-center justify-between px-3">
        <div className="flex items-center gap-2 text-foreground">
          <img src="/icon.svg" alt="" className="size-5" />
          <Wordmark className="h-2.5" />
        </div>
        <IconButton
          label={adding ? "Close" : "Add project"}
          onClick={() => setAdding((v) => !v)}
          className="text-muted-foreground"
        >
          {adding ? <X /> : <FolderPlus />}
        </IconButton>
      </div>
      {adding && (
        <div className="px-3 pb-3">
          <AddProject autoFocus onDone={() => setAdding(false)} />
        </div>
      )}
      <div className="px-2 pb-2">
        <InputGroup className="h-8 text-[13px]">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Search threads"
            aria-label="Search threads"
            className="text-[13px] md:text-[13px]"
          />
          <InputGroupAddon align="inline-end">
            {query ? (
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X />
              </InputGroupButton>
            ) : (
              <Kbd>⌘K</Kbd>
            )}
          </InputGroupAddon>
        </InputGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <nav className="px-2 pt-1 pb-4">
          {query.trim() ? (
            <SearchResults query={query.trim()} onPick={() => setQuery("")} />
          ) : (
            sortedProjects.map((p) => <ProjectGroup key={p.id} project={p} />)
          )}
        </nav>
      </ScrollArea>
      <div className="space-y-1 border-t p-2">
        <Button
          variant="ghost"
          onClick={() => set({ view: "agents" })}
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "agents" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <Bot /> Agents
          {notReady > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="ml-auto size-1.5 rounded-full bg-amber-400" />
              </TooltipTrigger>
              <TooltipContent side="right">An agent needs setup</TooltipContent>
            </Tooltip>
          )}
        </Button>
        <Button
          variant="ghost"
          onClick={() => set({ view: "settings" })}
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "settings" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <Settings /> Settings
        </Button>
        <UpdateCard />
      </div>
    </aside>
  );
}

function ProjectGroup({ project: p }: { project: Project }) {
  const threads = useRig((s) => s.threads);
  const providers = useRig((s) => s.providers);
  const all = Object.values(threads)
    .filter((t) => t.projectId === p.id)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const list = all.filter((t) => !t.archivedAt);
  const archived = all.filter((t) => t.archivedAt);

  const newThread = async () => {
    const t = await createThread(p.id, providers);
    if (t) selectThread(t.id);
  };

  const remove = async () => {
    const ok = await confirmAction({
      title: `Remove "${p.name}" from Rig?`,
      description: "Its threads are removed from Rig. Your files are not touched.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (ok) void run({ type: "project.remove", projectId: p.id });
  };

  return (
    <div className="mb-3">
      <div className="group flex h-7 items-center justify-between pr-1 pl-2.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="truncate text-xs font-medium text-sidebar-foreground/60">
              {p.name}
            </span>
          </TooltipTrigger>
          <TooltipContent side="right">{p.path}</TooltipContent>
        </Tooltip>
        <span className="flex opacity-0 transition-opacity group-hover:opacity-100 has-[[data-state=open]]:opacity-100">
          <IconButton label="New thread" size="icon-xs" onClick={newThread}>
            <Plus />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="Project actions">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={newThread}>
                <Plus /> New thread
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={remove}>
                <FolderMinus /> Remove from Rig
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      {list.map((t) => (
        <ThreadRow key={t.id} thread={t} />
      ))}
      {list.length === 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={newThread}
          className="w-full justify-start px-2.5 text-[13px] text-muted-foreground"
        >
          <Plus /> New thread
        </Button>
      )}
      {archived.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              className="group/arch w-full justify-start text-muted-foreground"
            >
              <ChevronRight className="transition-transform group-data-[state=open]/arch:rotate-90" />
              Archived ({archived.length})
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            {archived.map((t) => (
              <ThreadRow key={t.id} thread={t} />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

function ThreadRow({ thread: t }: { thread: Thread }) {
  const selected = useRig((s) => s.view === "thread" && s.selectedThreadId === t.id);
  const providerName = useRig((s) => s.providers.find((p) => p.id === t.provider)?.name);
  const [editing, setEditing] = useState(false);
  const archived = !!t.archivedAt;
  const running = t.status === "running";

  const remove = async () => {
    const ok = await confirmAction({
      title: `Delete "${t.title}"?`,
      description: t.worktree
        ? "Its worktree folder is removed if it has no uncommitted changes. The branch is kept."
        : "The conversation is deleted from Rig. Your files are not touched.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    const r = await run<{ note: string | null }>({ type: "thread.delete", threadId: t.id });
    if (r?.note) showToast(r.note, "info");
  };

  return (
    <div
      className={cn(
        "group flex h-8 items-center rounded-lg text-[13px] font-medium transition-colors",
        selected
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        archived && "opacity-60",
      )}
    >
      {editing ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2.5">
          <span className="size-1.5 shrink-0" />
          <RenameInput thread={t} onDone={() => setEditing(false)} className="h-6 flex-1" />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => selectThread(t.id)}
          onDoubleClick={() => setEditing(true)}
          className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              running ? "animate-pulse bg-emerald-400" : "bg-transparent",
            )}
          />
          <span className="min-w-0 flex-1 truncate">{t.title}</span>
          {t.worktree && (
            <GitBranch
              aria-label={`Worktree: ${t.worktree.branch}`}
              className="size-3 shrink-0 text-violet-300/80"
            />
          )}
          <ProviderIcon id={t.provider} size={12} title={providerName ?? t.provider} />
        </button>
      )}
      {!editing && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Thread actions"
              className="mr-0.5 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <Pencil /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!archived && running}
              onSelect={() =>
                void run({ type: "thread.setArchived", threadId: t.id, archived: !archived })
              }
            >
              {archived ? (
                <>
                  <ArchiveRestore /> Unarchive
                </>
              ) : (
                <>
                  <Archive /> {running ? "Stop the agent to archive" : "Archive"}
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={remove}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** Title matches (instant) followed by message matches from the server (debounced). */
function SearchResults({ query, onPick }: { query: string; onPick: () => void }) {
  const threads = useRig((s) => s.threads);
  const projects = useRig((s) => s.projects);
  const [hits, setHits] = useState<ThreadSearchHit[] | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setHits(null);
    const timer = setTimeout(() => {
      request<ThreadSearchHit[]>({ type: "thread.search", query: query.slice(0, 200) })
        .then((h) => mine === seq.current && setHits(h))
        .catch(() => mine === seq.current && setHits([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);

  const rows = useMemo(() => {
    const q = query.toLowerCase();
    const byTitle = Object.values(threads)
      .filter((t) => t.title.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((t) => ({ thread: t, hit: undefined as ThreadSearchHit | undefined }));
    const seen = new Set(byTitle.map((r) => r.thread.id));
    const byText = (hits ?? []).flatMap((h) => {
      const t = threads[h.threadId];
      if (!t) return [];
      // A title match also shows where the text matched.
      if (seen.has(t.id)) {
        const row = byTitle.find((r) => r.thread.id === t.id);
        if (row) row.hit = h;
        return [];
      }
      return [{ thread: t, hit: h as ThreadSearchHit | undefined }];
    });
    return [...byTitle, ...byText];
  }, [threads, hits, query]);

  if (!rows.length)
    return (
      <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
        {hits === null ? (
          <>
            <Spinner /> Searching…
          </>
        ) : (
          `No threads match "${query}".`
        )}
      </p>
    );
  return (
    <ul className="space-y-0.5">
      {rows.map(({ thread: t, hit }) => (
        <li key={t.id}>
          <button
            type="button"
            onClick={() => {
              selectThread(t.id, hit?.seq);
              onPick();
            }}
            className="w-full rounded-lg px-2.5 py-1.5 text-left outline-none hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="flex items-center gap-2 text-[13px] font-medium">
              <ProviderIcon id={t.provider} size={12} />
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              {t.archivedAt && (
                <span className="shrink-0 text-3xs text-muted-foreground">Archived</span>
              )}
            </span>
            <span className="block truncate pl-5 text-2xs text-muted-foreground">
              {projects[t.projectId]?.name}
              {hit && <> · {hit.snippet}</>}
            </span>
          </button>
        </li>
      ))}
      {hits === null && (
        <li className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
          <Spinner className="size-3" /> Searching messages…
        </li>
      )}
    </ul>
  );
}
