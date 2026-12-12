import { common } from "lowlight";
import { Check, Copy, FolderOpen } from "lucide-react";
import {
  Children,
  createContext,
  isValidElement,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { LANGUAGE_ALIASES } from "../lib/highlight";
import {
  isLocalMediaPath,
  isLocalPath,
  linkifyPaths,
  looksLikeRelativeMediaPath,
  normalizeLocalPath,
  openLocalPath,
  resolveAgainstCwd,
} from "../lib/pathify";

const CwdContext = createContext("");
/** When true, local media is left as text/code — message-level MediaGrid shows previews. */
const SuppressMediaContext = createContext(true);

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

function codeText(children: ReactNode): string {
  return Children.toArray(children)
    .map((c) => {
      if (typeof c === "string" || typeof c === "number") return String(c);
      if (isValidElement<{ children?: ReactNode }>(c)) return codeText(c.props.children);
      return "";
    })
    .join("");
}

function SvgPreview({ code }: { code: string }) {
  const url = useMemo(() => {
    const blob = new Blob([code], { type: "image/svg+xml" });
    return URL.createObjectURL(blob);
  }, [code]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img src={url} alt="" className="my-2 max-h-80 max-w-full object-contain" />;
}

function MdImage({ src, alt }: { src?: string; alt?: string }) {
  const suppress = useContext(SuppressMediaContext);
  if (!src) return null;

  if (
    suppress &&
    (src.startsWith("/__rig/attachments/") ||
      isLocalMediaPath(src) ||
      looksLikeRelativeMediaPath(src))
  ) {
    return null;
  }

  if (isLocalPath(src) && !isLocalMediaPath(src)) {
    const path = normalizeLocalPath(src);
    return (
      <button
        type="button"
        onClick={() => void openLocalPath(path)}
        className="my-2 inline-flex max-w-full items-center gap-1.5 text-left text-[13px] text-sky-400 hover:text-sky-300"
        title={`Open ${path} in Finder`}
      >
        <FolderOpen className="size-3.5 shrink-0" />
        <span className="min-w-0 break-all">{alt || path}</span>
      </button>
    );
  }

  return <img src={src} alt={alt ?? ""} className="my-2 max-h-96 max-w-full object-contain" />;
}

function MdLink({ href, children }: { href?: string; children?: ReactNode }) {
  const cwd = useContext(CwdContext);
  if (href && (isLocalPath(href) || looksLikeRelativeMediaPath(href))) {
    const path = resolveAgainstCwd(href, cwd);
    return (
      <button
        type="button"
        className="break-all text-sky-400 underline decoration-sky-400/40 underline-offset-2 hover:text-sky-300"
        title={`Open ${path} in Finder`}
        onClick={() => void openLocalPath(path)}
      >
        {children}
      </button>
    );
  }
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function MdText({ children }: { children?: ReactNode }) {
  const cwd = useContext(CwdContext);
  return (
    <>
      {Children.map(children, (child) =>
        typeof child === "string" ? linkifyPaths(child, cwd) : child,
      )}
    </>
  );
}

function MdCode({
  className,
  children,
  ...props
}: {
  className?: string;
  children?: ReactNode;
  inline?: boolean;
}) {
  const lang = /language-([\w-]+)/.exec(className ?? "")?.[1];
  if (lang === "svg" || lang === "xml") {
    const code = codeText(children).replace(/\n$/, "");
    if (code.includes("<svg")) return <SvgPreview code={code} />;
  }
  // Inline code stays code — MediaGrid handles image/SVG file previews.
  if (!className) return <code {...props}>{children}</code>;
  return (
    <code className={className} {...props}>
      {children}
    </code>
  );
}

const remarkPlugins = [remarkGfm];
const components = {
  pre: CodeBlock,
  img: MdImage,
  a: MdLink,
  p: ({ children }: { children?: ReactNode }) => (
    <p>
      <MdText>{children}</MdText>
    </p>
  ),
  li: ({ children }: { children?: ReactNode }) => (
    <li>
      <MdText>{children}</MdText>
    </li>
  ),
  td: ({ children }: { children?: ReactNode }) => (
    <td>
      <MdText>{children}</MdText>
    </td>
  ),
  code: MdCode,
};

/** One stretch of markdown. Memoized, so finished blocks of a streaming reply aren't redone. */
const Block = memo(function Block({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
      urlTransform={(url) => url}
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

export function Markdown({
  text,
  cwd,
  suppressMedia = true,
}: {
  text: string;
  cwd?: string;
  /** Hide inline local media (default); pair with MediaGrid at the message level. */
  suppressMedia?: boolean;
}) {
  const blocks = useMemo(() => splitBlocks(text), [text]);
  return (
    <CwdContext.Provider value={cwd ?? ""}>
      <SuppressMediaContext.Provider value={suppressMedia}>
        <div className="prose-rig leading-relaxed break-words [overflow-wrap:anywhere]">
          {blocks.map((block, i) => (
            // Blocks only ever grow at the end, so the index is a stable key.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <Block key={i} text={block} />
          ))}
        </div>
      </SuppressMediaContext.Provider>
    </CwdContext.Provider>
  );
}
