import type { Project, Thread, ThreadSearchHit } from "@rigcode/contracts";
import {
  Archive,
  ArchiveRestore,
  Bot,
  Boxes,
  ChartColumn,
  ChevronRight,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Gauge,
  GitBranch,
  Layers,
  MoreHorizontal,
  FilePlus2,
  MoreVertical,
  ChevronLeft,
  PanelTopOpen,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useNarrow } from "@/lib/narrow";
import { cn } from "@/lib/utils";
import { request, run } from "../lib/connection";
import { createThread } from "../lib/providers";
import {
  clampSidebarWidth,
  readSidebarOpen,
  readSidebarWidth,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SIDEBAR_TOGGLE_EVENT,
  writeSidebarOpen,
  writeSidebarWidth,
} from "../lib/sidebar-layout";
import { desktop } from "../lib/desktop";
import { popOutThread } from "../lib/pop-out";
import { selectThread, set, showToast, useRig } from "../store";
import { AddProject } from "./AddProject";
import { confirmAction } from "./confirm";
import { IconButton } from "./IconButton";
import { ProviderIcon } from "./ProviderIcon";
import { ProjectRenameInput, RenameInput } from "./RenameInput";
import { UpdateCard } from "./UpdateCard";
import { BetaBadge } from "./BetaBadge";
import { addThreadToGroup, ThreadGroupsSection } from "./ThreadGroupsSection";
import { Wordmark } from "./Wordmark";

/** Wide enough on macOS that the border toggle clears the traffic lights. */
const SIDEBAR_COLLAPSED = desktop?.platform === "darwin" ? 84 : 48;

/** Keep enough room for the main pane; otherwise honor the preferred pixel width. */
function fitSidebarWidth(
  preferred: number,
  viewport = typeof window !== "undefined" ? window.innerWidth : preferred,
) {
  const room = Math.max(SIDEBAR_MIN, viewport - 360);
  return clampSidebarWidth(Math.min(preferred, room));
}

/** Collapsible + drag-resizable shell around the sidebar. */
/** Phone-width layout (the phone app, or a narrow window): the sidebar slides in over the content. */
function NarrowSidebar() {
  const open = useRig((s) => s.drawerOpen);
  const close = () => set({ drawerOpen: false });
  useEffect(() => {
    const onToggle = () => set((s) => ({ drawerOpen: !s.drawerOpen }));
    window.addEventListener(SIDEBAR_TOGGLE_EVENT, onToggle);
    return () => window.removeEventListener(SIDEBAR_TOGGLE_EVENT, onToggle);
  }, []);
  return (
    <>
      <div
        aria-hidden
        onClick={close}
        className={cn(
          "fixed inset-0 z-40 bg-black/50 transition-opacity duration-200",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <div
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[85vw] max-w-[320px] border-r bg-sidebar transition-transform duration-200 ease-out",
          open ? "translate-x-0 shadow-2xl" : "-translate-x-full",
        )}
        aria-hidden={!open}
      >
        <Sidebar />
      </div>
    </>
  );
}

export function SidebarFrame() {
  const narrow = useNarrow();
  if (narrow) return <NarrowSidebar />;
  return <WideSidebarFrame />;
}

function WideSidebarFrame() {
  const [open, setOpen] = useState(() => readSidebarOpen());
  // Preferred width is what the user chose / default; displayed width may temporarily fit the window.
  const preferredRef = useRef(readSidebarWidth());
  const [width, setWidth] = useState(() => fitSidebarWidth(preferredRef.current));
  const [resizing, setResizing] = useState(false);
  const dragging = useRef(false);

  const applyPreferred = (preferred: number, persist: boolean) => {
    const nextPreferred = clampSidebarWidth(preferred);
    preferredRef.current = nextPreferred;
    setWidth(fitSidebarWidth(nextPreferred));
    if (persist) writeSidebarWidth(nextPreferred);
  };

  useEffect(() => {
    writeSidebarOpen(open);
  }, [open]);

  useEffect(() => {
    const onToggle = () => setOpen((v) => !v);
    window.addEventListener(SIDEBAR_TOGGLE_EVENT, onToggle);
    return () => window.removeEventListener(SIDEBAR_TOGGLE_EVENT, onToggle);
  }, []);

  // Re-fit from the preferred width when the window size changes (don't lock in the shrunk size).
  useEffect(() => {
    const onResize = () => setWidth(fitSidebarWidth(preferredRef.current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragging.current) return;
      applyPreferred(e.clientX, false);
    };
    const onUp = () => {
      if (!dragging.current) return;
      dragging.current = false;
      setResizing(false);
      document.body.classList.remove("select-none", "cursor-col-resize");
      writeSidebarWidth(preferredRef.current);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragging.current = true;
    setResizing(true);
    document.body.classList.add("select-none", "cursor-col-resize");
  };

  const displayWidth = open ? width : SIDEBAR_COLLAPSED;

  return (
    <div
      className={cn(
        "relative h-full min-h-0 shrink-0",
        !resizing && "transition-[width] duration-200 ease-out",
      )}
      style={{ width: displayWidth }}
    >
      <div className="flex h-full min-h-0 w-full overflow-hidden border-r bg-sidebar text-sidebar-foreground">
        <div
          className={cn(
            "flex h-full min-w-0 flex-col",
            open ? "w-full opacity-100" : "pointer-events-none absolute inset-0 w-full opacity-0",
            !resizing && "transition-opacity duration-200 ease-out",
          )}
          style={open ? undefined : { width }}
          aria-hidden={!open}
        >
          <Sidebar />
        </div>

        <div
          className={cn(
            "flex h-full shrink-0 flex-col items-center gap-1 bg-sidebar py-2",
            open ? "pointer-events-none absolute inset-y-0 left-0 w-12 opacity-0" : "w-full opacity-100",
            !resizing && "transition-opacity duration-200 ease-out",
          )}
          aria-hidden={open}
        >
          {/* Drag strip under the traffic lights; mark + actions share the centered column. */}
          <div className="titlebar h-[52px] w-full shrink-0" />
          <div className="flex size-7 items-center justify-center" aria-hidden>
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-5 opacity-80" />
          </div>
          <IconButton
            label="Add project"
            onClick={() => setOpen(true)}
            side="right"
            className="text-muted-foreground"
          >
            <FolderPlus className="size-[18px]" />
          </IconButton>
          <div className="mt-auto flex flex-col items-center gap-1 pb-1">
            <IconButton label="Agents (⌘⇧A)" side="right" onClick={() => set({ view: "agents" })}>
              <Bot className="size-4" />
            </IconButton>
            <IconButton label="Usage (⌘U)" side="right" onClick={() => set({ view: "usage" })}>
              <ChartColumn className="size-4" />
            </IconButton>
            <IconButton label="Local models" side="right" onClick={() => set({ view: "models" })}>
              <Boxes className="size-4" />
            </IconButton>
            <IconButton label="Activity" side="right" onClick={() => set({ view: "activity" })}>
              <Gauge className="size-4" />
            </IconButton>
            <IconButton label="Settings (⌘,)" side="right" onClick={() => set({ view: "settings" })}>
              <Settings className="size-4" />
            </IconButton>
          </div>
        </div>

        {open && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={SIDEBAR_MIN}
            aria-valuemax={SIDEBAR_MAX}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={startResize}
            onDoubleClick={() => applyPreferred(SIDEBAR_DEFAULT, true)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              applyPreferred(preferredRef.current + (e.key === "ArrowRight" ? 16 : -16), true);
            }}
            // Start below the titlebar so this strip doesn't eat sidebar-toggle clicks.
            className="group/resize absolute top-[52px] bottom-0 -right-1 z-20 w-2 cursor-col-resize touch-none"
          >
            <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover/resize:bg-blue-500/50 group-focus-visible/resize:bg-blue-500/60 group-active/resize:bg-blue-500/70" />
          </div>
        )}
      </div>

      {/* On the sidebar border, vertically centered in the 52px titlebar. Real 32px hit box
          (not a ::before) so Electron's titlebar drag region can't steal half the click. */}
      <button
        type="button"
        aria-label={open ? "Hide sidebar (⌘B)" : "Show sidebar (⌘B)"}
        title={open ? "Hide sidebar (⌘B)" : "Show sidebar (⌘B)"}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "sidebar-toggle absolute top-[10px] right-0 z-50 flex size-8 translate-x-1/2 items-center justify-center",
          "outline-none hover:[&>span]:bg-sidebar-accent hover:[&>span]:text-foreground",
          "focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-ring/50",
        )}
      >
        <span className="pointer-events-none flex size-6 items-center justify-center rounded-full border border-sidebar-border bg-sidebar text-muted-foreground transition-colors">
          {open ? (
            <ChevronLeft className="size-3.5" strokeWidth={1.75} />
          ) : (
            <ChevronRight className="size-3.5" strokeWidth={1.75} />
          )}
        </span>
      </button>
    </div>
  );
}

export function Sidebar() {
  const projects = useRig((s) => s.projects);
  const threads = useRig((s) => s.threads);
  const threadGroups = useRig((s) => s.threadGroups);
  const selectedGroupId = useRig((s) => s.selectedGroupId);
  const view = useRig((s) => s.view);
  const providers = useRig((s) => s.providers);
  const notReady = providers.filter((p) => p.supported && !p.ready).length;
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const activeGroup = selectedGroupId
    ? threadGroups.find((g) => g.id === selectedGroupId)
    : null;
  const groupHasVisibleThreads =
    !activeGroup ||
    activeGroup.threadIds.some((id) => {
      const t = threads[id];
      return !!t && !t.archivedAt;
    });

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
    <aside className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground">
      <div className="titlebar titlebar-mac-inset flex h-[52px] shrink-0 items-center gap-2 px-2 sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-foreground">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-5 shrink-0" />
          <span className="flex min-w-0 items-baseline gap-1.5">
            <Wordmark className="h-2.5 min-w-0" />
            <BetaBadge />
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1 px-2 pb-2">
        <InputGroup
          className={cn(
            "h-8 min-w-0 flex-1 border-transparent bg-transparent text-[13px] shadow-none ring-0",
            "dark:bg-transparent!",
            "hover:bg-sidebar-accent! dark:hover:bg-sidebar-accent!",
            "focus-within:bg-sidebar-accent! dark:focus-within:bg-sidebar-accent!",
            "focus-within:ring-0!",
            "has-[[data-slot=input-group-control]:focus-visible]:border-transparent!",
            "has-[[data-slot=input-group-control]:focus-visible]:bg-sidebar-accent!",
            "has-[[data-slot=input-group-control]:focus-visible]:ring-0!",
          )}
        >
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                if (adding) {
                  setAdding(false);
                  return;
                }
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
              <Kbd className="opacity-0 transition-opacity group-hover/input-group:opacity-100 group-focus-within/input-group:opacity-100">
                ⌘K
              </Kbd>
            )}
          </InputGroupAddon>
        </InputGroup>
        <IconButton
          label={adding ? "Close" : "Add project"}
          onClick={() => setAdding((v) => !v)}
          className="size-8 shrink-0 text-muted-foreground"
        >
          {adding ? <X className="size-4" /> : <FolderPlus className="size-[18px]" />}
        </IconButton>
      </div>
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
          adding ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
        aria-hidden={!adding}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            className={cn(
              "px-3 pb-3 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
              adding
                ? "translate-y-0 opacity-100"
                : "pointer-events-none -translate-y-1 opacity-0",
            )}
          >
            <AddProject autoFocus={adding} onDone={() => setAdding(false)} />
          </div>
        </div>
      </div>
      <div className="rig-scroll min-h-0 min-w-0 flex-1">
        <nav className="min-w-0 px-2 pt-1 pb-4">
          {!query.trim() && <ThreadGroupsSection />}
          {query.trim() ? (
            <SearchResults query={query.trim()} onPick={() => setQuery("")} />
          ) : activeGroup && !groupHasVisibleThreads ? (
            <p className="px-2.5 py-3 text-[13px] text-muted-foreground">
              No threads in “{activeGroup.name}”. Use a thread’s menu → Add to group.
            </p>
          ) : (
            sortedProjects.map((p) => <ProjectGroup key={p.id} project={p} />)
          )}
        </nav>
      </div>
      <div className="space-y-1 border-t p-2">
        <Button
          variant="ghost"
          onClick={() => set({ view: "agents" })}
          title="Agents (⌘⇧A)"
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "agents" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <Bot /> Agents
          <span className="ml-auto flex items-center gap-2">
            {notReady > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="size-1.5 rounded-full bg-amber-400" />
                </TooltipTrigger>
                <TooltipContent side="right">An agent needs setup</TooltipContent>
              </Tooltip>
            )}
            <Kbd className="opacity-50">⌘⇧A</Kbd>
          </span>
        </Button>
        <Button
          variant="ghost"
          onClick={() => set({ view: "sync" })}
          title="Sync (⌘⇧S)"
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "sync" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <FolderSync /> Sync
          <Kbd className="ml-auto opacity-50">⌘⇧S</Kbd>
        </Button>
        <Button
          variant="ghost"
          onClick={() => set({ view: "usage" })}
          title="Usage (⌘U)"
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "usage" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <ChartColumn /> Usage
          <Kbd className="ml-auto opacity-50">⌘U</Kbd>
        </Button>
        <Button
          variant="ghost"
          onClick={() => set({ view: "models" })}
          title="Free models that run on this computer"
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "models" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <Boxes /> Local models
        </Button>
        <Button
          variant="ghost"
          onClick={() => set({ view: "activity" })}
          title="CPU, memory and busy apps"
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "activity" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <Gauge /> Activity
        </Button>
        <Button
          variant="ghost"
          onClick={() => set({ view: "settings" })}
          title="Settings (⌘,)"
          className={cn(
            "w-full justify-start px-2.5 text-[13px] font-medium text-muted-foreground",
            view === "settings" && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <Settings /> Settings
          <Kbd className="ml-auto opacity-50">⌘,</Kbd>
        </Button>
        <UpdateCard />
      </div>
    </aside>
  );
}

function RenameProjectSubmenu({
  project,
  onDone,
}: {
  project: Project;
  onDone?: () => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="py-2">
        <Pencil /> Rename project
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-56 p-2" sideOffset={8}>
        <p className="mb-1.5 px-0.5 text-xs text-muted-foreground">Project name</p>
        <ProjectRenameInput
          project={project}
          onDone={() => onDone?.()}
          className="h-8 w-full text-sm"
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function ProjectGroup({ project: p }: { project: Project }) {
  const threads = useRig((s) => s.threads);
  const providers = useRig((s) => s.providers);
  const selectedGroupId = useRig((s) => s.selectedGroupId);
  const threadGroups = useRig((s) => s.threadGroups);
  const groupFilter = selectedGroupId
    ? new Set(threadGroups.find((g) => g.id === selectedGroupId)?.threadIds ?? [])
    : null;
  const all = Object.values(threads)
    .filter((t) => t.projectId === p.id)
    .filter((t) => !groupFilter || groupFilter.has(t.id))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const list = all.filter((t) => !t.archivedAt);
  const archived = all.filter((t) => t.archivedAt);

  // Hide empty projects while a group filter is active.
  if (groupFilter && list.length === 0 && archived.length === 0) return null;

  const newThread = async () => {
    const t = await createThread(p.id, providers);
    if (t) selectThread(t.id);
  };

  const reveal = async () => {
    try {
      await request({ type: "project.reveal", projectId: p.id });
    } catch (err) {
      showToast((err as Error).message);
    }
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
    <div className="mb-2">
      <ProjectHeader
        project={p}
        onNewThread={newThread}
        onReveal={() => void reveal()}
        onRemove={() => void remove()}
      />
      {list.map((t) => (
        <ThreadRow
          key={t.id}
          thread={t}
          project={p}
          onNewThread={newThread}
          onRevealProject={() => void reveal()}
        />
      ))}
      {list.length === 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={newThread}
          className="w-full justify-start gap-2 px-2.5 text-[13px] text-muted-foreground"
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
              <ThreadRow
                key={t.id}
                thread={t}
                project={p}
                onNewThread={newThread}
                onRevealProject={() => void reveal()}
              />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

/** Compact “last used” for the right side of a thread row. */
function relativeTime(ms: number): string {
  if (!ms) return "";
  const sec = Math.round((Date.now() - ms) / 1000);
  if (sec < 60) return "now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 48) return `${hr}h`;
  const day = Math.round(hr / 24);
  if (day < 14) return `${day}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function ThreadLastUsed({ at, className }: { at: number; className?: string }) {
  if (!at) return null;
  const label = relativeTime(at);
  if (!label) return null;
  return (
    <span
      className={cn(
        "max-w-full truncate text-2xs font-normal tabular-nums text-muted-foreground",
        className,
      )}
      title={`Last used ${new Date(at).toLocaleString()}`}
    >
      {label}
    </span>
  );
}

function ProjectHeader({
  project,
  onNewThread,
  onReveal,
  onRemove,
}: {
  project: Project;
  onNewThread: () => void;
  onReveal: () => void;
  onRemove: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="group/project flex h-7 items-center gap-0.5 pr-1 pl-2.5">
      <span
        className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground"
        title={project.path}
      >
        {project.name}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="New thread"
        title="New thread"
        onClick={onNewThread}
        className="text-muted-foreground opacity-0 group-hover/project:opacity-100 focus-visible:opacity-100"
      >
        <Plus />
      </Button>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Project actions"
            className="text-muted-foreground opacity-0 group-hover/project:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44 gap-0.5 p-1.5">
          <RenameProjectSubmenu project={project} onDone={() => setMenuOpen(false)} />
          <DropdownMenuItem className="py-2" onSelect={onReveal}>
            <FolderOpen /> Open in Finder
          </DropdownMenuItem>
          <DropdownMenuSeparator className="my-1.5" />
          <DropdownMenuItem className="py-2" variant="destructive" onSelect={onRemove}>
            <FolderMinus /> Remove from Rig
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function ThreadRow({
  thread: t,
  project,
  subtitle,
  onNewThread,
  onRevealProject,
  onSelect,
}: {
  thread: Thread;
  project?: Project;
  /** Second line, e.g. the matched text in search results. */
  subtitle?: string;
  onNewThread: () => void;
  onRevealProject?: () => void;
  /** Override click (e.g. search hit → jump to message). */
  onSelect?: () => void;
}) {
  const selected = useRig((s) => s.view === "thread" && s.selectedThreadId === t.id);
  const providerName = useRig((s) => s.providers.find((p) => p.id === t.provider)?.name);
  const threadGroups = useRig((s) => s.threadGroups);
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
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

  useEffect(() => {
    if (!selected) return;
    const id = requestAnimationFrame(() => {
      document
        .querySelector(`[data-thread-id="${t.id}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [selected, t.id]);

  return (
    <div
      data-thread-id={t.id}
      className={cn(
        "group/row flex w-full min-w-0 max-w-full items-center overflow-hidden rounded-lg text-[13px] font-medium transition-colors",
        selected
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        subtitle ? "h-11" : "h-9",
        archived && "opacity-60",
      )}
    >
      {editing ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2">
          <ProviderIcon id={t.provider} size={16} title={providerName ?? t.provider} />
          <RenameInput thread={t} onDone={() => setEditing(false)} className="h-6 min-w-0 flex-1" />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (onSelect ? onSelect() : selectThread(t.id))}
          onDoubleClick={() => setEditing(true)}
          className="flex h-full min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-lg px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="relative shrink-0">
            <ProviderIcon id={t.provider} size={16} title={providerName ?? t.provider} />
            {running && (
              <span className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-emerald-400 ring-2 ring-sidebar" />
            )}
          </span>
          <span className="min-w-0 flex-1 overflow-hidden">
            <span className="block truncate text-sm font-medium leading-tight">{t.title}</span>
            {subtitle && (
              <span className="block truncate text-2xs font-normal text-muted-foreground leading-tight">
                {subtitle}
              </span>
            )}
          </span>
          {t.worktree && (
            <GitBranch
              aria-label={`Worktree: ${t.worktree.branch}`}
              className="size-3 shrink-0 text-violet-300/80"
            />
          )}
        </button>
      )}
      {!editing && (
        <div className="relative mr-1 grid max-w-[3.5rem] shrink-0 place-items-center justify-self-end">
          {t.updatedAt > 0 && (
            <ThreadLastUsed
              at={t.updatedAt}
              className="col-start-1 row-start-1 max-w-[3.5rem] px-0.5 transition-opacity duration-150 group-hover/row:pointer-events-none group-hover/row:opacity-0 group-has-[[data-state=open]]/row:pointer-events-none group-has-[[data-state=open]]/row:opacity-0"
            />
          )}
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Thread actions"
                className="col-start-1 row-start-1 opacity-0 transition-opacity duration-150 hover:bg-sidebar-accent group-hover/row:opacity-100 data-[state=open]:bg-sidebar-accent data-[state=open]:opacity-100"
              >
                <MoreVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="flex w-44 max-w-[min(11rem,calc(100vw-1.5rem))] flex-col gap-0.5 p-1.5"
            >
              <DropdownMenuItem className="py-2" onSelect={onNewThread}>
                <FilePlus2 /> Add thread
              </DropdownMenuItem>
              {project && (
                <RenameProjectSubmenu project={project} onDone={() => setMenuOpen(false)} />
              )}
              {onRevealProject && (
                <DropdownMenuItem className="py-2" onSelect={onRevealProject}>
                  <FolderOpen /> Open in Finder
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className="py-2"
                disabled={!archived && running}
                title={!archived && running ? "Stop the agent to archive" : undefined}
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
                    <Archive /> Archive
                  </>
                )}
              </DropdownMenuItem>
              {threadGroups.length > 0 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="py-2">
                    <Layers /> Add to group
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="min-w-40 p-1.5" sideOffset={8}>
                    {threadGroups.map((g) => {
                      const inGroup = g.threadIds.includes(t.id);
                      return (
                        <DropdownMenuItem
                          key={g.id}
                          className="py-2"
                          disabled={inGroup}
                          onSelect={() => {
                            void addThreadToGroup(g.id, t.id).catch((err) =>
                              showToast((err as Error).message),
                            );
                          }}
                        >
                          <span className="truncate">{g.name}</span>
                          {inGroup && (
                            <span className="ml-auto text-2xs text-muted-foreground">added</span>
                          )}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuItem
                className="py-2"
                onSelect={() => {
                  void popOutThread({ threadId: t.id });
                }}
              >
                <PanelTopOpen /> Pop out
                {!desktop?.popOut && (
                  <span className="ml-auto text-2xs text-muted-foreground">desktop</span>
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="my-1.5" />
              <DropdownMenuItem className="py-2" variant="destructive" onSelect={remove}>
                <Trash2 /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}

/** Title matches (instant) followed by message matches from the server (debounced). */
function SearchResults({ query, onPick }: { query: string; onPick: () => void }) {
  const threads = useRig((s) => s.threads);
  const projects = useRig((s) => s.projects);
  const providers = useRig((s) => s.providers);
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
    <div>
      {rows.map(({ thread: t, hit }) => {
        const project = projects[t.projectId];
        const projectName = project?.name ?? "…";
        const subtitle = hit?.snippet ? `${projectName} · ${hit.snippet}` : projectName;
        return (
          <ThreadRow
            key={t.id}
            thread={t}
            subtitle={subtitle}
            onSelect={() => {
              selectThread(t.id, hit?.seq);
              onPick();
            }}
            onNewThread={async () => {
              if (!project) return;
              const created = await createThread(project.id, providers);
              if (created) {
                selectThread(created.id);
                onPick();
              }
            }}
          />
        );
      })}
      {hits === null && (
        <p className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
          <Spinner className="size-3" /> Searching messages…
        </p>
      )}
    </div>
  );
}
