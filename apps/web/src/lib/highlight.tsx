import type { Element, ElementContent, Root } from "hast";
import { common, createLowlight } from "lowlight";
import { type ReactNode, useMemo } from "react";

/** Extra names that highlight.js doesn't register itself. */
export const LANGUAGE_ALIASES: Record<string, string[]> = {
  typescript: ["tsx", "mts", "cts"],
  javascript: ["jsx", "mjs", "cjs"],
  xml: ["htm", "svg", "vue", "plist"],
  bash: ["zsh"],
  ini: ["env", "conf"],
};

export const lowlight = createLowlight(common);
lowlight.registerAlias(LANGUAGE_ALIASES);

/** Highlighting more than this is slow and rarely useful. */
const MAX_CHARS = 100_000;

/** Language for a file path, from its extension or well-known name. Null when unknown. */
export function languageFor(path: string): string | null {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  if (name === "dockerfile") return "dockerfile";
  if (name === "makefile") return "makefile";
  const ext = name.includes(".") ? name.split(".").pop() : "";
  return ext && lowlight.registered(ext) ? ext : null;
}

function render(nodes: ElementContent[], key = "k"): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}-${i}`;
    if (n.type === "text") return n.value;
    if (n.type !== "element") return null;
    const el = n as Element;
    const cls = el.properties?.className;
    return (
      <span key={k} className={Array.isArray(cls) ? cls.join(" ") : undefined}>
        {render(el.children, k)}
      </span>
    );
  });
}

/** Code with syntax colors when the language is known, plain text otherwise. */
export function Highlighted({ code, language }: { code: string; language: string | null }) {
  const nodes = useMemo(() => {
    if (!language || code.length > MAX_CHARS || !lowlight.registered(language)) return null;
    try {
      return render((lowlight.highlight(language, code) as Root).children as ElementContent[]);
    } catch {
      return null;
    }
  }, [code, language]);
  return <code className="hljs">{nodes ?? code}</code>;
}
