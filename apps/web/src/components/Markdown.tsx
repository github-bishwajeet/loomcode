import { common } from "lowlight";
import { Check, Copy } from "lucide-react";
import { memo, type ReactNode, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { LANGUAGE_ALIASES } from "../lib/highlight";

const rehypePlugins = [
  // Only blocks that name their language are colored; guessing is slow and often wrong.
  [rehypeHighlight, { languages: common, aliases: LANGUAGE_ALIASES, detect: false }],
] as never;

function CodeBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="rig-code group/code relative">
      <pre ref={ref}>{children}</pre>
      <button
        type="button"
        title="Copy"
        onClick={() => {
          void navigator.clipboard.writeText(ref.current?.textContent ?? "").then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
        className="absolute top-1.5 right-1.5 rounded-md border bg-popover p-1 text-muted-foreground opacity-0 transition-opacity group-hover/code:opacity-100 hover:text-foreground"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </div>
  );
}

const remarkPlugins = [remarkGfm];
const components = { pre: CodeBlock };

/** One stretch of markdown. Memoized, so finished blocks of a streaming reply aren't redone. */
const Block = memo(function Block({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
    >
      {text}
    </ReactMarkdown>
  );
});

/**
 * Splits markdown at blank lines that start a new top-level block: outside code fences, and not
 * before an indented line or a list item (those continue the block above). Rendering each piece
 * on its own gives the same output, but only the last piece changes while a reply streams.
 * Exported for tests.
 */
export function splitBlocks(text: string): string[] {
  const lines = text.split("\n");
  const blocks: string[] = [];
  let start = 0;
  let fence: string | null = null;
  let blank = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && marker[0] === fence[0]) fence = null;
      continue;
    }
    if (!line.trim()) {
      blank = true;
      continue;
    }
    if (blank && i > start && !/^\s/.test(line) && !/^([-*+]|\d+[.)])\s/.test(line)) {
      blocks.push(lines.slice(start, i).join("\n"));
      start = i;
    }
    blank = false;
    if (marker) fence = marker;
  }
  blocks.push(lines.slice(start).join("\n"));
  return blocks;
}

export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => splitBlocks(text), [text]);
  return (
    <div className="prose-rig leading-relaxed break-words [overflow-wrap:anywhere]">
      {blocks.map((block, i) => (
        // Blocks only ever grow at the end, so the index is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <Block key={i} text={block} />
      ))}
    </div>
  );
}
