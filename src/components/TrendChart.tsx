"use client";

import { memo, useEffect, useRef, useState } from "react";
import { formatCompact, formatGrouped } from "@/lib/format";
import type { SeriesPoint } from "@/lib/types";

type Props = {
  series: SeriesPoint[];
  currency: string;
  title?: string;
};

export const TrendChart = memo(function TrendChart({ series, currency, title = "今日交易趋势" }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(280, node.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const height = width < 640 ? 250 : 300;
  const pad = { l: width < 640 ? 52 : 64, r: 18, t: 18, b: 32 };
  const innerW = Math.max(10, width - pad.l - pad.r);
  const innerH = height - pad.t - pad.b;
  const peak = Math.max(1, ...series.flatMap((point) => [point.inflow, point.outflow]));
  const yMax = niceMax(peak);
  const xAt = (index: number) =>
    series.length <= 1 ? pad.l + innerW / 2 : pad.l + (index / (series.length - 1)) * innerW;
  const yAt = (value: number) => pad.t + innerH - (value / yMax) * innerH;
  const inflow = series.map((point, index) => ({ x: xAt(index), y: yAt(point.inflow) }));
  const outflow = series.map((point, index) => ({ x: xAt(index), y: yAt(point.outflow) }));
  const base = pad.t + innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelEvery = labelStep(series.length, width);

  return (
    <div className="chart-wrap" ref={wrapRef}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title}，收款充值与出款的累计曲线`}>
        <title>{title}</title>
        {ticks.map((tick) => {
          const y = yAt(yMax * tick);
          return (
            <g key={tick}>
              <line x1={pad.l} x2={width - pad.r} y1={y} y2={y} stroke="rgba(186,214,255,0.12)" />
              <text x={pad.l - 8} y={y + 4} textAnchor="end" fill="#93a6c2" fontSize="11">
                {axisLabel(yMax * tick, yMax)}
              </text>
            </g>
          );
        })}
        <path d={areaPath(inflow, base)} fill="url(#inflowFill)" />
        <path d={areaPath(outflow, base)} fill="url(#outflowFill)" />
        <path d={linePath(inflow)} fill="none" stroke="#3ee0c3" strokeWidth="2.2" />
        <path d={linePath(outflow)} fill="none" stroke="#7eafff" strokeWidth="2.2" />
        {inflow.length > 0 ? <circle cx={inflow[inflow.length - 1].x} cy={inflow[inflow.length - 1].y} r="3.5" fill="#3ee0c3" /> : null}
        {outflow.length > 0 ? <circle cx={outflow[outflow.length - 1].x} cy={outflow[outflow.length - 1].y} r="3.5" fill="#7eafff" /> : null}
        {series.map((point, index) => {
          const x = xAt(index);
          const last = index === series.length - 1;
          const first = index === 0;
          if (!first && !last && (index % labelEvery !== 0 || Math.abs(x - xAt(series.length - 1)) < 64 || x - xAt(0) < 48)) {
            return null;
          }
          const anchor = first ? "start" : last ? "end" : "middle";
          return (
            <text key={point.atMs} x={x} y={height - 10} textAnchor={anchor} fill="#93a6c2" fontSize="11">
              {point.label}
            </text>
          );
        })}
        <defs>
          <linearGradient id="inflowFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3ee0c3" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#3ee0c3" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="outflowFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7eafff" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#7eafff" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>
      <p className="chart-note">纵轴为累计交易量（{currency.trim() || "USDT"}），横轴为北京时间</p>
    </div>
  );
});

function linePath(points: { x: number; y: number }[]): string {
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
}

function areaPath(points: { x: number; y: number }[], base: number): string {
  if (points.length === 0) return "";
  const first = points[0];
  const last = points[points.length - 1];
  return `${linePath(points)} L${last.x.toFixed(1)},${base} L${first.x.toFixed(1)},${base} Z`;
}

function axisLabel(value: number, yMax: number): string {
  if (yMax < 10) return formatGrouped(value, 2).replace(/\.00$/, "");
  return formatCompact(value);
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const scaled = value / power;
  const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return nice * power;
}

function labelStep(count: number, width: number): number {
  const target = width < 640 ? 4 : 6;
  return Math.max(1, Math.ceil(count / target));
}
