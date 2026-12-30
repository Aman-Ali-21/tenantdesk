import { AppError } from "@/lib/errors";
import type { Auth } from "./auth";

export type CurrentUser = { id: string; name: string; email: string };

/** Always checks the database, so signing out or resetting a password takes effect at once. */
export async function findCurrentUser(auth: Auth, headers: Headers): Promise<CurrentUser | undefined> {
  const session = await auth.api.getSession({
    headers,
    // This call cannot renew the browser's cookie, so it must not renew the stored session either.
    query: { disableRefresh: true },
  });
  if (!session) return undefined;
  const { id, name, email } = session.user;
  return { id, name, email };
}

export async function requireUser(auth: Auth, headers: Headers): Promise<CurrentUser> {
  const user = await findCurrentUser(auth, headers);
  if (!user) throw new AppError("UNAUTHENTICATED", "Please sign in.");
  return user;
}
