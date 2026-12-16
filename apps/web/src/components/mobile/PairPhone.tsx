import { ClipboardPaste, Laptop, QrCode, RefreshCw, UserRound, Wifi, WifiOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useComputers } from "@/lib/computers";
import { reconnect } from "@/lib/connection";
import { hasNative } from "@/lib/native";
import { set, showToast, useRig } from "../../store";
import { Wordmark } from "../Wordmark";
import { findWithAccount, pairWithCode, scanAndPair } from "./pair";

/** Scan (phone app), find through the account, or paste a code. Welcome screen and Settings. */
export function PairControls() {
  const [busy, setBusy] = useState<"scan" | "find" | null>(null);
  const [pasting, setPasting] = useState(!hasNative());
  const [code, setCode] = useState("");

  const scan = async () => {
    setBusy("scan");
    try {
      await scanAndPair();
    } catch (err) {
      showToast((err as Error).message);
      setPasting(true);
    }
    setBusy(null);
  };

  const find = async () => {
    setBusy("find");
    await findWithAccount();
    setBusy(null);
  };

  return (
    <div className="space-y-2">
      {hasNative() && (
        <Button className="w-full" size="lg" disabled={!!busy} onClick={() => void scan()}>
          {busy === "scan" ? <Spinner /> : <QrCode />} Scan the QR code on your Mac
        </Button>
      )}
      {hasNative() && (
        <Button
          className="w-full"
          size="lg"
          variant="outline"
          disabled={!!busy}
          onClick={() => void find()}
        >
          {busy === "find" ? <Spinner /> : <UserRound />} Find my Mac with my account
        </Button>
      )}
      {pasting ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (pairWithCode(code)) setCode("");
          }}
        >
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="rigcode://pair?…"
            aria-label="Pairing link"
            className="font-mono text-xs"
          />
          <Button type="submit" variant="outline" disabled={!code.trim()}>
            Pair
          </Button>
        </form>
      ) : (
        <Button variant="ghost" size="sm" className="w-full" onClick={() => setPasting(true)}>
          <ClipboardPaste /> Paste a pairing link instead
        </Button>
      )}
    </div>
  );
}

/** First screen on a phone that hasn't paired yet. Everything else stays reachable from the menu. */
export function PairPhone() {
  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <Wordmark className="mb-5 h-7 text-foreground" />
          <h1 className="text-xl font-semibold tracking-tight">Connect to your Mac</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your agents run on your Mac. Connect this phone to see your threads, send messages and
            approve changes from anywhere in the house.
          </p>
        </div>
        <Card>
          <CardContent className="space-y-4">
            <ol className="space-y-3 text-sm">
              <li className="flex gap-3">
                <Laptop className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>
                  On your Mac, open Rig and go to <b>Settings → Mobile</b>.
                </span>
              </li>
              <li className="flex gap-3">
                <Wifi className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>Turn on Wi‑Fi pairing, with both on the same Wi‑Fi.</span>
              </li>
              <li className="flex gap-3">
                <QrCode className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>Scan the QR code it shows.</span>
              </li>
            </ol>
            <PairControls />
          </CardContent>
        </Card>
        <Button
          variant="link"
          size="sm"
          className="mt-3 w-full text-muted-foreground"
          onClick={() => set({ drawerOpen: true })}
        >
          Look around first
        </Button>
      </div>
    </div>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-700 dark:text-amber-200">
      {children}
    </div>
  );
}

/** Phone app: why there's no live connection, and what to do about it. */
export function PhoneStatus() {
  const status = useRig((s) => s.status);
  const paired = useComputers((s) => s.computers.find((c) => c.id === s.activeId));
  const problem = useComputers((s) => s.problem);
  if (status === "connected") return null;
  if (!paired)
    return (
      <Banner>
        <WifiOff className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          Not connected to your Mac. You can look around.
        </span>
        <Button size="xs" variant="outline" onClick={() => set({ view: "settings" })}>
          Connect
        </Button>
      </Banner>
    );
  return (
    <Banner>
      {status === "connecting" ? (
        <Spinner className="size-3.5 shrink-0" />
      ) : (
        <WifiOff className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 flex-1 truncate">
        {status === "connecting"
          ? `Connecting to ${paired.name}…`
          : (problem ?? `Offline. Showing what ${paired.name} last sent.`)}
      </span>
      {status !== "connecting" && (
        <Button size="xs" variant="outline" onClick={reconnect}>
          <RefreshCw /> Retry
        </Button>
      )}
    </Banner>
  );
}
