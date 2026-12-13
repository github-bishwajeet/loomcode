import { ClerkProvider, HandleSSOCallback } from "@clerk/react";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { toast } from "sonner";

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

/** OAuth return URL (trailing slash — matches Clerk native allowlist entries). */
export function clerkSsoReturnUrl() {
  const origin = clerkSsoOrigin();
  return origin ? `${origin}/` : "/";
}

function clerkAllowlistHint(origin: string) {
  const bare = origin.replace(/\/$/, "");
  const withSlash = `${bare}/`;
  const ports =
    "Add these to Clerk → Native applications → Allowlist for mobile SSO redirect:\n" +
    `${bare}\n${withSlash}`;
  const electron =
    origin.includes(":5173") || origin.includes(":4580")
      ? " Run Google/GitHub sign-in inside the Rig window (not Safari or Chrome)."
      : "";
  return ports + electron;
}

function clerkAllowedRedirectOrigins(): string[] {
  const origins = [
    "http://127.0.0.1:4580",
    "http://localhost:4580",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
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
      allowedRedirectProtocols={["http", "https"]}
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
    const origin = clerkSsoOrigin();
    const code = q.get("__clerk_error_code");
    const detail = code ? `Clerk reported: ${code}. ${clerkAllowlistHint(origin)}` : clerkAllowlistHint(origin);
    toast.error("Google or GitHub sign-in did not finish", { description: detail, duration: 14_000 });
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