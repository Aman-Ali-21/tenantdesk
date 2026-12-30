import { toErrorResponse } from "@/lib/errors";
import type { Logger } from "@/lib/logger";
import type { Auth } from "./auth";

/** The library lets some failures escape, such as Redis being down. Next.js would log them raw. */
export async function handleAuthRequest(auth: Auth, request: Request, logger: Logger): Promise<Response> {
  try {
    return await auth.handler(request);
  } catch (error) {
    return toErrorResponse(error, { requestId: crypto.randomUUID(), logger });
  }
}
