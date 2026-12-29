import { requireLogin } from "@/lib/auth";
import { userDirectory } from "@/modules/auth/directory";
import { createMember, removeMember, updateMember } from "@/modules/auth/members";
import { authFailure, authSuccess, readAuthBody } from "../auth/response";

async function handle(request: Request) {
  try {
    const login = await requireLogin();
    const params = new URL(request.url).searchParams;
    if (request.method === "GET") return authSuccess(userDirectory(login, params));
    if (request.method === "DELETE") return authSuccess(removeMember(login, params));
    const input = await readAuthBody(request);
    if (request.method === "POST") return authSuccess(await createMember(login, input), 201);
    return authSuccess(await updateMember(login, input));
  } catch (error) {
    return authFailure(error);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
