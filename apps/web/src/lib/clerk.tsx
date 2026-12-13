import { ClerkProvider, HandleSSOCallback } from "@clerk/react";
import type { ReactNode } from "react";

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

export function RigClerkProvider({ children }: { children: ReactNode }) {
  if (!clerkEnabled()) return children;
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      afterSignOutUrl="/"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
    >
      {isClerkSsoCallback() ? <SsoCallbackGate>{children}</SsoCallbackGate> : children}
    </ClerkProvider>
  );
}

/** Finish OAuth, then land on `/` without SSO query params. */
function SsoCallbackGate({ children: _children }: { children: ReactNode }) {
  const goHome = () => {
    window.location.replace("/");
  };
  return (
    <HandleSSOCallback
      navigateToApp={() => goHome()}
      navigateToSignIn={() => goHome()}
      navigateToSignUp={() => goHome()}
    />
  );
}
