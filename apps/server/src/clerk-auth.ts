import { createClerkClient, verifyToken } from "@clerk/backend";
import { loadAccount } from "./account.js";

/** Verifies a Clerk session JWT and returns the user id (`sub`). */
export async function verifyClerkJwt(token: string): Promise<string | null> {
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!secretKey || !token.trim()) return null;
  try {
    const payload = await verifyToken(token.trim(), { secretKey });
    const sub = typeof payload.sub === "string" ? payload.sub : null;
    return sub;
  } catch {
    return null;
  }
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
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!secretKey) return null;
  try {
    const clerk = createClerkClient({ secretKey });
    const user = await clerk.users.getUser(userId);
    const email =
      user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress ??
      user.emailAddresses[0]?.emailAddress ??
      null;
    const name =
      [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
      user.username ||
      null;
    return { email, name, imageUrl: user.imageUrl ?? null };
  } catch {
    return null;
  }
}
