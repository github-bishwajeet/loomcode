import { createClerkClient, verifyToken } from "@clerk/backend";
import type { AccountDevice, AccountSessionsResult } from "@rigcode/contracts";
import { clearAccount, linkAccount, loadAccount } from "./account.js";

function clerkClient() {
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!secretKey) throw new Error("Clerk isn’t configured on this Mac");
  return createClerkClient({ secretKey });
}

function clerkApiMessage(err: unknown, fallback: string) {
  if (!err || typeof err !== "object") return fallback;
  const e = err as {
    message?: string;
    errors?: Array<{ longMessage?: string; long_message?: string; message?: string }>;
  };
  return (
    e.errors?.[0]?.longMessage ||
    e.errors?.[0]?.long_message ||
    e.errors?.[0]?.message ||
    e.message ||
    fallback
  );
}

/** Verifies a Clerk session JWT and returns user id + session id. */
export async function verifyClerkJwtClaims(
  token: string,
): Promise<{ userId: string; sessionId: string | null } | null> {
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!secretKey || !token.trim()) return null;
  try {
    const payload = await verifyToken(token.trim(), { secretKey });
    const userId = typeof payload.sub === "string" ? payload.sub : null;
    if (!userId) return null;
    const sessionId = typeof payload.sid === "string" ? payload.sid : null;
    return { userId, sessionId };
  } catch {
    return null;
  }
}

/** Verifies a Clerk session JWT and returns the user id (`sub`). */
export async function verifyClerkJwt(token: string): Promise<string | null> {
  const claims = await verifyClerkJwtClaims(token);
  return claims?.userId ?? null;
}

/**
 * Resolve the linked Clerk user for account management (password, profile, devices).
 *
 * Desktop Google/GitHub sign-in often only has a short-lived handoff JWT (or none once it
 * expires) even though the Mac is already linked. The local Rig server is already trusted for
 * loopback clients, so we fall back to the linked user id when the JWT is missing/expired.
 * A valid JWT for a *different* user is still rejected.
 */
async function requireLinkedClerkUser(clerkJwt?: string | null) {
  const account = loadAccount();
  if (!account) throw new Error("No Rig account linked on this Mac");
  const token = clerkJwt?.trim() || "";
  if (token) {
    const claims = await verifyClerkJwtClaims(token);
    if (claims) {
      if (claims.userId !== account.userId) {
        throw new Error("Sign in again, then retry");
      }
      return { account, userId: claims.userId, sessionId: claims.sessionId, clerk: clerkClient() };
    }
    // Expired / unreadable JWT — continue with the linked account below.
  }
  return {
    account,
    userId: account.userId,
    sessionId: null as string | null,
    clerk: clerkClient(),
  };
}

/**
 * True when the JWT belongs to the account linked on this Mac.
 * Used for LAN mobile access without the pairing code.
 */
export async function clerkJwtMatchesLinkedAccount(token: string): Promise<boolean> {
  const account = loadAccount();
  if (!account) return false;
  const sub = await verifyClerkJwt(token);
  return !!sub && sub === account.userId;
}

/** Optional: fetch public profile fields after link (best-effort). */
export async function fetchClerkUser(userId: string): Promise<{
  email: string | null;
  name: string | null;
  imageUrl: string | null;
} | null> {
  try {
    const clerk = clerkClient();
    const user = await clerk.users.getUser(userId);
    const email =
      user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress ??
      user.emailAddresses[0]?.emailAddress ??
      null;
    const name =
      [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.username || null;
    return { email, name, imageUrl: user.imageUrl ?? null };
  } catch {
    return null;
  }
}

/** Active devices for the linked Clerk user (Backend API — avoids FAPI 403s). */
export async function listAccountSessions(
  clerkJwt?: string | null,
): Promise<AccountSessionsResult> {
  const { clerk, userId, sessionId } = await requireLinkedClerkUser(clerkJwt);
  try {
    const [user, listed] = await Promise.all([
      clerk.users.getUser(userId),
      clerk.sessions.getSessionList({ userId, status: "active" }),
    ]);
    const sessions: AccountDevice[] = listed.data.map((s) => {
      const a = s.latestActivity;
      return {
        id: s.id,
        current: sessionId ? s.id === sessionId : false,
        lastActiveAt: s.lastActiveAt,
        browserName: a?.browserName ?? null,
        browserVersion: a?.browserVersion ?? null,
        deviceType: a?.deviceType ?? null,
        isMobile: Boolean(a?.isMobile),
        ipAddress: a?.ipAddress ?? null,
        city: a?.city ?? null,
        country: a?.country ?? null,
      };
    });
    return {
      sessions,
      passwordEnabled: Boolean(user.passwordEnabled),
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
    };
  } catch (err) {
    throw new Error(clerkApiMessage(err, "Couldn't load devices"));
  }
}

export async function revokeAccountSession(clerkJwt: string | null | undefined, sessionId: string) {
  const { clerk, userId, sessionId: currentId } = await requireLinkedClerkUser(clerkJwt);
  if (currentId && sessionId === currentId) {
    throw new Error("Can't revoke this Mac’s session — use Sign out instead");
  }
  try {
    const session = await clerk.sessions.getSession(sessionId);
    if (session.userId !== userId) throw new Error("Session doesn’t belong to this account");
    await clerk.sessions.revokeSession(sessionId);
  } catch (err) {
    throw new Error(clerkApiMessage(err, "Couldn't revoke device"));
  }
  return listAccountSessions(clerkJwt);
}

export async function updateAccountProfile(
  clerkJwt: string | null | undefined,
  firstName: string,
  lastName: string,
) {
  const { clerk, userId, account } = await requireLinkedClerkUser(clerkJwt);
  try {
    const user = await clerk.users.updateUser(userId, {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
    });
    const email =
      user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress ??
      user.emailAddresses[0]?.emailAddress ??
      account.email;
    const name =
      [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
      user.username ||
      account.name;
    linkAccount({
      userId,
      email,
      name,
      imageUrl: user.imageUrl ?? account.imageUrl,
      provider: account.provider,
    });
    return {
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
      name,
    };
  } catch (err) {
    throw new Error(clerkApiMessage(err, "Couldn't update profile"));
  }
}

export async function setAccountPassword(
  clerkJwt: string | null | undefined,
  password: string,
  signOutOfOtherSessions?: boolean,
) {
  const { clerk, userId } = await requireLinkedClerkUser(clerkJwt);
  try {
    await clerk.users.updateUser(userId, {
      password,
      signOutOfOtherSessions: Boolean(signOutOfOtherSessions),
    });
  } catch (err) {
    throw new Error(clerkApiMessage(err, "Couldn't save password"));
  }
  return { passwordEnabled: true };
}

export async function deleteClerkAccount(clerkJwt?: string | null) {
  const { clerk, userId } = await requireLinkedClerkUser(clerkJwt);
  try {
    await clerk.users.deleteUser(userId);
  } catch (err) {
    throw new Error(clerkApiMessage(err, "Couldn't delete account"));
  }
  clearAccount();
  return { deleted: true as const };
}
