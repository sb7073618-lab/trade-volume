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

type SectionKey = "ip" | "totp" | "op";

type SectionNote = {
  text: string;
  error: boolean;
};

const EMPTY_NOTES: Record<SectionKey, SectionNote> = {
  ip: { text: "", error: false },
  totp: { text: "", error: false },
  op: { text: "", error: false },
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
  const [pending, setPending] = useState<SectionKey | null>(null);
  const [notes, setNotes] = useState<Record<SectionKey, SectionNote>>(EMPTY_NOTES);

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

  function setNote(section: SectionKey, text: string, error = false) {
    setNotes((current) => ({ ...current, [section]: { text, error } }));
    onMessage(text);
  }

  async function run(section: SectionKey, fallback: string, action: () => Promise<void>) {
    if (busy || pending) return;
    onBusy(true);
    setPending(section);
    setNote(section, "");
    try {
      await action();
    } catch (error) {
      const message = friendlyError(error, fallback);
      if (message !== "已取消") setNote(section, message, true);
    } finally {
      setPending(null);
      onBusy(false);
    }
  }

  async function saveWhitelist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const enabled = namedChecked(form, "ipWhitelistEnabled", whitelistEnabled);
    const whitelist = namedValue(form, "ipWhitelist", whitelistText);
    setWhitelistEnabled(enabled);
    setWhitelistText(whitelist);
    await run("ip", "白名单已保存", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/ip", {
        enabled,
        whitelist,
      });
      applyState(next);
      setNote("ip", next.ipWhitelistEnabled ? "IP 白名单已启用" : "IP 白名单已保存");
    });
  }

  function fillCurrentIp() {
    const current = state?.currentIp ?? "";
    if (!current) {
      setNote("ip", "暂时无法识别当前 IP", true);
      return;
    }
    const lines = whitelistText
      .split(/[\s,，;；]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!lines.includes(current)) lines.push(current);
    setWhitelistText(lines.join("\n"));
    setNote("ip", "已填入当前 IP");
  }

  async function generateTotp() {
    await run("totp", "二维码已生成", async () => {
      const setup = await adminPostJson<TotpSetup>("/api/admin/security/totp/setup", {});
      setTotpSetup(setup);
      setTotpCode("");
      setNote("totp", "请使用谷歌验证器扫描二维码，并输入 6 位验证码完成绑定");
    });
  }

  async function confirmTotp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = namedValue(event.currentTarget, "totpEnableCode", totpCode).replace(/\D/g, "").slice(0, 6);
    setTotpCode(code);
    await run("totp", "谷歌验证已启用", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/totp/enable", { code });
      applyState(next);
      setTotpSetup(null);
      setTotpCode("");
      setNote("totp", "登录谷歌验证已启用");
    });
  }

  async function disableTotp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = namedValue(event.currentTarget, "totpDisableCode", disableCode).replace(/\D/g, "").slice(0, 6);
    setDisableCode(code);
    await run("totp", "谷歌验证已关闭", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/totp/disable", { code });
      applyState(next);
      setDisableCode("");
      setNote("totp", "登录谷歌验证已关闭");
    });
  }

  async function copySecret() {
    if (!totpSetup?.secret) return;
    try {
      await navigator.clipboard.writeText(totpSetup.secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setNote("totp", "复制失败，请手动选择密钥", true);
    }
  }

  async function saveOperationPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const enabled = state?.operationPasswordEnabled === true;
    const nextLoginPassword = namedValue(form, "currentLoginPassword", loginPassword);
    const nextCurrentOpPassword = namedValue(form, "currentOperationPassword", currentOpPassword);
    const nextPassword = namedValue(form, "nextOperationPassword", nextOpPassword);
    setLoginPassword(nextLoginPassword);
    setCurrentOpPassword(nextCurrentOpPassword);
    setNextOpPassword(nextPassword);

    if (!enabled && nextLoginPassword === "") {
      setNote("op", "请输入当前登录密码", true);
      return;
    }
    if (enabled && nextCurrentOpPassword === "") {
      setNote("op", "请输入当前操作密码", true);
      return;
    }
    if (nextPassword.length < 6) {
      setNote("op", enabled ? "新操作密码至少 6 位" : "操作密码至少 6 位", true);
      return;
    }

    await run("op", "操作密码已保存", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/operation-password", {
        currentLoginPassword: nextLoginPassword,
        currentOperationPassword: nextCurrentOpPassword,
        nextOperationPassword: nextPassword,
        disable: false,
      });
      applyState(next);
      setLoginPassword("");
      setCurrentOpPassword("");
      setNextOpPassword("");
      setNote("op", enabled ? "操作密码已更新" : "操作密码已启用");
    });
  }

  async function disableOperationPassword(form: HTMLFormElement | null) {
    const nextCurrentOpPassword = form
      ? namedValue(form, "currentOperationPassword", currentOpPassword)
      : currentOpPassword;
    setCurrentOpPassword(nextCurrentOpPassword);
    if (nextCurrentOpPassword === "") {
      setNote("op", "请输入当前操作密码", true);
      return;
    }
    await run("op", "操作密码已关闭", async () => {
      const next = await adminPostJson<AdminSecurityState>("/api/admin/security/operation-password", {
        currentOperationPassword: nextCurrentOpPassword,
        disable: true,
      });
      applyState(next);
      setCurrentOpPassword("");
      setNextOpPassword("");
      setNote("op", "操作密码已关闭");
    });
  }

  const qrSrc = totpSetup?.qrSvg
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(totpSetup.qrSvg)}`
    : "";
  const locked = busy || pending !== null;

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
              name="ipWhitelistEnabled"
              checked={whitelistEnabled}
              onChange={(event) => setWhitelistEnabled(event.target.checked)}
            />
            启用 IP 白名单
          </span>
        </label>
        <label className="field" style={{ marginTop: 14 }}>
          允许访问的 IP / 网段
          <textarea
            name="ipWhitelist"
            value={whitelistText}
            rows={4}
            spellCheck={false}
            placeholder={"每行一个，例如\n1.2.3.4\n1.2.3.0/24"}
            onChange={(event) => setWhitelistText(event.target.value)}
          />
        </label>
        <div className="row-actions" style={{ marginTop: 14 }}>
          <button className="btn" type="button" disabled={locked} onClick={fillCurrentIp}>
            填入当前 IP
          </button>
          <button className="btn primary" type="submit" disabled={locked}>
            {pending === "ip" ? "正在提交..." : "保存白名单"}
          </button>
        </div>
        <SectionFeedback note={notes.ip} />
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
                name="totpDisableCode"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={disableCode}
                onChange={(event) => setDisableCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                onInput={(event) => setDisableCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))}
              />
            </label>
            <div className="row-actions" style={{ marginTop: 14 }}>
              <button className="btn danger" type="submit" disabled={locked}>
                {pending === "totp" ? "正在提交..." : "关闭谷歌验证"}
              </button>
            </div>
            <SectionFeedback note={notes.totp} />
          </form>
        ) : (
          <>
            <div className="row-actions" style={{ marginTop: 14 }}>
              <button className="btn" type="button" disabled={locked} onClick={() => void generateTotp()}>
                {pending === "totp" && !totpSetup ? "正在提交..." : "生成谷歌验证二维码"}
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
                    name="totpEnableCode"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    onInput={(event) => setTotpCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))}
                  />
                </label>
                <div className="row-actions" style={{ marginTop: 14 }}>
                  <button className="btn primary" type="submit" disabled={locked}>
                    {pending === "totp" ? "正在提交..." : "确认启用谷歌验证"}
                  </button>
                </div>
                <SectionFeedback note={notes.totp} />
              </form>
            ) : (
              <SectionFeedback note={notes.totp} />
            )}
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
        <input
          type="text"
          name="username"
          autoComplete="username"
          defaultValue="admin"
          hidden
          readOnly
          tabIndex={-1}
          aria-hidden="true"
        />
        {state?.operationPasswordEnabled ? (
          <label className="field" style={{ marginTop: 14 }}>
            当前操作密码
            <input
              type="password"
              name="currentOperationPassword"
              autoComplete="off"
              value={currentOpPassword}
              onChange={(event) => setCurrentOpPassword(event.target.value)}
              onInput={(event) => setCurrentOpPassword(event.currentTarget.value)}
            />
          </label>
        ) : (
          <label className="field" style={{ marginTop: 14 }}>
            当前登录密码
            <input
              type="password"
              name="currentLoginPassword"
              autoComplete="current-password"
              value={loginPassword}
              onChange={(event) => setLoginPassword(event.target.value)}
              onInput={(event) => setLoginPassword(event.currentTarget.value)}
            />
          </label>
        )}
        <label className="field" style={{ marginTop: 14 }}>
          {state?.operationPasswordEnabled ? "新操作密码" : "操作密码"}
          <input
            type="password"
            name="nextOperationPassword"
            autoComplete="new-password"
            value={nextOpPassword}
            onChange={(event) => setNextOpPassword(event.target.value)}
            onInput={(event) => setNextOpPassword(event.currentTarget.value)}
          />
        </label>
        <div className="row-actions" style={{ marginTop: 14 }}>
          <button className="btn primary" type="submit" disabled={locked}>
            {pending === "op" ? "正在提交..." : state?.operationPasswordEnabled ? "更新操作密码" : "启用操作密码"}
          </button>
          {state?.operationPasswordEnabled ? (
            <button
              className="btn danger"
              type="button"
              disabled={locked}
              onClick={(event) => void disableOperationPassword(event.currentTarget.form)}
            >
              {pending === "op" ? "正在提交..." : "关闭操作密码"}
            </button>
          ) : null}
        </div>
        <SectionFeedback note={notes.op} />
      </form>
    </section>
  );
}

function SectionFeedback({ note }: { note: SectionNote }) {
  if (!note.text) return null;
  return (
    <p className={note.error ? "status-line error security-feedback" : "status-line security-feedback"} role="status">
      {note.text}
    </p>
  );
}

function namedValue(form: HTMLFormElement, name: string, fallback: string): string {
  const field = form.elements.namedItem(name);
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return field.value;
  return fallback;
}

function namedChecked(form: HTMLFormElement, name: string, fallback: boolean): boolean {
  const field = form.elements.namedItem(name);
  if (field instanceof HTMLInputElement) return field.checked;
  return fallback;
}

function friendlyError(error: unknown, fallback: string): string {
  if (error instanceof TypeError) return "网络错误，请稍后重试";
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
