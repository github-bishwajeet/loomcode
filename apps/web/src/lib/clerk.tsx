import { ClerkProvider, HandleSSOCallback } from "@clerk/react";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { toast } from "sonner";
import { desktop } from "./desktop";

/** Desktop OAuth returns here from Safari/Chrome (Clerk native allowlist). */
export const CLERK_DESKTOP_SSO_CALLBACK = "rigcode://oauth-callback";

/** Publishable key from Vite env. Empty → Account UI shows setup instructions. */
export const CLERK_PUBLISHABLE_KEY =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)?.trim() ?? "";

export function clerkEnabled() {
  return CLERK_PUBLISHABLE_KEY.startsWith("pk_");
}

/** True when Clerk redirected back after Google/GitHub OAuth. */
export function isClerkSsoCallback() {
  if (typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search);
  return q.has("sso") || q.has("__clerk_status") || q.has("__clerk_created_session");
}

/** Origin for SSO redirect URLs (must match Clerk allowlist exactly). */
export function clerkSsoOrigin() {
  if (typeof window === "undefined") return "";
  return window.location.origin.replace(/\/$/, "");
}

/** OAuth return URL. Desktop uses a custom scheme so Google/GitHub can run in the system browser. */
export function clerkSsoReturnUrl() {
  if (typeof window === "undefined") return "";
  if (desktop) return CLERK_DESKTOP_SSO_CALLBACK;
  const origin = clerkSsoOrigin();
  return origin ? `${origin}/` : "/";
}

function clerkSsoFailureHint(status: string, code: string | null) {
  if (status === "expired") {
    return "That sign-in link expired. Start Google or GitHub again from Rig.";
  }
  if (desktop) {
    return "Finish Google or GitHub in Safari or Chrome (passkeys and saved passwords work there), then wait for Rig to come back to the front.";
  }
  if (status === "client_mismatch" || code === "client_mismatch") {
    return "This sign-in started in a different tab. Close extra 127.0.0.1 tabs and try again.";
  }
  return "Sign-in did not finish. Retry Google or GitHub from this page.";
}

function clerkAllowedRedirectOrigins(): string[] {
  const origins = [
    "http://127.0.0.1:4580",
    "http://localhost:4580",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    CLERK_DESKTOP_SSO_CALLBACK,
  ];
  const current = clerkSsoOrigin();
  if (current && !origins.includes(current)) origins.push(current);
  return origins;
}

export function RigClerkProvider({ children }: { children: ReactNode }) {
  if (!clerkEnabled()) return children;
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      afterSignOutUrl="/"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      allowedRedirectOrigins={clerkAllowedRedirectOrigins()}
      allowedRedirectProtocols={["http", "https", "rigcode"]}
    >
      {isClerkSsoCallback() ? <SsoCallbackGate>{children}</SsoCallbackGate> : children}
    </ClerkProvider>
  );
}

/** Finish OAuth, then land on `/` without SSO query params. */
function SsoCallbackGate({ children }: { children: ReactNode }) {
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const status = q.get("__clerk_status");
    if (status !== "failed" && status !== "client_mismatch" && status !== "expired") return;
    const code = q.get("__clerk_error_code");
    toast.error("Google or GitHub sign-in did not finish", {
      description: clerkSsoFailureHint(status, code),
      duration: 14_000,
    });
    window.history.replaceState(null, "", "/");
  }, []);

  const goHome = () => {
    window.location.replace("/");
  };
  return (
    <>
      <HandleSSOCallback
        navigateToApp={() => goHome()}
        navigateToSignIn={() => goHome()}
        navigateToSignUp={() => goHome()}
      />
      {children}
    </>
  );
}