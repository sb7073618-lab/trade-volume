"use client";

import { useState } from "react";
import { RATE_LIMIT_MESSAGE } from "@/lib/messages";

export function LoginScreen({
  configured,
  totpRequired = false,
}: {
  configured: boolean;
  totpRequired?: boolean;
}) {
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!configured || pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(totpRequired ? { password, totp } : { password }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(response.status === 429 ? data.error || RATE_LIMIT_MESSAGE : data.error || "登录失败");
        setPending(false);
        return;
      }
      window.location.assign("/admin");
    } catch {
      setError("登录失败");
      setPending(false);
    }
  }

  return (
    <main className="login-wrap">
      <section className="login-card">
        <h1>配置管理</h1>
        {configured ? (
          <form onSubmit={(event) => void onSubmit(event)}>
            <p>{totpRequired ? "请输入管理密码和 6 位谷歌验证码。" : "请输入管理密码。"}</p>
            <label className="field">
              管理密码
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {totpRequired ? (
              <label className="field">
                6位谷歌验证码
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  spellCheck={false}
                  value={totp}
                  onChange={(event) => setTotp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                />
              </label>
            ) : null}
            {error ? <p className="banner">{error}</p> : null}
            <button className="btn primary" type="submit" disabled={pending}>
              {pending ? "正在进入" : "进入后台"}
            </button>
          </form>
        ) : (
          <p>管理通道尚未启用，暂时无法登录。</p>
        )}
        <p>
          <a className="text-btn" href="/">
            返回展示页
          </a>
        </p>
      </section>
    </main>
  );
}
