"use client";

import { memo, useEffect, useRef, useState } from "react";
import { GuaranteeLookup } from "@/components/GuaranteeLookup";
import { PayoutLookup } from "@/components/PayoutLookup";
import { TrendChart } from "@/components/TrendChart";
import { formatAmount } from "@/lib/format";
import { dayKey, dayStartMs, formatShanghaiClock, formatShanghaiDateTime, shiftDayKey } from "@/lib/shanghai";
import { RATE_LIMIT_MESSAGE } from "@/lib/messages";
import { siteTitle } from "@/lib/site-title";
import type { LiveSnapshot } from "@/lib/types";
import { visibleLogo } from "@/lib/validators";

type Props = { initial: LiveSnapshot | null };

const REFRESH_COOLDOWN_MS = 10_000;
const SYNC_POLL_MS = 1_500;

export function Dashboard({ initial }: Props) {
  const initialDate = initial?.date ?? dayKey(initial?.nowMs ?? Date.now());
  const [data, setData] = useState<LiveSnapshot | null>(initial);
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [followToday, setFollowToday] = useState(true);
  const [loading, setLoading] = useState(false);
  const [cooling, setCooling] = useState(false);
  const [error, setError] = useState(initial ? initial.syncMessage : "数据暂时无法读取，请稍后重试");
  const [logoOk, setLogoOk] = useState(true);
  const offsetRef = useRef(initial ? initial.nowMs - Date.now() : 0);
  const inflight = useRef(false);
  const coolUntil = useRef(0);
  const selectedDateRef = useRef(initialDate);
  const followTodayRef = useRef(true);
  const requestSeq = useRef(0);

  const today = dayKey(data?.nowMs ?? Date.now());
  const yesterday = shiftDayKey(today, -1);
  const dayBefore = shiftDayKey(today, -2);
  const viewingToday = selectedDate === today;

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  useEffect(() => {
    followTodayRef.current = followToday;
  }, [followToday]);

  useEffect(() => {
    document.title = siteTitle(data?.title);
  }, [data?.title]);

  useEffect(() => {
    setLogoOk(true);
  }, [data?.logoUrl]);

  async function pull(manual: boolean, date: string): Promise<LiveSnapshot | null> {
    const query = `?date=${encodeURIComponent(date)}`;
    const response = await fetch(manual ? `/api/live/refresh${query}` : `/api/live${query}`, {
      method: manual ? "POST" : "GET",
      cache: "no-store",
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.status === 429) throw new Error(body.error || RATE_LIMIT_MESSAGE);
      throw new Error(body.error || "failed");
    }
    const next = (await response.json()) as LiveSnapshot;
    offsetRef.current = next.nowMs - Date.now();
    if (next.date !== selectedDateRef.current) return next;
    setData(next);
    setError(next.syncStatus === "error" ? next.syncMessage || "链上数据暂时无法读取" : "");
    return next;
  }

  async function refresh(manual: boolean, date = selectedDateRef.current, force = false) {
    if (manual && Date.now() < coolUntil.current) return;
    if (!force && inflight.current && !manual) return;
    const seq = ++requestSeq.current;
    inflight.current = true;
    if (manual) {
      setLoading(true);
      coolUntil.current = Date.now() + REFRESH_COOLDOWN_MS;
      setCooling(true);
      window.setTimeout(() => setCooling(false), REFRESH_COOLDOWN_MS);
    }
    try {
      let next = await pull(manual, date);
      if (seq !== requestSeq.current) return;
      if (manual) setLoading(false);
      const deadline = Date.now() + 20_000;
      while (next?.syncing && Date.now() < deadline && seq === requestSeq.current) {
        await wait(SYNC_POLL_MS);
        next = await pull(false, selectedDateRef.current);
      }
    } catch (caught) {
      if (seq === requestSeq.current) {
        const message = caught instanceof Error ? caught.message : "";
        setError(message === RATE_LIMIT_MESSAGE ? RATE_LIMIT_MESSAGE : "数据同步失败，请稍后重试");
      }
    } finally {
      if (seq === requestSeq.current) {
        if (manual) setLoading(false);
        inflight.current = false;
      }
    }
  }

  function chooseDate(nextDate: string, todayMode: boolean) {
    setSelectedDate(nextDate);
    selectedDateRef.current = nextDate;
    setFollowToday(todayMode);
    followTodayRef.current = todayMode;
    void refresh(false, nextDate, true);
  }

  useEffect(() => {
    if (!viewingToday) return;
    const timer = window.setInterval(() => void refresh(false), 60_000);
    return () => window.clearInterval(timer);
  }, [viewingToday, selectedDate]);

  useEffect(() => {
    if (!data?.syncing) return;
    const timer = window.setInterval(() => void refresh(false), SYNC_POLL_MS);
    return () => window.clearInterval(timer);
  }, [data?.syncing]);

  useEffect(() => {
    const estimate = Date.now() + offsetRef.current;
    const nextMidnight = dayStartMs(dayKey(estimate)) + 86_400_000;
    const delay = Math.max(1000, nextMidnight - estimate + 400);
    const timer = window.setTimeout(() => {
      const nextToday = dayKey(Date.now() + offsetRef.current);
      if (followTodayRef.current) {
        setSelectedDate(nextToday);
        selectedDateRef.current = nextToday;
      }
      void refresh(false, selectedDateRef.current);
    }, delay);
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
  const shownDate = data?.date ?? selectedDate;
  const historical = shownDate !== today;
  const totalLabel = historical ? `${shownDate} 总交易量` : "今日总交易量";
  const trendLabel = historical ? `${shownDate} 交易趋势` : "今日交易趋势";
  const shareLabel = historical ? "当日总量" : "今日总量";
  const rangeText = historical
    ? `${shownDate} 00:00:00 – 23:59:59 北京时间`
    : "收款充值与出款合计 · 北京时间当日累计";
  const statusText = syncFailed ? "同步异常" : syncing ? "正在同步" : historical ? "历史数据" : "实时运行";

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
            {statusText}
          </span>
          <LiveClock offsetMs={offsetRef.current} fallbackMs={data?.nowMs ?? 0} />
          <p className="subclock">
            最后刷新
            <span className="num">{lastSync ? formatShanghaiClock(lastSync) : "—"}</span>
          </p>
        </div>
      </header>

      <section className="date-bar" aria-label="选择统计日期">
        <div className="date-quick">
          <button
            type="button"
            className={selectedDate === today ? "date-chip active" : "date-chip"}
            onClick={() => chooseDate(today, true)}
          >
            今天
          </button>
          <button
            type="button"
            className={selectedDate === yesterday ? "date-chip active" : "date-chip"}
            onClick={() => chooseDate(yesterday, false)}
          >
            昨天
          </button>
          <button
            type="button"
            className={selectedDate === dayBefore ? "date-chip active" : "date-chip"}
            onClick={() => chooseDate(dayBefore, false)}
          >
            前天
          </button>
        </div>
        <label className="date-picker">
          <span>日期选择</span>
          <input
            type="date"
            value={selectedDate}
            max={today}
            onChange={(event) => {
              const next = event.target.value;
              if (!next || next > today) return;
              chooseDate(next, next === today);
            }}
          />
        </label>
      </section>

      <section className="hero">
        <div>
          <p className="kicker">{totalLabel}</p>
          <p className="hero-value num">
            {data ? <AnimatedAmount value={total} currency={currency} decimals={decimals} /> : "—"}
          </p>
          <p className="quiet">{rangeText}</p>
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
            <span className="share">{data ? `占${shareLabel} ${inflowShare}%` : ""}</span>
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
            <span className="share">{data ? `占${shareLabel} ${outflowShare}%` : ""}</span>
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
            <h2>{trendLabel}</h2>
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
          <TrendChart series={data.series} currency={currency} title={trendLabel} />
        </section>
      ) : null}

      <PayoutLookup currency={currency} decimals={decimals} />
      <GuaranteeLookup />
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
