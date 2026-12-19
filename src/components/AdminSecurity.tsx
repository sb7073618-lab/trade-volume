"use client";

import { useEffect, useState } from "react";
import { adminPostJson } from "@/components/admin-api";

export type AdminSecurityState = {
  currentIp: string;
  ipWhitelistEnabled: boolean;
  ipWhitelist: string[];
  ipWhitelistFromEnv: boolean;
  securityResetActive: boolean;
  totpEnabled: boolean;
  totpPending: boolean;
  operationPasswordEnabled: boolean;
};

type TotpSetup = {
  secret: string;
  otpauthUrl: string;
  qrSvg: string;
};

export function AdminSecurity({
  busy,
  onBusy,
  onMessage,
  onSecurityChange,
}: {
  busy: boolean;
  onBusy: (value: boolean) => void;
  onMessage: (value: string) => void;
  onSecurityChange: (state: AdminSecurityState) => void;
}) {
  const [state, setState] = useState<AdminSecurityState | null>(null);
  const [whitelistText, setWhitelistText] = useState("");
  const [whitelistEnabled, setWhitelistEnabled] = useState(false);
  const [totpSetup, setTotpSetup] = useState<TotpSetup | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [currentOpPassword, setCurrentOpPassword] = useState("");
  const [nextOpPassword, setNextOpPassword] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/admin/security", { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const next = (await response.json()) as AdminSecurityState;
        if (cancelled) return;
        applyState(next);
      } catch {
        undefined;
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  function applyState(next: AdminSecurityState) {
    setState(next);
    setWhitelistEnabled(next.ipWhitelistEnabled);
    setWhitelistText(next.ipWhitelist.join("\n"));
    onSecurityChange(next);
  }

  async function run(fallback: string, action: () => Promise<void>) {
    if (busy) return;
    onBusy(true);
    onMessage("");
    try {
      await action();
    } catch (error) {
      const message = error instanceof Error ? error.message : fallback;
      if (message !== "已取消") onMessage(message);
    } finally {
      onBusy(false);
    }
  }

  async function saveWhitelist(event: React.FormEvent) {
    event.preventDefault();
    await run("白名单已保存", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/ip", {
        enabled: whitelistEnabled,
        whitelist: whitelistText,
      });
      applyState(next);
      onMessage(next.ipWhitelistEnabled ? "IP 白名单已启用" : "IP 白名单已保存");
    });
  }

  function fillCurrentIp() {
    const current = state?.currentIp ?? "";
    if (!current) {
      onMessage("暂时无法识别当前 IP");
      return;
    }
    const lines = whitelistText
      .split(/[\s,，;；]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!lines.includes(current)) lines.push(current);
    setWhitelistText(lines.join("\n"));
    onMessage("已填入当前 IP");
  }

  async function generateTotp() {
    await run("二维码已生成", async () => {
      const setup = await adminPostJson<TotpSetup>("/api/admin/security/totp/setup", {});
      setTotpSetup(setup);
      setTotpCode("");
      onMessage("请使用谷歌验证器扫描二维码，并输入 6 位验证码完成绑定");
    });
  }

  async function confirmTotp(event: React.FormEvent) {
    event.preventDefault();
    await run("谷歌验证已启用", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/totp/enable", { code: totpCode });
      applyState(next);
      setTotpSetup(null);
      setTotpCode("");
      onMessage("登录谷歌验证已启用");
    });
  }

  async function disableTotp(event: React.FormEvent) {
    event.preventDefault();
    await run("谷歌验证已关闭", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/totp/disable", { code: disableCode });
      applyState(next);
      setDisableCode("");
      onMessage("登录谷歌验证已关闭");
    });
  }

  async function copySecret() {
    if (!totpSetup?.secret) return;
    try {
      await navigator.clipboard.writeText(totpSetup.secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onMessage("复制失败，请手动选择密钥");
    }
  }

  async function saveOperationPassword(event: React.FormEvent) {
    event.preventDefault();
    await run("操作密码已保存", async () => {
      const enabled = state?.operationPasswordEnabled === true;
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/operation-password", {
        currentLoginPassword: loginPassword,
        currentOperationPassword: currentOpPassword,
        nextOperationPassword: nextOpPassword,
        disable: false,
      });
      applyState(next);
      setLoginPassword("");
      setCurrentOpPassword("");
      setNextOpPassword("");
      onMessage(enabled ? "操作密码已更新" : "操作密码已启用");
    });
  }

  async function disableOperationPassword() {
    await run("操作密码已关闭", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/operation-password", {
        currentOperationPassword: currentOpPassword,
        disable: true,
      });
      applyState(next);
      setCurrentOpPassword("");
      setNextOpPassword("");
      onMessage("操作密码已关闭");
    });
  }

  const qrSrc = totpSetup?.qrSvg
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(totpSetup.qrSvg)}`
    : "";

  return (
    <section className="panel">
      <h2>后台安全设置</h2>
      <p className="help">
        三项防护默认关闭，部署后可正常登录再逐步开启。若 IP 变更导致无法进入后台，可在 Railway
        环境变量中设置 <code>ADMIN_SECURITY_RESET=true</code> 临时关闭全部额外校验，或设置{" "}
        <code>ADMIN_IP_WHITELIST</code> 覆盖白名单后重新部署。
      </p>
      {state?.securityResetActive ? (
        <p className="banner">当前已启用 ADMIN_SECURITY_RESET，IP 白名单、谷歌验证和操作密码暂时全部跳过。</p>
      ) : null}

      <form onSubmit={(event) => void saveWhitelist(event)}>
        <h3 className="security-subhead">IP 白名单</h3>
        <p className="help">
          开启后，仅名单内的 IPv4、IPv6 或 IPv4 网段可以访问后台。当前检测到的 IP：
          <strong className="num"> {state?.currentIp || "未知"}</strong>
        </p>
        {state?.ipWhitelistFromEnv ? (
          <p className="banner">当前白名单由环境变量 ADMIN_IP_WHITELIST 覆盖，页面保存的名单暂不生效。</p>
        ) : null}
        <label className="field check-field" style={{ marginTop: 14 }}>
          <span>
            <input
              type="checkbox"
              checked={whitelistEnabled}
              onChange={(event) => setWhitelistEnabled(event.target.checked)}
            />
            启用 IP 白名单
          </span>
        </label>
        <label className="field" style={{ marginTop: 14 }}>
          允许访问的 IP / 网段
          <textarea
            value={whitelistText}
            rows={4}
            spellCheck={false}
            placeholder={"每行一个，例如\n1.2.3.4\n1.2.3.0/24"}
            onChange={(event) => setWhitelistText(event.target.value)}
          />
        </label>
        <div className="row-actions" style={{ marginTop: 14 }}>
          <button className="btn" type="button" disabled={busy} onClick={fillCurrentIp}>
            填入当前 IP
          </button>
          <button className="btn primary" type="submit" disabled={busy}>
            保存白名单
          </button>
        </div>
      </form>

      <div className="security-block">
        <h3 className="security-subhead">登录谷歌验证</h3>
        <p className="help">
          {state?.totpEnabled
            ? "已启用。登录后台时需要输入 Google Authenticator 中的 6 位验证码。"
            : "启用后，登录后台除管理密码外还需要 6 位谷歌验证码。"}
        </p>
        {state?.totpEnabled ? (
          <form onSubmit={(event) => void disableTotp(event)}>
            <label className="field" style={{ marginTop: 14 }}>
              当前 6 位谷歌验证码
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={disableCode}
                onChange={(event) => setDisableCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </label>
            <div className="row-actions" style={{ marginTop: 14 }}>
              <button className="btn danger" type="submit" disabled={busy}>
                关闭谷歌验证
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="row-actions" style={{ marginTop: 14 }}>
              <button className="btn" type="button" disabled={busy} onClick={() => void generateTotp()}>
                生成谷歌验证二维码
              </button>
            </div>
            {totpSetup ? (
              <form onSubmit={(event) => void confirmTotp(event)}>
                <div className="totp-setup">
                  {qrSrc ? <img className="totp-qr" src={qrSrc} alt="谷歌验证二维码" /> : null}
                  <div>
                    <p className="help">无法扫码时，可在验证器中手动输入以下密钥。</p>
                    <p className="totp-secret num">{totpSetup.secret}</p>
                    <button className="text-btn" type="button" onClick={() => void copySecret()}>
                      {copied ? "已复制" : "复制密钥"}
                    </button>
                  </div>
                </div>
                <label className="field" style={{ marginTop: 14 }}>
                  6位谷歌验证码
                  <input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  />
                </label>
                <div className="row-actions" style={{ marginTop: 14 }}>
                  <button className="btn primary" type="submit" disabled={busy}>
                    确认启用谷歌验证
                  </button>
                </div>
              </form>
            ) : null}
          </>
        )}
      </div>

      <form className="security-block" onSubmit={(event) => void saveOperationPassword(event)}>
        <h3 className="security-subhead">操作密码</h3>
        <p className="help">
          {state?.operationPasswordEnabled
            ? "已启用。之后每次保存、添加、编辑或删除都需要再次输入操作密码。"
            : "设置后，后台所有修改操作都需要额外验证操作密码。至少 6 位。"}
        </p>
        {state?.operationPasswordEnabled ? (
          <label className="field" style={{ marginTop: 14 }}>
            当前操作密码
            <input
              type="password"
              autoComplete="off"
              value={currentOpPassword}
              onChange={(event) => setCurrentOpPassword(event.target.value)}
            />
          </label>
        ) : (
          <label className="field" style={{ marginTop: 14 }}>
            当前登录密码
            <input
              type="password"
              autoComplete="current-password"
              value={loginPassword}
              onChange={(event) => setLoginPassword(event.target.value)}
            />
          </label>
        )}
        <label className="field" style={{ marginTop: 14 }}>
          {state?.operationPasswordEnabled ? "新操作密码" : "操作密码"}
          <input
            type="password"
            autoComplete="new-password"
            value={nextOpPassword}
            onChange={(event) => setNextOpPassword(event.target.value)}
          />
        </label>
        <div className="row-actions" style={{ marginTop: 14 }}>
          <button className="btn primary" type="submit" disabled={busy}>
            {state?.operationPasswordEnabled ? "更新操作密码" : "启用操作密码"}
          </button>
          {state?.operationPasswordEnabled ? (
            <button className="btn danger" type="button" disabled={busy} onClick={() => void disableOperationPassword()}>
              关闭操作密码
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
