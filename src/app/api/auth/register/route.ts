import { register } from "@/modules/auth/identity";
import { authFailure, authSuccess, readAuthBody } from "../response";

export async function POST(request: Request) {
  try {
    const user = await register(await readAuthBody(request));
    return authSuccess({ user, message: "注册成功，请等待管理员审核" }, 201);
  } catch (error) {
    return authFailure(error);
  }
}
