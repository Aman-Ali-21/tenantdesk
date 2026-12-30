import { getLogger } from "@/lib/logger";
import { getAuth } from "@/modules/auth/auth";
import { handleAuthRequest } from "@/modules/auth/handler";

const handle = (request: Request): Promise<Response> => handleAuthRequest(getAuth(), request, getLogger());

export { handle as GET, handle as POST };
