import type { ProviderStatus } from "@loomcode/contracts";
import { Check, CheckCircle2, CircleDashed, Clipboard, RefreshCw, XCircle } from "lucide-react";
import { useState } from "react";
import { request } from "../lib/connection";
import { displayName, PROVIDER_BADGE } from "../lib/providers";
import { showToast, useLoom } from "../store";

/** Status of every coding agent Loom knows about, with the fix for anything not ready. */
export function AgentsPanel() {
  const providers = useLoom((s) => s.providers);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await request({ type: "providers.list", refresh: true });
    } catch (err) {
      showToast((err as Error).message);
    }
    setRefreshing(false);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-2xl px-6 py-8">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-neutral-100">Agents</h1>
            <p className="mt-1 text-sm text-neutral-400">
              Loom drives the coding agents installed on this Mac, using their own sign-in. Pick one
              when you start a thread.
            </p>
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="flex shrink-0 items-center gap-1.5 rounded-md border border-neutral-700 px-2.5 py-1 text-sm text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
          >
            <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} /> Check again
          </button>
        </div>
        {providers.length === 0 ? (
          <p className="text-sm text-neutral-500">Looking for installed agents…</p>
        ) : (
          <ul className="space-y-2">
            {providers.map((p) => (
              <AgentRow key={p.id} p={p} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AgentRow({ p }: { p: ProviderStatus }) {
  const badge = PROVIDER_BADGE[p.id];
  const state = p.ready
    ? { icon: <CheckCircle2 size={15} className="text-emerald-400" />, text: "Ready" }
    : !p.supported
      ? {
          icon: <CircleDashed size={15} className="text-neutral-500" />,
          text: p.installed ? "Installed, support coming soon" : "Support coming soon",
        }
      : { icon: <XCircle size={15} className="text-amber-400" />, text: "Needs setup" };
  const showFix = p.fix && (p.supported || p.installed);

  return (
    <li className="rounded-lg border border-neutral-800 bg-neutral-900/50 p-3">
      <div className="flex items-center gap-3">
        <span
          className={`rounded px-1.5 py-0.5 font-mono text-[10px] leading-tight ${badge.className}`}
        >
          {badge.short}
        </span>
        <span className="font-medium text-neutral-100">{displayName(p, p.id)}</span>
        {p.version && <span className="font-mono text-xs text-neutral-500">{p.version}</span>}
        <span className="ml-auto flex items-center gap-1.5 text-sm text-neutral-300">
          {state.icon} {state.text}
        </span>
      </div>
      {(p.detail || showFix) && (
        <div className="mt-2 space-y-1.5 pl-10 text-sm">
          {p.detail && p.supported && <p className="text-neutral-400">{p.detail}</p>}
          {showFix && <FixCommand text={p.fix as string} />}
          {p.capabilities.approvals === "none" && p.supported && (
            <p className="text-xs text-neutral-500">
              This agent can't ask before each action, so threads run read-only or fully
              auto-approved.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function FixCommand({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      showToast("Couldn't copy. Select the text instead.");
    }
  };
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded bg-neutral-950 px-2 py-1 font-mono text-xs text-neutral-300 select-all">
        {text}
      </code>
      <button
        type="button"
        title="Copy, then run it in Terminal and click Check again"
        onClick={copy}
        className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
      >
        {copied ? <Check size={13} className="text-emerald-400" /> : <Clipboard size={13} />}
      </button>
    </div>
  );
}
