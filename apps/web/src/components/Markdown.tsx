import { common } from "lowlight";
import { Check, Copy } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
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
    <div className="group/code relative">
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
        className="absolute top-1.5 right-1.5 rounded border border-neutral-700 bg-neutral-900 p-1 text-neutral-400 opacity-0 group-hover/code:opacity-100 hover:text-neutral-100"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </div>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-loom leading-relaxed break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={rehypePlugins}
        components={{ pre: CodeBlock }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
