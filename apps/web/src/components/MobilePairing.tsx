import type { PairingStatus } from "@rigcode/contracts";
import { Copy, RefreshCw, Smartphone } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { request } from "../lib/connection";

/**
 * Settings block: turn on LAN pairing so the Rig mobile app can drive this Mac.
 * Enabling/disabling changes the bind address — Rig must be restarted after a change.
 */
export function MobilePairingSettings() {
  const [status, setStatus] = useState<PairingStatus | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await request<PairingStatus>({ type: "pairing.status" });
      setStatus(next);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load pairing status");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!status?.pairUrl) {
      setQr(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(status.pairUrl, {
      margin: 1,
      width: 200,
      color: { dark: "#0a0a0a", light: "#ffffff" },
    }).then((url) => {
      if (!cancelled) setQr(url);
    });
    return () => {
      cancelled = true;
    };
  }, [status?.pairUrl]);

  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      const next = await request<PairingStatus>({ type: "pairing.setEnabled", enabled });
      setStatus(next);
      if (next.restartRequired) {
        toast.message("Restart Rig to apply", {
          description: enabled
            ? "Pairing will open the server on your Wi‑Fi after restart."
            : "Pairing will close the LAN port after restart.",
        });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't update pairing");
    } finally {
      setBusy(false);
    }
  };

  const rotate = async () => {
    setBusy(true);
    try {
      const next = await request<PairingStatus>({ type: "pairing.rotateToken" });
      setStatus(next);
      toast("New pairing code ready — rescan on your phone.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't rotate token");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${label}`);
    } catch {
      toast.error("Couldn't copy");
    }
  };

  return (
    <>
      <div className="flex items-center justify-between gap-6 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            <Smartphone className="size-3.5 text-muted-foreground" />
            Allow mobile on this Wi‑Fi
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Phone becomes a remote console for threads on this Mac. Same Wi‑Fi required. Get the app
            from{" "}
            <a
              href="https://jeetstack.com/rig/"
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline-offset-2 hover:underline"
            >
              jeetstack.com/rig
            </a>{" "}
            (iPhone / Android, same release as Mac). Prefer Account sign-in on the phone; QR/code
            below is the advanced fallback.
          </div>
        </div>
        <Switch
          checked={Boolean(status?.enabled)}
          disabled={busy || !status}
          onCheckedChange={(on) => void toggle(on)}
        />
      </div>

      {status?.restartRequired ? (
        <div className="border-t px-4 py-3 text-xs text-amber-600 dark:text-amber-300">
          Restart Rig to {status.enabled ? "open" : "close"} the LAN port. Desktop: quit and reopen
          the app. Dev: stop and run again.
        </div>
      ) : null}

      {status?.enabled && status.token ? (
        <div className="flex flex-col gap-4 border-t px-4 py-4 sm:flex-row sm:items-start">
          {qr ? (
            <img
              src={qr}
              alt="Pairing QR code"
              className="size-[140px] shrink-0 rounded-lg border bg-white p-1"
            />
          ) : (
            <div className="size-[140px] shrink-0 animate-pulse rounded-lg bg-muted" />
          )}
          <div className="min-w-0 flex-1 space-y-3 text-xs">
            <div>
              <div className="font-medium text-foreground">Advanced: scan or enter code</div>
              <p className="mt-0.5 text-muted-foreground">
                Same-account phones discover this Mac automatically. Hosts:{" "}
                {status.hosts.length ? status.hosts.join(", ") : "no LAN address found"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded-md bg-muted px-2 py-1 font-mono text-[12px] tracking-wide">
                {status.token}
              </code>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void copy(status.token!, "code")}
              >
                <Copy className="size-3" /> Copy
              </Button>
              <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => void rotate()}>
                <RefreshCw className="size-3" /> New code
              </Button>
            </div>
            {status.pairUrl ? (
              <button
                type="button"
                className="block max-w-full truncate text-left text-muted-foreground underline-offset-2 hover:underline"
                title={status.pairUrl}
                onClick={() => void copy(status.pairUrl!, "pair link")}
              >
                {status.pairUrl}
              </button>
            ) : null}
            <p className="text-muted-foreground">
              Port {status.port}
              {status.bind === "lan" ? " · listening on LAN" : " · still loopback until restart"}
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
