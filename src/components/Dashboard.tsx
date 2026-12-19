"use client";

import { memo, useEffect, useRef, useState } from "react";
import { TrendChart } from "@/components/TrendChart";
import { formatAmount } from "@/lib/format";
import { dayKey, dayStartMs, formatShanghaiClock, formatShanghaiDateTime } from "@/lib/shanghai";
import { siteTitle } from "@/lib/site-title";
import type { LiveSnapshot } from "@/lib/types";
import { visibleLogo } from "@/lib/validators";

type Props = { initial: LiveSnapshot | null };

const REFRESH_COOLDOWN_MS = 10_000;
const SYNC_POLL_MS = 1_500;

export function Dashboard({ initial }: Props) {
  const [data, setData] = useState<LiveSnapshot | null>(initial);
  const [loading, setLoading] = useState(false);
  const [cooling, setCooling] = useState(false);
  const [error, setError] = useState(initial ? initial.syncMessage : "数据暂时无法读取，请稍后重试");
  const [logoOk, setLogoOk] = useState(true);
  const offsetRef = useRef(initial ? initial.nowMs - Date.now() : 0);
  const inflight = useRef(false);
  const coolUntil = useRef(0);

  useEffect(() => {
    document.title = siteTitle(data?.title);
  }, [data?.title]);

  useEffect(() => {
    setLogoOk(true);
  }, [data?.logoUrl]);

  async function pull(manual: boolean): Promise<LiveSnapshot | null> {
    const response = await fetch(manual ? "/api/live/refresh" : "/api/live", {
      method: manual ? "POST" : "GET",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("failed");
    const next = (await response.json()) as LiveSnapshot;
    offsetRef.current = next.nowMs - Date.now();
    setData(next);
    setError(next.syncStatus === "error" ? next.syncMessage || "链上数据暂时无法读取" : "");
    return next;
  }

  async function refresh(manual: boolean) {
    if (inflight.current) return;
    if (manual && Date.now() < coolUntil.current) return;
    inflight.current = true;
    if (manual) {
      setLoading(true);
      coolUntil.current = Date.now() + REFRESH_COOLDOWN_MS;
      setCooling(true);
      window.setTimeout(() => setCooling(false), REFRESH_COOLDOWN_MS);
    }
    try {
      let next = await pull(manual);
      if (manual) setLoading(false);
      const deadline = Date.now() + 20_000;
      while (next?.syncing && Date.now() < deadline) {
        await wait(SYNC_POLL_MS);
        next = await pull(false);
      }
    } catch {
      setError("数据同步失败，请稍后重试");
    } finally {
      if (manual) setLoading(false);
      inflight.current = false;
    }
  }

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(false), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!data?.syncing) return;
    const timer = window.setInterval(() => void refresh(false), SYNC_POLL_MS);
    return () => window.clearInterval(timer);
  }, [data?.syncing]);

  useEffect(() => {
    const estimate = Date.now() + offsetRef.current;
    const nextMidnight = dayStartMs(dayKey(estimate)) + 86_400_000;
    const delay = Math.max(1000, nextMidnight - estimate + 400);
    const timer = window.setTimeout(() => void refresh(false), delay);
    return () => window.clearTimeout(timer);
  }, [data?.nowMs]);

  const title = data?.title.trim() ?? "";
  const subtitle = data?.subtitle.trim() ?? "";
  const logo = logoOk ? visibleLogo(data?.logoUrl ?? "") : "";
  const hasBrand = Boolean(logo || title || subtitle);
  const currency = data?.currency ?? "USDT";
  const decimals = data?.decimals === 0 ? 0 : 2;
  const inflow = data?.inflow ?? 0;
  const outflow = data?.outflow ?? 0;
  const total = data?.total ?? 0;
  const inflowShare = total > 0 ? Math.round((inflow / total) * 100) : 0;
  const outflowShare = total > 0 ? Math.round((outflow / total) * 100) : 0;
  const syncFailed = Boolean(error) || data?.syncStatus === "error";
  const syncing = Boolean(data?.syncing) || loading;
  const lastSync = data?.lastSyncMs ?? null;

  return (
    <main className="shell">
      <h1 className="sr-only">{siteTitle(title)}</h1>
      <header className={hasBrand ? "top" : "top top-plain"}>
        {hasBrand ? (
          <div className="brand">
            {logo ? <img src={logo} alt="" onError={() => setLogoOk(false)} /> : null}
            {title || subtitle ? (
              <div>
                {title ? <p className="brand-title">{title}</p> : null}
                {subtitle ? <p className="brand-sub">{subtitle}</p> : null}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="status-block">
          <span className={syncFailed ? "pill warn" : "pill"}>
            <i className="dot" />
            {syncFailed ? "同步异常" : syncing ? "正在同步" : "实时运行"}
          </span>
          <LiveClock offsetMs={offsetRef.current} fallbackMs={data?.nowMs ?? 0} />
          <p className="subclock">
            最后刷新
            <span className="num">{lastSync ? formatShanghaiClock(lastSync) : "—"}</span>
          </p>
        </div>
      </header>

      <section className="hero">
        <div>
          <p className="kicker">今日总交易量</p>
          <p className="hero-value num">
            {data ? <AnimatedAmount value={total} currency={currency} decimals={decimals} /> : "—"}
          </p>
          <p className="quiet">收款充值与出款合计 · 北京时间当日累计</p>
        </div>
        <button
          className="refresh"
          type="button"
          onClick={() => void refresh(true)}
          disabled={loading || cooling}
          aria-busy={loading}
        >
          {loading ? (
            <>
              <i className="spinner" />
              正在刷新
            </>
          ) : cooling ? (
            "请稍后再刷新"
          ) : (
            "点击刷新"
          )}
        </button>
      </section>

      {error ? <p className="banner">{error}</p> : null}

      <section className="cards">
        <article className="metric inflow">
          <div className="metric-top">
            <span className="metric-label">收款充值交易量</span>
            <span className="share">{data ? `占今日总量 ${inflowShare}%` : ""}</span>
          </div>
          <p className="metric-value num">
            {data ? <AnimatedAmount value={inflow} currency={currency} decimals={decimals} /> : "—"}
          </p>
          <div className="bar" aria-hidden="true">
            <span style={{ width: `${inflowShare}%` }} />
          </div>
        </article>
        <article className="metric outflow">
          <div className="metric-top">
            <span className="metric-label">出款交易量</span>
            <span className="share">{data ? `占今日总量 ${outflowShare}%` : ""}</span>
          </div>
          <p className="metric-value num">
            {data ? <AnimatedAmount value={outflow} currency={currency} decimals={decimals} /> : "—"}
          </p>
          <div className="bar" aria-hidden="true">
            <span style={{ width: `${outflowShare}%` }} />
          </div>
        </article>
      </section>

      {data && data.series.length > 0 ? (
        <section className="chart-card">
          <div className="chart-head">
            <h2>今日交易趋势</h2>
            <div className="legend">
              <span>
                <i className="swatch inflow" />
                收款充值
              </span>
              <span>
                <i className="swatch outflow" />
                出款
              </span>
            </div>
          </div>
          <TrendChart series={data.series} currency={currency} />
        </section>
      ) : null}
    </main>
  );
}

const LiveClock = memo(function LiveClock({ offsetMs, fallbackMs }: { offsetMs: number; fallbackMs: number }) {
  const [clock, setClock] = useState(fallbackMs);
  const hasClock = fallbackMs !== 0 || clock !== 0;

  useEffect(() => {
    setClock(Date.now() + offsetMs);
    const timer = window.setInterval(() => setClock(Date.now() + offsetMs), 1000);
    return () => window.clearInterval(timer);
  }, [offsetMs]);

  return (
    <p className="clock-line">
      北京时间（UTC+8）
      <span className="num">{hasClock ? formatShanghaiDateTime(clock) : "—"}</span>
    </p>
  );
});

function AnimatedAmount({ value, currency, decimals }: { value: number; currency: string; decimals: 0 | 2 }) {
  const shown = useAnimatedNumber(value);
  return <>{formatAmount(shown, currency, decimals)}</>;
}

function useAnimatedNumber(target: number): number {
  const [display, setDisplay] = useState(target);
  const displayRef = useRef(target);
  useEffect(() => {
    const from = displayRef.current;
    if (Math.abs(target - from) < 0.000001) {
      displayRef.current = target;
      setDisplay(target);
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      displayRef.current = target;
      setDisplay(target);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 800);
      const eased = 1 - (1 - progress) ** 3;
      const next = from + (target - from) * eased;
      displayRef.current = next;
      setDisplay(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return display;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
