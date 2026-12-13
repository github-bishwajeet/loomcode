import type { Project, Thread } from "@rigcode/contracts";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { run } from "../lib/connection";

/** Inline title editor: Enter or leaving the field saves, Escape cancels. */
export function RenameInput({
  thread,
  onDone,
  className,
}: {
  thread: Thread;
  onDone: () => void;
  className?: string;
}) {
  const [value, setValue] = useState(thread.title);
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const title = value.trim();
    if (save && title && title !== thread.title)
      void run({ type: "thread.rename", threadId: thread.id, title: title.slice(0, 200) });
    onDone();
  };

  return (
    <Input
      ref={ref}
      value={value}
      maxLength={200}
      aria-label="Thread title"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
        e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()}
      className={cn("min-w-0 px-1.5 text-sm", className)}
    />
  );
}

/** Project name editor for the rename submenu (Enter saves, Escape cancels). */
export function ProjectRenameInput({
  project,
  onDone,
  className,
}: {
  project: Project;
  onDone: () => void;
  className?: string;
}) {
  const [value, setValue] = useState(project.name);
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    const id = window.setTimeout(() => {
      ref.current?.focus();
      ref.current?.select();
    }, 30);
    return () => clearTimeout(id);
  }, []);

  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const name = valueRef.current.trim();
    if (save && name && name !== project.name)
      void run({ type: "project.rename", projectId: project.id, name: name.slice(0, 200) });
    onDone();
  };

  return (
    <Input
      ref={ref}
      value={value}
      maxLength={200}
      aria-label="Project name"
      onChange={(e) => setValue(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
        e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()}
      className={cn("min-w-0 px-1.5 text-xs", className)}
    />
  );
}
