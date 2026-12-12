import type { Thread } from "@loomcode/contracts";
import { useEffect, useRef, useState } from "react";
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
    <input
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
      className={`min-w-0 rounded border border-neutral-600 bg-neutral-950 px-1 outline-none focus:border-neutral-400 ${className ?? ""}`}
    />
  );
}
