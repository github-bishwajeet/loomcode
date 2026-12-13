import { useAuth, useClerk, useSignIn, useUser } from "@clerk/react";
import type { AccountStatus } from "@rigcode/contracts";
import { LogOut, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { request } from "../lib/connection";
import { clerkEnabled } from "../lib/clerk";

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden fill="currentColor">
      <path d="M12 2C6.477 2 2 6.586 2 12.253c0 4.527 2.865 8.367 6.839 9.72.5.094.682-.222.682-.482 0-.237-.009-.866-.014-1.7-2.782.618-3.369-1.37-3.369-1.37-.455-1.18-1.11-1.494-1.11-1.494-.908-.636.069-.623.069-.623 1.004.072 1.532 1.055 1.532 1.055.892 1.566 2.341 1.114 2.91.852.091-.662.35-1.114.636-1.37-2.22-.259-4.555-1.14-4.555-5.077 0-1.122.39-2.04 1.03-2.759-.103-.26-.447-1.302.098-2.714 0 0 .84-.275 2.75 1.053A9.35 9.35 0 0 1 12 6.844c.85.004 1.705.117 2.504.344 1.909-1.328 2.747-1.053 2.747-1.053.546 1.412.202 2.454.1 2.714.64.72 1.028 1.637 1.028 2.759 0 3.948-2.34 4.815-4.566 5.068.359.317.679.943.679 1.901 0 1.372-.012 2.477-.012 2.814 0 .263.18.58.688.481A10.01 10.01 0 0 0 22 12.253C22 6.586 17.523 2 12 2z" />
    </svg>
  );
}

/** Official-style Clerk mark for the “Secured by Clerk” badge. */
function ClerkMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M22.08 7.2c-1.44-1.12-3.28-1.76-5.2-1.76-4.8 0-8.72 3.92-8.72 8.72s3.92 8.72 8.72 8.72c1.92 0 3.76-.64 5.2-1.76l2.56 2.56A11.9 11.9 0 0 1 16.88 26C10.16 26 4.72 20.56 4.72 13.84S10.16 1.68 16.88 1.68c2.64 0 5.12.88 7.12 2.4l-1.92 3.12z"
      />
      <path
        fill="currentColor"
        d="M27.28 13.84h-4.48c0-2.48-2.08-4.48-4.64-4.48v-4.48c4.96 0 9.12 4 9.12 8.96z"
        opacity=".55"
      />
    </svg>
  );
}

function Row(props: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 px-4 py-3">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{props.label}</div>
        {props.hint && <div className="mt-0.5 text-xs text-muted-foreground">{props.hint}</div>}
      </div>
      <div className="shrink-0">{props.children}</div>
    </div>
  );
}

function SecuredByClerk() {
  return (
    <a
      href="https://clerk.com"
      target="_blank"
      rel="noreferrer"
      className="flex items-center justify-center gap-1.5 px-4 py-2.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
    >
      <ClerkMark className="size-3.5" />
      Secured by Clerk
    </a>
  );
}

/** Settings → Account: Google / GitHub via Clerk; links identity for same-account mobile. */
export function AccountSettings() {
  if (!clerkEnabled()) {
    return (
      <>
        <Row
          label="Sign in"
          hint="Add VITE_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY (see .env.example), enable Google + GitHub in the Clerk dashboard, then restart Rig."
        >
          <span className="text-xs text-muted-foreground">Not configured</span>
        </Row>
        <SecuredByClerk />
      </>
    );
  }
  return <AccountSettingsLive />;
}

function AccountSettingsLive() {
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useClerk();
  const { getToken } = useAuth();
  const { signIn } = useSignIn();
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState<"google" | "github" | "out" | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const refresh = useCallback(async () => {
    try {
      setStatus(await request<AccountStatus>({ type: "account.status" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load account");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setTimedOut(false);
    const t = window.setTimeout(() => setTimedOut(true), 10_000);
    return () => window.clearTimeout(t);
  }, [retryKey]);

  // After Clerk sign-in, link this Mac to the Clerk user (local account.json).
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !user) return;
    let cancelled = false;
    void (async () => {
      try {
        const primary =
          user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress;
        const ext = user.externalAccounts[0];
        const linked = await request<AccountStatus>({
          type: "account.link",
          userId: user.id,
          email: primary ?? null,
          name: user.fullName ?? user.username ?? null,
          imageUrl: user.imageUrl ?? null,
          provider: ext?.provider ?? null,
        });
        await getToken({ skipCache: true });
        if (cancelled) return;
        setStatus(linked);
        if (linked.restartRequired) {
          toast.message("Restart Rig", {
            description: "So your phone can find this Mac on Wi‑Fi.",
          });
        }
      } catch (err) {
        if (!cancelled)
          toast.error(err instanceof Error ? err.message : "Couldn't link account on this Mac");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, user, getToken]);

  const oauth = async (strategy: "oauth_google" | "oauth_github") => {
    if (!signIn) {
      toast.error("Sign-in isn’t ready yet. Wait a moment and try again.");
      return;
    }
    setBusy(strategy === "oauth_google" ? "google" : "github");
    try {
      // Must match Native applications → Allowlist for mobile SSO redirect exactly
      // (trailing slash matters — prefer no slash to match `http://127.0.0.1:4580`).
      const origin = window.location.origin.replace(/\/$/, "");
      const { error } = await signIn.sso({
        strategy,
        redirectUrl: origin,
        redirectCallbackUrl: `${origin}/?sso=1`,
      });
      if (error) toast.error(error.message ?? "Sign-in failed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      // Re-enable even when Clerk returns 400 without navigating away.
      setBusy(null);
    }
  };

  const unlink = async () => {
    setBusy("out");
    try {
      await request({ type: "account.unlink" });
      await signOut();
      await refresh();
      toast("Signed out of Rig account");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't sign out");
    } finally {
      setBusy(null);
    }
  };

  if (!isLoaded) {
    if (timedOut) {
      return (
        <>
          <Row
            label="Account"
            hint="Couldn't reach Clerk. Check that clerk.jeetstack.com loads, Google/GitHub are enabled in the Clerk dashboard, and this Mac is online."
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setTimedOut(false);
                setRetryKey((k) => k + 1);
                window.location.reload();
              }}
            >
              Retry
            </Button>
          </Row>
          <SecuredByClerk />
        </>
      );
    }
    return (
      <>
        <Row label="Account" hint="Connecting to Clerk…">
          <Spinner />
        </Row>
        <SecuredByClerk />
      </>
    );
  }

  if (isSignedIn && user) {
    const email = user.primaryEmailAddress?.emailAddress ?? status?.account?.email;
    const name = user.fullName || email || "Signed in";
    return (
      <>
        <div className="flex items-start justify-between gap-6 px-4 py-3">
          <div className="flex min-w-0 items-start gap-3">
            {user.imageUrl ? (
              <img src={user.imageUrl} alt="" className="size-8 shrink-0 rounded-full" />
            ) : (
              <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
                <UserRound className="size-4 text-muted-foreground" />
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium">{name}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {email && name !== email ? `${email}. ` : ""}
                Sign in on your phone with the same account to connect on Wi‑Fi.
              </div>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={busy === "out"}
            onClick={() => void unlink()}
          >
            {busy === "out" ? <Spinner /> : <LogOut />}
            Sign out
          </Button>
        </div>
        <SecuredByClerk />
      </>
    );
  }

  return (
    <>
      <Row
        label="Rig account"
        hint="Same Google or GitHub on desktop and phone. Chat stays on this Mac. The phone is a remote console."
      >
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy === "google"}
            onClick={() => void oauth("oauth_google")}
          >
            {busy === "google" ? <Spinner /> : <GoogleMark className="size-3.5" />}
            Google
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy === "github"}
            onClick={() => void oauth("oauth_github")}
          >
            {busy === "github" ? <Spinner /> : <GitHubMark className="size-3.5" />}
            GitHub
          </Button>
        </div>
      </Row>
      <SecuredByClerk />
    </>
  );
}
