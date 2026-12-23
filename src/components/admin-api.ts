export const OPERATION_PASSWORD_HEADER = "x-operation-password";

type OperationGate = {
  enabled: boolean;
  prompt: (error?: string) => Promise<string | null>;
};

let gate: OperationGate = {
  enabled: false,
  prompt: async () => null,
};

export function setAdminOperationGate(next: OperationGate): void {
  gate = next;
}

export function operationPasswordEnabled(): boolean {
  return gate.enabled;
}

function skipOperationPassword(url: string): boolean {
  return (
    url.includes("/api/admin/login") ||
    url.includes("/api/admin/logout") ||
    url.includes("/api/admin/security/operation-password")
  );
}

export async function adminFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const skip = skipOperationPassword(url) || (init.method ?? "GET").toUpperCase() === "GET";
  let lastError = "";
  for (;;) {
    const headers = new Headers(init.headers);
    if (!skip && gate.enabled) {
      const password = await gate.prompt(lastError);
      if (password === null) throw new Error("已取消");
      headers.set(OPERATION_PASSWORD_HEADER, password);
    }
    const response = await fetch(url, { ...init, headers });
    if (!skip && gate.enabled && (response.status === 403 || response.status === 429)) {
      const data = (await response.clone().json().catch(() => ({}))) as { error?: string };
      if (data.error === "操作密码错误" || data.error === "请输入操作密码") {
        lastError = data.error;
        continue;
      }
    }
    return response;
  }
}

export async function adminPostJson<T>(url: string, body: unknown): Promise<T> {
  const response = await adminFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(response.status === 429 ? data.error || "请求过于频繁，请稍后再试" : data.error || "保存失败");
  }
  return data;
}
