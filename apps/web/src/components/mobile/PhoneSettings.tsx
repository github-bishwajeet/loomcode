import { Check, Laptop, LogOut, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useComputers } from "@/lib/computers";
import { hasNative, type NativeAccount, native } from "@/lib/native";
import { showToast, useRig } from "../../store";
import { confirmAction } from "../confirm";
import { PairControls } from "./PairPhone";
import { findWithAccount, forgetComputer, switchComputer } from "./pair";

/** Phone app: the Macs this phone paired with, and pairing another. */
export function ComputersSettings() {
  const computers = useComputers((s) => s.computers);
  const activeId = useComputers((s) => s.activeId);
  const problem = useComputers((s) => s.problem);
  const status = useRig((s) => s.status);

  const forget = async (id: string, name: string) => {
    const ok = await confirmAction({
      title: `Forget ${name}?`,
      description: "Its threads disappear from this phone. Nothing changes on the Mac.",
      confirmLabel: "Forget",
      destructive: true,
    });
    if (ok) forgetComputer(id);
  };

  return (
    <>
      {computers.map((c) => {
        const active = c.id === activeId;
        return (
          <div key={c.id} className="flex items-center gap-3 px-4 py-3">
            <Laptop className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{c.name}</div>
              <div className="truncate text-xs text-muted-foreground">
                {active
                  ? status === "connected"
                    ? `Connected at ${c.lastHost ?? c.hosts[0]}${c.token ? "" : " · through your account"}`
                    : status === "connecting"
                      ? "Connecting…"
                      : (problem ?? "Offline")
                  : `${c.hosts[0]}:${c.port}`}
              </div>
            </div>
            {active && status === "connected" ? (
              <Check className="size-4 shrink-0 text-emerald-500" />
            ) : (
              <Button variant="outline" size="xs" onClick={() => switchComputer(c.id)}>
                {active ? "Retry" : "Use"}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Forget ${c.name}`}
              onClick={() => void forget(c.id, c.name)}
            >
              <Trash2 />
            </Button>
          </div>
        );
      })}
      <div className="px-4 py-4">
        {computers.length === 0 && (
          <p className="mb-3 text-xs text-muted-foreground">
            On your Mac, open Rig, go to Settings → Mobile and turn on Wi‑Fi pairing. Then scan the
            QR code it shows.
          </p>
        )}
        <PairControls />
      </div>
    </>
  );
}

/** Phone app: Google / GitHub sign-in runs natively (Google blocks sign-in inside web views). */
export function PhoneAccountSettings() {
  const [account, setAccount] = useState<NativeAccount | null>(null);
  const [busy, setBusy] = useState<"google" | "github" | "out" | null>(null);

  useEffect(() => {
    if (!hasNative()) return;
    void native("account", {})
      .then(setAccount)
      .catch(() => setAccount({ signedIn: false, userId: null, email: null }));
  }, []);

  if (!hasNative())
    return (
      <div className="px-4 py-3 text-xs text-muted-foreground">
        Sign in with Google or GitHub in the Rig phone app.
      </div>
    );
  if (!account)
    return (
      <div className="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground">
        <Spinner /> Checking your account…
      </div>
    );

  const signIn = async (provider: "google" | "github") => {
    setBusy(provider);
    try {
      const next = await native("signIn", { provider });
      setAccount(next);
      if (next.signedIn) void findWithAccount(true);
    } catch (err) {
      showToast((err as Error).message);
    }
    setBusy(null);
  };

  if (account.signedIn)
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium">{account.email ?? "Signed in"}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Rig finds a Mac signed into this account on your Wi‑Fi by itself.
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!!busy}
          onClick={async () => {
            setBusy("out");
            setAccount(await native("signOut", {}).catch(() => account));
            setBusy(null);
          }}
        >
          {busy === "out" ? <Spinner /> : <LogOut />} Sign out
        </Button>
      </div>
    );

  return (
    <div className="space-y-2 px-4 py-4">
      <p className="text-xs text-muted-foreground">
        Optional. Use the same Google or GitHub account as Rig on your Mac and this phone connects
        to it on your Wi‑Fi without scanning.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!!busy} onClick={() => void signIn("google")}>
          {busy === "google" ? <Spinner /> : <GoogleMark />} Continue with Google
        </Button>
        <Button variant="outline" disabled={!!busy} onClick={() => void signIn("github")}>
          {busy === "github" ? <Spinner /> : <GitHubMark />} Continue with GitHub
        </Button>
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z"
      />
      <path
        fill="#34A853"
        d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23z"
      />
      <path fill="#FBBC05" d="M5.8 14.2a6.6 6.6 0 0 1 0-4.4V7H2.1a11 11 0 0 0 0 10l3.7-2.8z" />
      <path
        fill="#EA4335"
        d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z"
      />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.6 22.4c.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.7 3.6 18.7 4 18.7 4c.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.5 11.5 0 0 0 12 .5z" />
    </svg>
  );
}
