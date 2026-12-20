"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { RichText } from "@/components/RichText";
import {
  GUARANTEE_DEFAULT_NOTICE,
  GUARANTEE_DEFAULT_SUBTITLE,
  GUARANTEE_NOT_FOUND,
  GUARANTEE_QUERY_INVALID,
} from "@/lib/guarantee-input";
import { RATE_LIMIT_MESSAGE } from "@/lib/messages";
import { visibleLogo } from "@/lib/validators";

type PublicPlatform = {
  merchantName: string;
  logoUrl: string;
  domains: string[];
  guaranteeLevel: string;
  depositAmount: string;
  depositNote: string;
  verifiedNotice: string;
  effectiveTime: string;
  statusLabel: string;
  intro: string;
  guaranteeContent: string;
  guaranteeRules: string;
};

type LookupResponse = {
  found?: boolean;
  matchedDomain?: string;
  message?: string;
  platform?: PublicPlatform;
  error?: string;
};

type CopyResponse = {
  subtitle?: string;
  notice?: string;
};

type TabId = "result" | "content" | "intro" | "rules";

export function GuaranteeLookup() {
  const [subtitle, setSubtitle] = useState(GUARANTEE_DEFAULT_SUBTITLE);
  const [notice, setNotice] = useState(GUARANTEE_DEFAULT_NOTICE);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [miss, setMiss] = useState("");
  const [matchedDomain, setMatchedDomain] = useState("");
  const [platform, setPlatform] = useState<PublicPlatform | null>(null);
  const [tab, setTab] = useState<TabId>("result");
  const [copied, setCopied] = useState("");
  const [logoOk, setLogoOk] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function loadCopy() {
      try {
        const response = await fetch("/api/guarantee-settings", { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const body = (await response.json()) as CopyResponse;
        if (cancelled) return;
        setSubtitle(typeof body.subtitle === "string" ? body.subtitle : GUARANTEE_DEFAULT_SUBTITLE);
        setNotice(typeof body.notice === "string" ? body.notice : GUARANTEE_DEFAULT_NOTICE);
      } catch {
        undefined;
      }
    }
    void loadCopy();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setLogoOk(true);
  }, [platform?.logoUrl]);

  const tabs = useMemo(() => {
    const items: { id: TabId; label: string }[] = [{ id: "result", label: "验证结果" }];
    if (platform?.guaranteeContent) items.push({ id: "content", label: "担保内容" });
    if (platform?.intro) items.push({ id: "intro", label: "商家简介" });
    if (platform?.guaranteeRules) items.push({ id: "rules", label: "担保规则" });
    return items;
  }, [platform]);

  async function search(event?: FormEvent) {
    event?.preventDefault();
    const value = query.trim();
    if (value === "") {
      setError(GUARANTEE_QUERY_INVALID);
      setMiss("");
      setPlatform(null);
      return;
    }
    setLoading(true);
    setError("");
    setMiss("");
    try {
      const response = await fetch(`/api/guarantee-lookup?q=${encodeURIComponent(value)}`, { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as LookupResponse;
      if (!response.ok) {
        setError(response.status === 429 ? body.error || RATE_LIMIT_MESSAGE : body.error || GUARANTEE_QUERY_INVALID);
        setPlatform(null);
        setMatchedDomain("");
        return;
      }
      if (!body.found || !body.platform) {
        setMiss(body.message || GUARANTEE_NOT_FOUND);
        setPlatform(null);
        setMatchedDomain("");
        return;
      }
      setPlatform(body.platform);
      setMatchedDomain(body.matchedDomain || value);
      setTab("result");
    } catch {
      setError("验证失败，请稍后重试");
      setPlatform(null);
    } finally {
      setLoading(false);
    }
  }

  function clear() {
    setQuery("");
    setError("");
    setMiss("");
    setPlatform(null);
    setMatchedDomain("");
    setCopied("");
    setTab("result");
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setQuery(text.trim());
      setError("");
    } catch {
      setError("无法读取剪贴板，请手动粘贴网址");
    }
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

  function jump(next: TabId) {
    setTab(next);
    const target = document.getElementById(`guarantee-${next}`);
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const logo = logoOk ? visibleLogo(platform?.logoUrl ?? "") : "";
  const verifiedNotice =
    platform?.verifiedNotice ||
    (platform?.guaranteeLevel
      ? `以上网址已加入本平台担保，享受【${platform.guaranteeLevel}】，可放心使用！`
      : "以上网址已加入本平台担保，可放心使用！");

  return (
    <section className="guarantee-card" aria-labelledby="guarantee-lookup-title">
      <div className="guarantee-head">
        <h2 id="guarantee-lookup-title">担保验证</h2>
        {subtitle ? <p className="quiet">{subtitle}</p> : null}
      </div>
      <form className="guarantee-form" onSubmit={(event) => void search(event)}>
        <label className="sr-only" htmlFor="guarantee-query">
          要验证的平台网址
        </label>
        <div className="guarantee-input-wrap">
          <span className="guarantee-search-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </span>
          <input
            id="guarantee-query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="输入要验证的平台网址，例如 example.com"
            autoComplete="off"
            spellCheck={false}
            maxLength={300}
          />
          <div className="guarantee-input-actions">
            {query ? (
              <button className="guarantee-clear" type="button" onClick={clear} aria-label="清空验证">
                清空
              </button>
            ) : null}
            <button className="guarantee-paste" type="button" onClick={() => void paste()}>
              粘贴
            </button>
          </div>
        </div>
        <button className="btn primary guarantee-submit" type="submit" disabled={loading}>
          {loading ? "验证中" : "验证"}
        </button>
      </form>
      {notice ? <p className="guarantee-notice">{notice}</p> : null}
      {error ? <p className="payout-alert">{error}</p> : null}
      {miss ? <p className="payout-miss">{miss}</p> : null}
      {platform ? (
        <div className="guarantee-result">
          <div className="guarantee-tabs" role="tablist" aria-label="担保详情">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? "guarantee-tab active" : "guarantee-tab"}
                onClick={() => jump(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div id="guarantee-result" className="guarantee-section">
            <p className="guarantee-success">
              <span className="guarantee-check" aria-hidden="true">
                ✓
              </span>
              <strong>{matchedDomain}</strong>
            </p>
            <p className="guarantee-verified">{verifiedNotice}</p>

            <article className="guarantee-merchant">
              {logo ? (
                <img className="guarantee-logo" src={logo} alt="" onError={() => setLogoOk(false)} />
              ) : (
                <div className="guarantee-logo guarantee-logo-fallback" aria-hidden="true">
                  保
                </div>
              )}
              <dl className="guarantee-meta">
                {platform.guaranteeLevel ? (
                  <div>
                    <dt>担保等级</dt>
                    <dd>
                      <span className="guarantee-level">
                        <i aria-hidden="true">🛡</i>
                        【{platform.guaranteeLevel}】
                      </span>
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt>所属商家</dt>
                  <dd>{platform.merchantName}</dd>
                </div>
                {platform.depositAmount ? (
                  <div>
                    <dt>已缴保证金</dt>
                    <dd>
                      <span className="guarantee-deposit num">{platform.depositAmount}</span>
                      {platform.depositNote ? <span className="guarantee-deposit-note">（{platform.depositNote}）</span> : null}
                    </dd>
                  </div>
                ) : null}
              </dl>
              <span className="guarantee-status">{platform.statusLabel || "担保中"}</span>
            </article>
          </div>

          <div className="guarantee-section">
            <h3>担保网址</h3>
            <ul className="guarantee-domains">
              {platform.domains.map((domain) => (
                <li key={domain}>
                  <button
                    type="button"
                    className="payout-copy"
                    onClick={() => void copy(`domain:${domain}`, domain)}
                  >
                    <span>{domain}</span>
                    <em>{copied === `domain:${domain}` ? "已复制" : "复制"}</em>
                  </button>
                  {platform.effectiveTime ? (
                    <p className="quiet">生效时间：{platform.effectiveTime}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          {platform.guaranteeContent || platform.intro || platform.guaranteeRules ? (
            <div className="guarantee-copy-stack">
              {platform.guaranteeContent ? (
                <GuaranteeCopySection id="guarantee-content" title="担保内容" text={platform.guaranteeContent} />
              ) : null}
              {platform.intro ? (
                <GuaranteeCopySection id="guarantee-intro" title="商家简介" text={platform.intro} />
              ) : null}
              {platform.guaranteeRules ? (
                <GuaranteeCopySection id="guarantee-rules" title="担保规则" text={platform.guaranteeRules} />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function GuaranteeCopySection({ id, title, text }: { id: string; title: string; text: string }) {
  return (
    <section id={id} className="guarantee-copy-section" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="guarantee-copy-heading">
        <span className="guarantee-copy-heading-rule" aria-hidden="true" />
        <span>{title}</span>
        <span className="guarantee-copy-heading-rule" aria-hidden="true" />
      </h3>
      <div className="guarantee-copy-block">
        <RichText text={text} />
      </div>
    </section>
  );
}
