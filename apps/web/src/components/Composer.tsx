import {
  IMAGE_TYPES,
  type ImageUpload,
  MAX_IMAGE_BYTES,
  MAX_IMAGES,
  type Thread,
  type ThreadEvent,
} from "@rigcode/contracts";
import { ArrowUp, File, ImagePlus, ListPlus, Slash, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import { request, run } from "../lib/connection";
import { createThread } from "../lib/providers";
import { get, type Queued, selectThread, set, showToast, useRig } from "../store";
import { PlanPanel } from "./PlanPanel";
import { ProviderIcon } from "./ProviderIcon";

const NO_QUEUE: Queued[] = [];

/** Reads a picked, pasted or dropped file as an upload, or explains why it can't be sent. */
function readImage(file: File): Promise<ImageUpload> {
  return new Promise((resolve, reject) => {
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type))
      return reject(new Error(`${file.name || "That file"} isn't a PNG, JPEG, GIF or WebP image`));
    if (file.size > MAX_IMAGE_BYTES) return reject(new Error(`${file.name} is larger than 10 MB`));
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        name: file.name || "Pasted image",
        mediaType: file.type as ImageUpload["mediaType"],
        data: String(reader.result).replace(/^data:[^,]*,/, ""),
      });
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const imageUrl = (u: { mediaType: string; data: string }) =>
  `data:${u.mediaType};base64,${u.data}`;

async function sendMessage(threadId: string, item: { text: string; images: ImageUpload[] }) {
  try {
    await request({
      type: "turn.send",
      threadId,
      text: item.text,
      ...(item.images.length ? { images: item.images } : {}),
    });
    return true;
  } catch (err) {
    showToast((err as Error).message);
    return false;
  }
}

type Suggestion = { id: string; label: string; detail?: string; apply: () => void };

/** Rig's own commands, run here instead of being sent. */
function builtins(thread: Thread, clear: () => void): Suggestion[] {
  return [
    {
      id: "/new",
      label: "/new",
      detail: "Start a new thread in this project",
      apply: () => {
        clear();
        void createThread(thread.projectId, get().providers).then((t) => t && selectThread(t.id));
      },
    },
    {
      id: "/auto",
      label: "/auto",
      detail: "Let the agent edit and run commands without asking",
      apply: () => {
        clear();
        void run({ type: "thread.setMode", threadId: thread.id, mode: "auto" });
      },
    },
    {
      id: "/ask",
      label: "/ask",
      detail: "Ask before edits and commands",
      apply: () => {
        clear();
        void run({ type: "thread.setMode", threadId: thread.id, mode: "ask" });
      },
    },
  ];
}

/** The token being typed at the caret: "@src/ma" for mentions, "/rev" for a leading command. */
function activeToken(text: string, caret: number) {
  const before = text.slice(0, caret);
  const mention = /(^|\s)@([^\s@]*)$/.exec(before);
  if (mention)
    return {
      kind: "mention" as const,
      query: mention[2] ?? "",
      start: caret - (mention[2]?.length ?? 0) - 1,
    };
  const command = /^\/(\S*)$/.exec(before);
  if (command) return { kind: "command" as const, query: command[1] ?? "", start: 0 };
  return null;
}

export function Composer(props: { thread: Thread; agent: string; events: ThreadEvent[] }) {
  const { thread, agent, events } = props;
  const [text, setText] = useState("");
  const [images, setImages] = useState<ImageUpload[]>([]);
  const [caret, setCaret] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const [highlight, setHighlight] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const connected = useRig((s) => s.status === "connected");
  const queue = useRig((s) => s.queued[thread.id] ?? NO_QUEUE);
  const running = thread.status === "running";
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const clear = () => {
    setText("");
    setImages([]);
  };

  const addFiles = async (list: Iterable<File>) => {
    const room = MAX_IMAGES - images.length;
    const picked = [...list].slice(0, Math.max(0, room));
    if (!picked.length && room <= 0) return showToast(`Up to ${MAX_IMAGES} images per message`);
    const results = await Promise.allSettled(picked.map(readImage));
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const failed = results.find((r) => r.status === "rejected");
    if (failed) showToast((failed as PromiseRejectedResult).reason.message);
    if (ok.length) setImages((cur) => [...cur, ...ok].slice(0, MAX_IMAGES));
  };

  // ----- @-mentions and slash commands -----
  const token = activeToken(text, caret);
  const tokenKey = token ? `${token.kind}:${token.start}` : null;
  const open = token !== null && tokenKey !== dismissed;

  useEffect(() => {
    if (token?.kind !== "mention") return;
    let stale = false;
    const t = setTimeout(() => {
      void request<string[]>({
        type: "project.files",
        projectId: thread.projectId,
        threadId: thread.worktree ? thread.id : undefined,
        query: token.query,
      })
        .then((r) => !stale && setFiles(r))
        .catch(() => !stale && setFiles([]));
    }, 60);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [token?.kind, token?.query, thread.projectId, thread.id, thread.worktree]);

  // The agent's own commands, from the last session it reported.
  const agentCommands = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e?.type === "session.init" && e.commands?.length) return e.commands;
    }
    return [];
  }, [events]);

  const replaceToken = (insert: string) => {
    if (!token) return;
    const next = text.slice(0, token.start) + insert + text.slice(caret);
    const at = token.start + insert.length;
    setText(next);
    setCaret(at);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(at, at);
    });
  };

  const suggestions = ((): Suggestion[] => {
    if (!token) return [];
    const q = token.query.toLowerCase();
    if (token.kind === "mention")
      return files.map((f) => ({
        id: f,
        label: f.split("/").pop() ?? f,
        detail: f,
        apply: () => replaceToken(`@${f} `),
      }));
    const own = builtins(thread, clear);
    const ownIds = new Set(own.map((c) => c.id));
    const theirs = agentCommands
      .map((c) => `/${c.replace(/^\//, "")}`)
      .filter((c) => !ownIds.has(c))
      .map((c) => ({ id: c, label: c, detail: agent, apply: () => replaceToken(`${c} `) }));
    return [...own, ...theirs].filter((s) => s.id.slice(1).toLowerCase().includes(q)).slice(0, 50);
  })();
  const active = Math.min(highlight, Math.max(0, suggestions.length - 1));

  // ----- Sending and the queue -----

  const submit = async () => {
    const value = text.trim();
    if ((!value && !images.length) || !connected) return;
    const item = { id: crypto.randomUUID(), text: value, images };
    clear();
    if (running || queue.length) {
      set((s) => ({
        queued: { ...s.queued, [thread.id]: [...(s.queued[thread.id] ?? []), item] },
      }));
      return;
    }
    if (!(await sendMessage(thread.id, item))) {
      setText(value); // give it back so nothing is lost
      setImages(item.images);
    }
  };

  // Queued messages go out one at a time as soon as the agent is free.
  const sending = useRef(false);
  useEffect(() => {
    const next = queue[0];
    if (running || !connected || !next || sending.current) return;
    sending.current = true;
    void sendMessage(thread.id, next).then((ok) => {
      sending.current = false;
      if (ok)
        set((s) => ({
          queued: { ...s.queued, [thread.id]: (s.queued[thread.id] ?? []).slice(1) },
        }));
    });
  }, [running, connected, queue, thread.id]);

  const unqueue = (id: string) =>
    set((s) => ({
      queued: { ...s.queued, [thread.id]: (s.queued[thread.id] ?? []).filter((q) => q.id !== id) },
    }));

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (open && suggestions.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setHighlight((active + step + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        suggestions[active]?.apply();
        return;
      }
    }
    if (open && e.key === "Escape") {
      e.preventDefault();
      setDismissed(tokenKey);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const empty = !text.trim() && !images.length;

  return (
    <div className="px-5 pt-2 pb-4">
      <PlanPanel events={events} running={running} />
      <div className="relative mx-auto max-w-3xl">
        {open && suggestions.length > 0 && (
          <div className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-y-auto rounded-xl border bg-popover p-1 shadow-lg">
            {suggestions.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => s.apply()}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs",
                  i === active && "bg-accent text-accent-foreground",
                )}
              >
                {token?.kind === "mention" ? (
                  <File className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Slash className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="shrink-0 font-medium">{s.label}</span>
                {s.detail && <span className="truncate text-muted-foreground">{s.detail}</span>}
              </button>
            ))}
          </div>
        )}

        {queue.length > 0 && (
          <div className="mb-2 space-y-1">
            {queue.map((q, i) => (
              <div
                key={q.id}
                className="flex items-center gap-2 rounded-lg border border-dashed bg-card/50 px-2.5 py-1.5 text-xs text-muted-foreground"
              >
                <ListPlus className="size-3.5 shrink-0" />
                <span className="shrink-0">{i === 0 ? "Next" : `Then`}</span>
                <span className="truncate text-foreground/80">
                  {q.text || `${q.images.length} image${q.images.length === 1 ? "" : "s"}`}
                </span>
                {q.images.length > 0 && q.text && (
                  <span className="shrink-0">
                    +{q.images.length} image{q.images.length === 1 ? "" : "s"}
                  </span>
                )}
                <button
                  type="button"
                  aria-label="Remove from queue"
                  onClick={() => unqueue(q.id)}
                  className="ml-auto rounded p-0.5 hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <InputGroup
          onDragOver={(e) => {
            if (![...e.dataTransfer.items].some((i) => i.kind === "file")) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDragging(false);
            void addFiles(e.dataTransfer.files);
          }}
          className={cn(
            "rounded-xl bg-card shadow-sm dark:bg-card",
            dragging && "ring-2 ring-ring/60",
          )}
        >
          {images.length > 0 && (
            <InputGroupAddon align="block-start" className="flex-wrap gap-2">
              {images.map((img, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: two pastes can share a name
                <div key={`${img.name}-${i}`} className="group/img relative">
                  <img
                    src={imageUrl(img)}
                    alt={img.name}
                    className="size-14 rounded-lg border object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${img.name}`}
                    onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))}
                    className="absolute -top-1.5 -right-1.5 rounded-full border bg-popover p-0.5 text-muted-foreground opacity-0 shadow group-hover/img:opacity-100 hover:text-foreground focus-visible:opacity-100"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              ))}
            </InputGroupAddon>
          )}
          <InputGroupTextarea
            ref={input}
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart);
              setHighlight(0);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              const pasted = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
              if (!pasted.length) return;
              e.preventDefault();
              void addFiles(pasted);
            }}
            placeholder={
              running
                ? `Queue a message for when ${agent} is done`
                : `Ask ${agent} anything. @ to mention a file, / for commands`
            }
            className="field-sizing-content max-h-60 min-h-16 text-sm"
          />
          <InputGroupAddon align="block-end" className="justify-between">
            <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
              <ProviderIcon id={thread.provider} size={12} />
              {running ? `${agent} is replying. Stop interrupts it.` : "Enter to send"}
            </span>
            <span className="flex items-center gap-1">
              <input
                ref={picker}
                type="file"
                accept={IMAGE_TYPES.join(",")}
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) void addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <InputGroupButton
                size="icon-sm"
                aria-label="Attach images"
                title="Attach images"
                onClick={() => picker.current?.click()}
              >
                <ImagePlus />
              </InputGroupButton>
              {running && empty ? (
                <InputGroupButton
                  variant="secondary"
                  size="icon-sm"
                  aria-label="Stop"
                  onClick={() => run({ type: "turn.interrupt", threadId: thread.id })}
                >
                  <Square fill="currentColor" />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  variant="default"
                  size="icon-sm"
                  aria-label={running ? "Queue" : "Send"}
                  title={running ? "Send when the agent is done" : undefined}
                  disabled={empty || !connected}
                  onClick={() => void submit()}
                >
                  {running ? <ListPlus /> : <ArrowUp />}
                </InputGroupButton>
              )}
            </span>
          </InputGroupAddon>
        </InputGroup>
      </div>
    </div>
  );
}
