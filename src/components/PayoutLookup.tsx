"use client";

import { FormEvent, useState } from "react";
import { formatAmount } from "@/lib/format";
import { RATE_LIMIT_MESSAGE } from "@/lib/messages";

type PayoutOrder = {
  timestampMs: number;
  timestamp: string;
  amount: number;
  address: string;
  txHash: string;
  status: string;
};

type LookupResponse = {
  found?: boolean;
  message?: string;
  orders?: PayoutOrder[];
  total?: number;
  truncated?: boolean;
  error?: string;
};

const INVALID_QUERY = "请输入有效的交易哈希（64位）或 TRC20（T开头）地址";
const NOT_FOUND = "该订单不在本平台交易";

type Props = {
  currency: string;
  decimals: 0 | 2;
};

export function PayoutLookup({ currency, decimals }: Props) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [orders, setOrders] = useState<PayoutOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [copied, setCopied] = useState("");

  async function search(event?: FormEvent) {
    event?.preventDefault();
    const value = query.trim();
    if (value === "") {
      setError(INVALID_QUERY);
      setNotFound(false);
      setOrders([]);
      return;
    }
    setLoading(true);
    setError("");
    setNotFound(false);
    try {
      const response = await fetch(`/api/payout-lookup?q=${encodeURIComponent(value)}`, { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as LookupResponse;
      if (!response.ok) {
        setError(response.status === 429 ? body.error || RATE_LIMIT_MESSAGE : body.error || INVALID_QUERY);
        setOrders([]);
        setTotal(0);
        setTruncated(false);
        return;
      }
      if (!body.found || !body.orders || body.orders.length === 0) {
        setNotFound(true);
        setOrders([]);
        setTotal(0);
        setTruncated(false);
        return;
      }
      setOrders(body.orders);
      setTotal(body.total ?? body.orders.length);
      setTruncated(body.truncated === true);
    } catch {
      setError("查询失败，请稍后重试");
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }

  function clear() {
    setQuery("");
    setError("");
    setNotFound(false);
    setOrders([]);
    setTotal(0);
    setTruncated(false);
    setCopied("");
  }

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied((current) => (current === label ? "" : current)), 1600);
    } catch {
      setCopied("");
    }
  }

  return (
    <section className="payout-card" aria-labelledby="payout-lookup-title">
      <div className="payout-head">
        <div>
          <h2 id="payout-lookup-title">出款订单查询</h2>
          <p className="quiet">输入交易哈希或收款 TRC20 地址，核对已登记的出款记录</p>
        </div>
      </div>
      <form className="payout-form" onSubmit={(event) => void search(event)}>
        <label className="sr-only" htmlFor="payout-query">
          交易哈希或 TRC20 地址
        </label>
        <div className="payout-input-wrap">
          <input
            id="payout-query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="输入交易哈希或 TRC20 地址（T开头）"
            autoComplete="off"
            spellCheck={false}
            maxLength={80}
          />
          {query ? (
            <button className="payout-clear" type="button" onClick={clear} aria-label="清空查询">
              清空
            </button>
          ) : null}
        </div>
        <button className="btn primary payout-submit" type="submit" disabled={loading}>
          {loading ? "查询中" : "查询"}
        </button>
      </form>
      {error ? <p className="payout-alert">{error}</p> : null}
      {notFound ? <p className="payout-miss">{NOT_FOUND}</p> : null}
      {orders.length > 0 ? (
        <div className="payout-results">
          <p className="payout-count">
            共 {total} 笔已登记出款
            {truncated ? `，当前显示最近 ${orders.length} 笔` : ""}
          </p>
          <ul className="payout-list">
            {orders.map((order) => (
              <li key={`${order.txHash}:${order.timestampMs}:${order.address}:${order.amount}`} className="payout-item">
                <div className="payout-item-top">
                  <p className="payout-amount num">{formatAmount(order.amount, currency, decimals)}</p>
                  <span className="payout-status">{order.status || "提款成功"}</span>
                </div>
                <dl className="payout-fields">
                  <div>
                    <dt>时间</dt>
                    <dd className="num">{order.timestamp} 北京时间</dd>
                  </div>
                  <div>
                    <dt>金额</dt>
                    <dd className="num">{formatAmount(order.amount, currency, decimals)}</dd>
                  </div>
                  <div>
                    <dt>地址</dt>
                    <dd>
                      <button
                        type="button"
                        className="payout-copy"
                        onClick={() => void copy(`address:${order.address}:${order.txHash}`, order.address)}
                      >
                        <span>{order.address}</span>
                        <em>{copied === `address:${order.address}:${order.txHash}` ? "已复制" : "复制"}</em>
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>哈希值</dt>
                    <dd>
                      <button
                        type="button"
                        className="payout-copy"
                        onClick={() => void copy(`hash:${order.txHash}:${order.timestampMs}`, order.txHash)}
                      >
                        <span>{order.txHash}</span>
                        <em>{copied === `hash:${order.txHash}:${order.timestampMs}` ? "已复制" : "复制"}</em>
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>状态</dt>
                    <dd>
                      <span className="payout-status">{order.status || "提款成功"}</span>
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
