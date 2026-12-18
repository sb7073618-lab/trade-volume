"use client";

import { useEffect, useState } from "react";
import { formatAmount } from "@/lib/format";
import type { AdminState, DisplaySettings, MetricConfig, MetricKey } from "@/lib/types";
import { visibleLogo } from "@/lib/validators";

const LABELS: Record<MetricKey, string> = {
  inflow: "收款充值交易量",
  outflow: "出款交易量",
};

export function AdminConsole({ initial }: { initial: AdminState }) {
  const [live, setLive] = useState(initial);
  const [settings, setSettings] = useState<DisplaySettings>(pickSettings(initial));
  const [metrics, setMetrics] = useState(initial.metrics);
  const [urlField, setUrlField] = useState(initial.logoUrl.startsWith("http") ? initial.logoUrl : "");
  const [anchors, setAnchors] = useState<Record<MetricKey, string>>({ inflow: "", outflow: "" });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void fetch("/api/admin/state", { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) return;
          const next = (await response.json()) as AdminState;
          setLive(next);
        })
        .catch(() => undefined);
    }, 20000);
    return () => window.clearInterval(timer);
  }, []);

  function applyState(next: AdminState, note: string) {
    setLive(next);
    setSettings(pickSettings(next));
    setMetrics(next.metrics);
    setUrlField(next.logoUrl.startsWith("http") ? next.logoUrl : "");
    setMessage(note);
  }

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    await run("展示设置已保存", async () => {
      const next = await postJson("/api/admin/settings", settings);
      applyState(next, "展示设置已保存");
    });
  }

  async function saveGrowth(event: React.FormEvent) {
    event.preventDefault();
    await run("增长配置已保存，从现在起按新速度继续累计", async () => {
      const next = await postJson("/api/admin/metrics", metrics);
      applyState(next, "增长配置已保存，从现在起按新速度继续累计");
    });
  }

  async function saveAnchor(metric: MetricKey) {
    await run("当前累计已修正", async () => {
      const next = await postJson("/api/admin/anchor", { metric, value: anchors[metric] });
      applyState(next, "当前累计已修正");
      setAnchors((current) => ({ ...current, [metric]: "" }));
    });
  }

  async function resetNow() {
    await run("已归零，今日累计从 0 重新开始", async () => {
      const next = await postJson("/api/admin/reset", { confirm: true });
      applyState(next, "已归零，今日累计从 0 重新开始");
      setConfirmReset(false);
    });
  }

  async function run(fallback: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : fallback);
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

  const logo = visibleLogo(settings.logoUrl);

  return (
    <main className="shell admin-shell">
      <header className="admin-top">
        <div>
          <h1>配置管理</h1>
          <p className="quiet">修改保存后立即作用于展示页。已累计的数值不会因为调整速度而重算。</p>
        </div>
        <div className="admin-actions">
          <a className="text-btn" href="/">
            返回展示页
          </a>
          <button
            className="text-btn"
            type="button"
            onClick={() => {
              void postJson("/api/admin/logout", {}).then(() => window.location.assign("/admin"));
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

        <form className="panel" onSubmit={(event) => void saveGrowth(event)}>
          <h2>增长配置</h2>
          <p className="help">
            上升比例按百分比计算，100 表示按基础增量原速增长，0 表示暂停增长。保存后从这一刻起按新速度继续累计，已经产生的数值不会突然变大或变小。每一分钟的随机波动在服务端固定记录，重复刷新不会跳变。
          </p>
          <div className="grid-2" style={{ marginTop: 16 }}>
            {(["inflow", "outflow"] as MetricKey[]).map((metric) => (
              <fieldset key={metric} style={{ border: "1px solid rgba(186,214,255,0.16)", borderRadius: 16, padding: 14 }}>
                <legend>{LABELS[metric]}</legend>
                <div className="stack">
                  <NumberField
                    label="每分钟基础增量"
                    value={metrics[metric].basePerMin}
                    onChange={(value) => updateMetric(setMetrics, metric, { basePerMin: value })}
                  />
                  <NumberField
                    label="上升比例（%）"
                    value={metrics[metric].ratioPercent}
                    onChange={(value) => updateMetric(setMetrics, metric, { ratioPercent: value })}
                  />
                  <NumberField
                    label="随机波动幅度（±%）"
                    value={metrics[metric].volatilityPercent}
                    onChange={(value) => updateMetric(setMetrics, metric, { volatilityPercent: value })}
                  />
                </div>
              </fieldset>
            ))}
          </div>
          <div className="row-actions" style={{ marginTop: 14 }}>
            <button className="btn primary" type="submit" disabled={busy}>
              保存增长配置
            </button>
          </div>
        </form>

        <section className="panel">
          <div className="panel-head">
            <h2>实时预览</h2>
          </div>
          <div className="preview-grid">
            {(["inflow", "outflow"] as MetricKey[]).map((metric) => {
              const current = metric === "inflow" ? live.inflow : live.outflow;
              const projection = live.projection[metric];
              return (
                <article className="preview-card" key={metric}>
                  <h3>{LABELS[metric]}</h3>
                  <p>
                    当前数值 <strong className="num">{formatAmount(current, live.currency, live.decimals)}</strong>
                  </p>
                  <p>
                    预计每分钟增量{" "}
                    <strong className="num">{formatAmount(projection.expectedPerMin, live.currency, live.decimals)}</strong>
                  </p>
                  <p>
                    波动区间{" "}
                    <strong className="num">
                      {formatAmount(projection.lowPerMin, live.currency, live.decimals)} –{" "}
                      {formatAmount(projection.highPerMin, live.currency, live.decimals)}
                    </strong>
                  </p>
                  <p>
                    预计今日收官{" "}
                    <strong className="num">{formatAmount(projection.projectedClose, live.currency, live.decimals)}</strong>
                  </p>
                  <p>
                    全天参考总量{" "}
                    <strong className="num">{formatAmount(projection.fullDayReference, live.currency, live.decimals)}</strong>
                  </p>
                </article>
              );
            })}
          </div>
          <p className="help">预计今日收官按当前中枢速度延续到北京时间 24:00，不含尚未发生的随机波动。全天参考总量等于每分钟中枢增量乘以 1440。</p>
        </section>

        <section className="panel">
          <h2>修正与归零</h2>
          <div className="grid-2" style={{ marginTop: 16 }}>
            {(["inflow", "outflow"] as MetricKey[]).map((metric) => (
              <div className="field" key={metric}>
                修正{LABELS[metric]}
                <input
                  inputMode="decimal"
                  value={anchors[metric]}
                  placeholder="输入修正后的累计数值"
                  onChange={(event) => setAnchors({ ...anchors, [metric]: event.target.value })}
                />
                <button className="btn" type="button" disabled={busy} onClick={() => void saveAnchor(metric)}>
                  保存修正
                </button>
              </div>
            ))}
          </div>
          <div className="row-actions" style={{ marginTop: 18 }}>
            <button className="btn danger" type="button" onClick={() => setConfirmReset(true)}>
              立即归零重置
            </button>
          </div>
        </section>
      </div>

      {confirmReset ? (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="reset-title">
          <div className="modal-card">
            <h3 id="reset-title">确认立即归零</h3>
            <p>归零后，今日收款充值与出款的累计数值会从 0 重新开始。已经展示过的历史曲线会在归零时刻出现一次修正，此操作无法撤销。</p>
            <div className="row-actions">
              <button className="btn" type="button" onClick={() => setConfirmReset(false)}>
                取消
              </button>
              <button className="btn danger" type="button" disabled={busy} onClick={() => void resetNow()}>
                确认归零
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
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

function updateMetric(
  setMetrics: React.Dispatch<React.SetStateAction<Record<MetricKey, MetricConfig>>>,
  metric: MetricKey,
  patch: Partial<MetricConfig>,
) {
  setMetrics((current) => ({ ...current, [metric]: { ...current[metric], ...patch } }));
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="field">
      {label}
      <input
        inputMode="decimal"
        value={Number.isFinite(value) ? String(value) : ""}
        onChange={(event) => onChange(event.target.value === "" ? 0 : Number(event.target.value))}
      />
    </label>
  );
}

async function postJson(url: string, body: unknown): Promise<AdminState> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as AdminState & { error?: string };
  if (!response.ok) throw new Error(data.error || "保存失败");
  return data;
}
