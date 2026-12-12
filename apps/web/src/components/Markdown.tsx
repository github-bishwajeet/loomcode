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

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-rig leading-relaxed break-words [overflow-wrap:anywhere]">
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
