import { assertAdminIp, requireOperationPassword } from "@/lib/admin-security";
import { passwordConfigured, readCookie, sessionValid, writeAllowed } from "@/lib/auth";
import { HttpError } from "@/lib/validators";

export async function requireAdmin(
  req: Request,
  write: boolean,
  options?: { operationPassword?: boolean },
): Promise<void> {
  await assertAdminIp(req);
  if (write && !writeAllowed(req)) throw new HttpError(403, "请求被拒绝");
  if (!passwordConfigured()) throw new HttpError(403, "管理通道尚未启用");
  if (!(await sessionValid(readCookie(req.headers.get("cookie"))))) throw new HttpError(401, "请先登录");
  if (write && options?.operationPassword !== false) await requireOperationPassword(req);
}
