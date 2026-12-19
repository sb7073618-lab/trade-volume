"use client";

import { useEffect, useRef, useState } from "react";
import { adminPostJson, setAdminOperationGate } from "@/components/admin-api";
import { AdminSecurity, type AdminSecurityState } from "@/components/AdminSecurity";
import { GuaranteeAdmin } from "@/components/GuaranteeAdmin";
import { formatAmount } from "@/lib/format";
import type { AddressMode, AdminAddress, AdminState, DisplaySettings } from "@/lib/types";
import { visibleLogo } from "@/lib/validators";

const MODES: { value: AddressMode; label: string }[] = [
  { value: "both", label: "双向统计" },
  { value: "inflow", label: "仅统计收款" },
  { value: "outflow", label: "仅统计出款" },
];

export function AdminConsole({ initial }: { initial: AdminState }) {
  const [live, setLive] = useState(initial);
  const [settings, setSettings] = useState<DisplaySettings>(pickSettings(initial));
  const [urlField, setUrlField] = useState(initial.logoUrl.startsWith("http") ? initial.logoUrl : "");
  const [draft, setDraft] = useState({ addresses: "", note: "", mode: "both" as AddressMode });
  const [apiKey, setApiKey] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [operationPasswordEnabled, setOperationPasswordEnabled] = useState(false);
  const [opModalOpen, setOpModalOpen] = useState(false);
  const [opPassword, setOpPassword] = useState("");
  const [opError, setOpError] = useState("");
  const opWaiter = useRef<{ resolve: (value: string | null) => void } | null>(null);

  useEffect(() => {
    setAdminOperationGate({
      enabled: operationPasswordEnabled,
      prompt: (error) =>
        new Promise((resolve) => {
          opWaiter.current = { resolve };
          setOpError(error ?? "");
          setOpPassword("");
          setOpModalOpen(true);
        }),
    });
    return () => {
      setAdminOperationGate({ enabled: false, prompt: async () => null });
    };
  }, [operationPasswordEnabled]);

  function finishOperationPrompt(value: string | null) {
    const waiter = opWaiter.current;
    opWaiter.current = null;
    setOpModalOpen(false);
    setOpPassword("");
    waiter?.resolve(value);
  }
  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const response = await fetch("/api/admin/state", { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const next = (await response.json()) as AdminState;
        setLive((current) => mergeAdminPoll(current, next));
      } catch {
        undefined;
      }
    }
    const delay = live.syncing ? 1500 : 20000;
    const timer = window.setInterval(() => void poll(), delay);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [live.syncing]);

  function applyState(next: AdminState, note: string) {
    setLive(next);
    setSettings(pickSettings(next));
    setUrlField(next.logoUrl.startsWith("http") ? next.logoUrl : "");
    setMessage(note);
  }

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    await run("展示设置已保存", async () => {
      const next = await adminPostJson<AdminState>("/api/admin/settings", settings);
      applyState(next, "展示设置已保存");
    });
  }

  async function addAddresses(event: React.FormEvent) {
    event.preventDefault();
    await run("地址已添加", async () => {
      const next = await adminPostJson<AdminState>("/api/admin/addresses", draft);
      applyState(next, next.syncing ? "地址已添加，正在同步当日链上流水" : "地址已添加，并已按当日链上流水重新汇总");
      setDraft({ addresses: "", note: "", mode: "both" });
    });
  }

  async function saveAddress(item: AdminAddress) {
    await run("地址已更新", async () => {
      const next = await adminPostJson<AdminState>("/api/admin/addresses/update", {
        id: item.id,
        address: item.address,
        note: item.note,
        enabled: item.enabled,
        mode: item.mode,
      });
      applyState(next, next.syncing ? "地址已更新，正在同步当日链上流水" : "地址已更新");
    });
  }

  async function removeAddress(id: number) {
    await run("地址已删除", async () => {
      const next = await adminPostJson<AdminState>("/api/admin/addresses/delete", { id });
      applyState(next, next.syncing ? "地址已删除，正在同步当日链上流水" : "地址已删除");
    });
  }

  async function saveOptions(excludeInternal: boolean) {
    await run("汇总选项已保存", async () => {
      const next = await adminPostJson<AdminState>("/api/admin/options", { excludeInternal });
      applyState(next, "汇总选项已保存");
    });
  }

  async function saveApiKey(event: React.FormEvent) {
    event.preventDefault();
    await run("API Key 已保存", async () => {
      const next = await adminPostJson<AdminState>("/api/admin/trongrid", { apiKey });
      applyState(next, apiKey.trim() ? "API Key 已保存" : "已清除后台保存的 API Key");
      setApiKey("");
    });
  }

  async function testSync() {
    await run("同步完成", async () => {
      const next = await adminPostJson<AdminState>("/api/admin/sync", {});
      applyState(next, next.syncing ? "正在同步当日链上流水" : next.syncStatus === "error" ? next.syncMessage || "同步未完成" : "已完成当日链上同步");
    });
  }

  async function run(fallback: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      const text = error instanceof Error ? error.message : fallback;
      if (text !== "已取消") setMessage(text);
    } finally {
      setBusy(false);
    }
  }

  function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 512 * 1024) {
      setMessage("图片不能超过 512KB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSettings((current) => ({ ...current, logoUrl: String(reader.result || "") }));
      setUrlField("");
      setMessage("");
    };
    reader.readAsDataURL(file);
  }

  function patchAddress(id: number, patch: Partial<AdminAddress>) {
    setLive((current) => ({
      ...current,
      addresses: current.addresses.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  }

  const logo = visibleLogo(settings.logoUrl);

  return (
    <main className="shell admin-shell">
      <header className="admin-top">
        <div>
          <h1>配置管理</h1>
          <p className="quiet">首页数字来自已启用地址在北京时间当日的 TRC20-USDT 链上流水，保存后立即重新汇总。</p>
        </div>
        <div className="admin-actions">
          <a className="text-btn" href="/">
            返回展示页
          </a>
          <button
            className="text-btn"
            type="button"
            onClick={() => {
              void fetch("/api/admin/logout", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: "{}",
              }).then(() => window.location.assign("/admin"));
            }}
          >
            退出登录
          </button>
        </div>
      </header>
      <p className="status-line" role="status">
        {message}
      </p>

      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>当日汇总</h2>
            <button className="btn" type="button" disabled={busy} onClick={() => void testSync()}>
              测试同步
            </button>
          </div>
          <div className="preview-grid">
            <article className="preview-card">
              <h3>今日总交易量</h3>
              <p>
                <strong className="num">{formatAmount(live.total, live.currency, live.decimals)}</strong>
              </p>
            </article>
            <article className="preview-card">
              <h3>收款充值 / 出款</h3>
              <p>
                收款 <strong className="num">{formatAmount(live.inflow, live.currency, live.decimals)}</strong>
              </p>
              <p>
                出款 <strong className="num">{formatAmount(live.outflow, live.currency, live.decimals)}</strong>
              </p>
            </article>
          </div>
          <p className="help">
            {live.syncStatus === "error"
              ? live.syncMessage || "链上数据暂时无法读取"
              : live.syncing
                ? "正在后台同步当日链上流水，页面可继续操作。"
                : live.addresses.some((item) => item.enabled)
                  ? "以上为已启用地址当日真实链上流水之和。"
                  : "尚未启用地址时，首页显示 0.00 USDT。"}
          </p>
        </section>

        <form className="panel" onSubmit={(event) => void addAddresses(event)}>
          <h2>TRON 地址</h2>
          <p className="help">
            每行一个地址，也可以一次粘贴多行。地址只保存在服务端，首页和公开接口不会返回地址、备注或交易哈希。默认双向统计：转入计入收款充值，转出计入出款。
          </p>
          <label className="field" style={{ marginTop: 14 }}>
            地址
            <textarea
              value={draft.addresses}
              rows={4}
              spellCheck={false}
              placeholder="T 开头的 34 位地址，可粘贴多行"
              onChange={(event) => setDraft({ ...draft, addresses: event.target.value })}
            />
          </label>
          <div className="grid-2" style={{ marginTop: 14 }}>
            <label className="field">
              备注
              <input
                value={draft.note}
                maxLength={40}
                placeholder="可选"
                onChange={(event) => setDraft({ ...draft, note: event.target.value })}
              />
            </label>
            <label className="field">
              统计方式
              <select
                value={draft.mode}
                onChange={(event) => setDraft({ ...draft, mode: event.target.value as AddressMode })}
              >
                {MODES.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="row-actions" style={{ marginTop: 14 }}>
            <button className="btn primary" type="submit" disabled={busy}>
              添加地址
            </button>
          </div>
          <div className="address-list">
            {live.addresses.length === 0 ? <p className="quiet">还没有配置地址。</p> : null}
            {live.addresses.map((item) => (
              <article className="address-row" key={item.id}>
                <div className="grid-2">
                  <label className="field">
                    地址
                    <input
                      value={item.address}
                      spellCheck={false}
                      onChange={(event) => patchAddress(item.id, { address: event.target.value.trim() })}
                    />
                  </label>
                  <label className="field">
                    备注
                    <input
                      value={item.note}
                      maxLength={40}
                      onChange={(event) => patchAddress(item.id, { note: event.target.value })}
                    />
                  </label>
                  <label className="field">
                    统计方式
                    <select
                      value={item.mode}
                      onChange={(event) => patchAddress(item.id, { mode: event.target.value as AddressMode })}
                    >
                      {MODES.map((mode) => (
                        <option key={mode.value} value={mode.value}>
                          {mode.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field check-field">
                    <span>
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(event) => patchAddress(item.id, { enabled: event.target.checked })}
                      />
                      启用统计
                    </span>
                  </label>
                </div>
                <p className="quiet">
                  当日收款 {formatAmount(item.inflow, live.currency, live.decimals)} · 当日出款{" "}
                  {formatAmount(item.outflow, live.currency, live.decimals)}
                </p>
                <div className="row-actions">
                  <button className="btn" type="button" disabled={busy} onClick={() => void saveAddress(item)}>
                    保存
                  </button>
                  <button className="btn danger" type="button" disabled={busy} onClick={() => void removeAddress(item.id)}>
                    删除
                  </button>
                </div>
              </article>
            ))}
          </div>
        </form>

        <section className="panel">
          <h2>汇总选项</h2>
          <label className="field check-field" style={{ marginTop: 14 }}>
            <span>
              <input
                type="checkbox"
                checked={live.excludeInternal}
                disabled={busy}
                onChange={(event) => void saveOptions(event.target.checked)}
              />
              排除已配置地址之间的内部互转
            </span>
          </label>
          <p className="help">开启后，转出方和转入方都在已配置地址中的转账不计入收款或出款，避免多地址归集时重复计算。同一笔交易按交易标识去重。</p>
        </section>

        <form className="panel" onSubmit={(event) => void saveApiKey(event)}>
          <h2>TronGrid API Key</h2>
          <p className="help">
            可选。未配置时使用公开接口。
            {live.apiKeyFromEnv
              ? " 当前已使用环境变量中的 Key。"
              : live.apiKeyConfigured
                ? " 后台已保存 Key，页面不会回显。"
                : " 当前未配置 Key。"}
          </p>
          <label className="field" style={{ marginTop: 14 }}>
            API Key
            <input
              type="password"
              value={apiKey}
              autoComplete="off"
              spellCheck={false}
              placeholder={live.apiKeyConfigured ? "留空并保存可清除后台 Key" : "可选"}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </label>
          <div className="row-actions" style={{ marginTop: 14 }}>
            <button className="btn primary" type="submit" disabled={busy}>
              保存 API Key
            </button>
          </div>
        </form>

        <form className="panel" onSubmit={(event) => void saveSettings(event)}>
          <h2>页面展示设置</h2>
          <div className="grid-2" style={{ marginTop: 16 }}>
            <label className="field">
              网站名称
              <input
                value={settings.title}
                maxLength={40}
                placeholder="留空则首页不显示名称"
                onChange={(event) => setSettings({ ...settings, title: event.target.value })}
              />
            </label>
            <label className="field">
              副标题
              <input
                value={settings.subtitle}
                maxLength={80}
                placeholder="留空则不显示"
                onChange={(event) => setSettings({ ...settings, subtitle: event.target.value })}
              />
            </label>
            <label className="field">
              货币单位
              <input
                value={settings.currency}
                maxLength={12}
                spellCheck={false}
                onChange={(event) => setSettings({ ...settings, currency: event.target.value })}
              />
            </label>
            <label className="field">
              小数位数
              <select
                value={String(settings.decimals)}
                onChange={(event) =>
                  setSettings({ ...settings, decimals: event.target.value === "0" ? 0 : 2 })
                }
              >
                <option value="2">保留两位小数</option>
                <option value="0">不显示小数</option>
              </select>
            </label>
          </div>
          <div className="field" style={{ marginTop: 14 }}>
            品牌标识
            <div className="logo-tools">
              {logo ? <img className="logo-preview" src={logo} alt="" /> : <span className="quiet">未设置标识</span>}
              <label className="text-btn">
                上传图片
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  onChange={(event) => onFile(event.target.files?.[0])}
                />
              </label>
              <input
                type="text"
                placeholder="或粘贴图片链接"
                value={urlField}
                spellCheck={false}
                onChange={(event) => {
                  const value = event.target.value;
                  setUrlField(value);
                  setSettings((current) => ({ ...current, logoUrl: value.trim() }));
                }}
              />
              <button
                className="text-btn"
                type="button"
                onClick={() => {
                  setSettings((current) => ({ ...current, logoUrl: "" }));
                  setUrlField("");
                }}
              >
                清除
              </button>
            </div>
          </div>
          <p className="help">
            网站名称、副标题和标识都可以留空，首页不会出现占位文字或破损图片。字母货币如 USDT 显示在数字后面，符号如 ¥、$ 显示在数字前面。
          </p>
          <div className="row-actions" style={{ marginTop: 14 }}>
            <button className="btn primary" type="submit" disabled={busy}>
              保存展示设置
            </button>
          </div>
        </form>

        <GuaranteeAdmin busy={busy} onBusy={setBusy} onMessage={setMessage} />

        <AdminSecurity
          busy={busy}
          onBusy={setBusy}
          onMessage={setMessage}
          onSecurityChange={(next: AdminSecurityState) => setOperationPasswordEnabled(next.operationPasswordEnabled)}
        />
      </div>
      {opModalOpen ? (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="op-password-title">
          <form
            className="modal-card"
            onSubmit={(event) => {
              event.preventDefault();
              const field = event.currentTarget.elements.namedItem("operationPasswordConfirm");
              const value = field instanceof HTMLInputElement ? field.value : opPassword;
              if (!value) {
                setOpError("请输入操作密码");
                return;
              }
              finishOperationPrompt(value);
            }}
          >
            <h3 id="op-password-title">验证操作密码</h3>
            <p>此操作会修改后台配置，请输入操作密码后继续。</p>
            <label className="field" style={{ marginTop: 14 }}>
              操作密码
              <input
                type="password"
                name="operationPasswordConfirm"
                autoComplete="off"
                autoFocus
                value={opPassword}
                onChange={(event) => setOpPassword(event.target.value)}
                onInput={(event) => setOpPassword(event.currentTarget.value)}
              />
            </label>
            {opError ? <p className="banner">{opError}</p> : null}
            <div className="row-actions" style={{ marginTop: 16 }}>
              <button className="btn primary" type="submit">
                确认
              </button>
              <button className="btn" type="button" onClick={() => finishOperationPrompt(null)}>
                取消
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </main>
  );
}

function mergeAdminPoll(current: AdminState, next: AdminState): AdminState {
  const local = new Map(current.addresses.map((item) => [item.id, item]));
  return {
    ...next,
    addresses: next.addresses.map((item) => {
      const draft = local.get(item.id);
      if (!draft) return item;
      return {
        ...item,
        address: draft.address,
        note: draft.note,
        enabled: draft.enabled,
        mode: draft.mode,
      };
    }),
  };
}

function pickSettings(state: AdminState): DisplaySettings {
  return {
    title: state.title,
    subtitle: state.subtitle,
    logoUrl: state.logoUrl,
    currency: state.currency,
    decimals: state.decimals,
  };
}

