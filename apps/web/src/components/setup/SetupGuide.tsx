import type { ProviderId, ProviderStatus, SystemCheck } from "@rigcode/contracts";
import { CheckCircle2, ExternalLink, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import { request } from "../../lib/connection";
import { displayName, PROVIDER_BADGE } from "../../lib/providers";
import { useRig } from "../../store";
import { FixCommand } from "./FixCommand";
import { Modal, usePoll } from "./Modal";

const INSTALL_GUIDES: Record<ProviderId, string> = {
  claude: "https://docs.claude.com/en/docs/claude-code/setup",
  codex: "https://github.com/openai/codex#quickstart",
  gemini: "https://github.com/google-gemini/gemini-cli#quick-install",
  opencode: "https://opencode.ai/docs",
  cursor: "https://cursor.com/cli",
};

const GIT_GUIDE = "https://git-scm.com/downloads/mac";
const DISMISSED = "rig.setupDismissed";

/** Whether Rig has what it needs to start a thread: one agent that's installed and signed in. */
export const hasReadyAgent = (providers: ProviderStatus[]) =>
  providers.some((p) => p.supported && p.ready);

/**
 * Opens at launch when no agent is ready or Git is missing. Re-checks every few seconds, and
 * whenever Rig regains focus, so finishing a step in Terminal turns its row green by itself.
 */
export function SetupGuide() {
  const providers = useRig((s) => s.providers);
  const [git, setGit] = useState<SystemCheck | null>(null);
  const [closed, setClosed] = useState(() => sessionStorage.getItem(DISMISSED) === "1");
  // Decided once, from the first complete check, so the guide doesn't pop up mid-session.
  const [needed, setNeeded] = useState<boolean | null>(null);

  const agentReady = hasReadyAgent(providers);
  const allGood = agentReady && git?.ok === true;
  const open = !closed && needed === true;

  usePoll(
    async () => {
      const [checks] = await Promise.all([
        request<SystemCheck[]>({ type: "system.check" }),
        // The first pass reuses the detection the server ran at startup.
        needed === null ? Promise.resolve() : request({ type: "providers.list", refresh: true }),
      ]);
      const g = checks.find((c) => c.id === "git") ?? null;
      setGit(g);
      if (needed === null && useRig.getState().providers.length > 0)
        setNeeded(!(hasReadyAgent(useRig.getState().providers) && g?.ok));
    },
    needed === null ? 1500 : 4000,
    !closed && needed !== false && !allGood,
  );

  if (!open) return null;

  const close = () => {
    sessionStorage.setItem(DISMISSED, "1");
    setClosed(true);
  };
  const agents = providers.filter((p) => p.supported);

  return (
    <Modal
      title="Set up Rig"
      onClose={agentReady ? close : undefined}
      footer={
        <>
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm text-neutral-400">
            {allGood ? (
              <>
                <CheckCircle2 size={15} className="shrink-0 text-emerald-400" /> Everything's ready.
              </>
            ) : agentReady ? (
              <>
                <CheckCircle2 size={15} className="shrink-0 text-emerald-400" /> Enough to start.
                Git is still missing, so diffs won't show.
              </>
            ) : (
              <>
                <Loader2 size={14} className="shrink-0 animate-spin" /> Checking again every few
                seconds…
              </>
            )}
          </p>
          {!agentReady && (
            <button
              type="button"
              onClick={close}
              className="rounded-md px-3 py-1.5 text-sm text-neutral-400 hover:text-neutral-200"
            >
              Skip for now
            </button>
          )}
          <button
            type="button"
            disabled={!agentReady}
            onClick={close}
            className="rounded-md bg-neutral-100 px-4 py-1.5 text-sm font-medium text-neutral-900 disabled:opacity-30"
          >
            Continue
          </button>
        </>
      }
    >
      <div className="p-6">
        <img src="/icon.svg" alt="" className="mb-3 size-10" />
        <h2 className="text-lg font-semibold text-neutral-100">Set up Rig</h2>
        <p className="mt-1 text-sm text-neutral-400">
          Rig drives the coding agents on this Mac with their own sign-in. You need one agent that's
          installed and signed in, and Git for diffs. Finish a step and this page notices by itself.
        </p>

        <h3 className="mt-5 mb-2 text-xs font-medium tracking-wide text-neutral-500 uppercase">
          Coding agent, at least one
        </h3>
        <ul className="space-y-2">
          {agents.map((p) => (
            <AgentStep key={p.id} p={p} />
          ))}
        </ul>
        {agents.some((p) => !p.ready && p.fix?.startsWith("npm ")) && (
          <p className="mt-2 text-xs text-neutral-500">
            The npm commands need Node.js. If Terminal says npm isn't found, install Node from
            nodejs.org first.
          </p>
        )}

        <h3 className="mt-5 mb-2 text-xs font-medium tracking-wide text-neutral-500 uppercase">
          Git
        </h3>
        <ul>
          <Step
            ok={git?.ok ?? null}
            title="Git"
            detail={git?.detail ?? "Checking…"}
            fix={git?.ok ? null : (git?.fix ?? null)}
            guide={git?.ok ? undefined : GIT_GUIDE}
            note={
              git?.fix === "xcode-select --install"
                ? "macOS opens an installer for Apple's Command Line Tools, which include Git."
                : undefined
            }
          />
        </ul>
      </div>
    </Modal>
  );
}

function AgentStep({ p }: { p: ProviderStatus }) {
  const badge = PROVIDER_BADGE[p.id];
  const detail = p.ready
    ? [p.version && `Version ${p.version}`, p.detail].filter(Boolean).join(" · ") || "Ready"
    : (p.detail ?? "Needs setup");
  return (
    <Step
      ok={p.ready}
      title={displayName(p, p.id)}
      badge={
        <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${badge.className}`}>
          {badge.short}
        </span>
      }
      detail={detail}
      fix={p.ready ? null : p.fix}
      guide={p.ready ? undefined : INSTALL_GUIDES[p.id]}
      guideLabel={p.installed ? "Setup guide" : "Install guide"}
    />
  );
}

function Step({
  ok,
  title,
  badge,
  detail,
  fix,
  guide,
  guideLabel = "Install guide",
  note,
}: {
  ok: boolean | null;
  title: string;
  badge?: React.ReactNode;
  detail: string;
  fix: string | null;
  guide?: string;
  guideLabel?: string;
  note?: string;
}) {
  return (
    <li className="list-none rounded-lg border border-neutral-800 bg-neutral-900/40 px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        {ok === null ? (
          <Loader2 size={15} className="shrink-0 animate-spin text-neutral-500" />
        ) : ok ? (
          <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
        ) : (
          <XCircle size={15} className="shrink-0 text-amber-400" />
        )}
        {badge}
        <span className="text-sm font-medium text-neutral-100">{title}</span>
        <span className="min-w-0 truncate text-sm text-neutral-500">{detail}</span>
        {guide && (
          <a
            href={guide}
            target="_blank"
            rel="noreferrer"
            className="ml-auto flex shrink-0 items-center gap-1 text-xs text-neutral-400 hover:text-neutral-200"
          >
            {guideLabel} <ExternalLink size={11} />
          </a>
        )}
      </div>
      {fix && (
        <div className="mt-1.5 space-y-1 pl-6">
          <FixCommand text={fix} />
          {note && <p className="text-xs text-neutral-500">{note}</p>}
        </div>
      )}
    </li>
  );
}
