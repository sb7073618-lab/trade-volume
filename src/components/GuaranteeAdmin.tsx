"use client";

import { useEffect, useState } from "react";
import { adminPostJson } from "@/components/admin-api";
import type { GuaranteeAdminState, GuaranteePlatform } from "@/lib/guarantee";
import { GUARANTEE_DEFAULT_STATUS } from "@/lib/guarantee-input";
import { visibleLogo } from "@/lib/validators";

type Draft = {
  merchantName: string;
  logoUrl: string;
  domains: string;
  guaranteeLevel: string;
  depositAmount: string;
  depositNote: string;
  verifiedNotice: string;
  effectiveTime: string;
  statusLabel: string;
  intro: string;
  guaranteeContent: string;
  guaranteeRules: string;
  enabled: boolean;
};

const EMPTY_DRAFT: Draft = {
  merchantName: "",
  logoUrl: "",
  domains: "",
  guaranteeLevel: "",
  depositAmount: "",
  depositNote: "",
  verifiedNotice: "",
  effectiveTime: "",
  statusLabel: GUARANTEE_DEFAULT_STATUS,
  intro: "",
  guaranteeContent: "",
  guaranteeRules: "",
  enabled: true,
};

export function GuaranteeAdmin({
  busy,
  onBusy,
  onMessage,
}: {
  busy: boolean;
  onBusy: (value: boolean) => void;
  onMessage: (value: string) => void;
}) {
  const [state, setState] = useState<GuaranteeAdminState>({ platforms: [], subtitle: "", notice: "" });
  const [copy, setCopy] = useState({ subtitle: "", notice: "" });
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [urlField, setUrlField] = useState("");
  const [edits, setEdits] = useState<Record<number, Draft>>({});
  const [editUrls, setEditUrls] = useState<Record<number, string>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<number[]>([]);
  const allExpanded = state.platforms.length > 0 && state.platforms.every((item) => expandedIds.includes(item.id));

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/admin/guarantees", { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const next = (await response.json()) as GuaranteeAdminState;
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

  function applyState(next: GuaranteeAdminState) {
    setState(next);
    setCopy({ subtitle: next.subtitle, notice: next.notice });
    const nextEdits: Record<number, Draft> = {};
    const nextUrls: Record<number, string> = {};
    for (const item of next.platforms) {
      nextEdits[item.id] = toDraft(item);
      nextUrls[item.id] = item.logoUrl.startsWith("http") ? item.logoUrl : "";
    }
    setEdits(nextEdits);
    setEditUrls(nextUrls);
    const remaining = new Set(next.platforms.map((item) => item.id));
    setExpandedIds((current) => current.filter((id) => remaining.has(id)));
  }

  async function run(fallback: string, action: () => Promise<void>) {
    if (busy) return;
    onBusy(true);
    onMessage("");
    try {
      await action();
    } catch (error) {
      const text = error instanceof Error ? error.message : fallback;
      if (text !== "已取消") onMessage(text);
    } finally {
      onBusy(false);
    }
  }

  async function saveCopy(event: React.FormEvent) {
    event.preventDefault();
    await run("担保验证文案已保存", async () => {
      const next = await adminPostJson<GuaranteeAdminState>("/api/admin/guarantees/settings", copy);
      applyState(next);
      onMessage("担保验证文案已保存");
    });
  }

  async function addPlatform(event: React.FormEvent) {
    event.preventDefault();
    await run("担保商家已添加", async () => {
      const next = await adminPostJson<GuaranteeAdminState>("/api/admin/guarantees", draft);
      applyState(next);
      setDraft(EMPTY_DRAFT);
      setUrlField("");
      setAddOpen(false);
      onMessage("担保商家已添加");
    });
  }

  async function savePlatform(id: number) {
    const item = edits[id];
    if (!item) return;
    await run("担保商家已更新", async () => {
      const next = await adminPostJson<GuaranteeAdminState>("/api/admin/guarantees/update", { id, ...item });
      applyState(next);
      onMessage("担保商家已更新");
    });
  }

  async function removePlatform(id: number, name: string) {
    if (!window.confirm(`确定删除担保商家「${name}」吗？删除后前台将无法验证其网址。`)) return;
    await run("担保商家已删除", async () => {
      const next = await adminPostJson<GuaranteeAdminState>("/api/admin/guarantees/delete", { id });
      applyState(next);
      onMessage("担保商家已删除");
    });
  }

  function onDraftFile(file: File | undefined) {
    readLogo(file, (logoUrl) => {
      setDraft((current) => ({ ...current, logoUrl }));
      setUrlField("");
    });
  }

  function onEditFile(id: number, file: File | undefined) {
    readLogo(file, (logoUrl) => {
      setEdits((current) => ({ ...current, [id]: { ...current[id], logoUrl } }));
      setEditUrls((current) => ({ ...current, [id]: "" }));
    });
  }

  function toggleExpanded(id: number) {
    setExpandedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function expandAll() {
    setExpandedIds(state.platforms.map((item) => item.id));
  }

  function collapseAll() {
    setExpandedIds([]);
  }

  function readLogo(file: File | undefined, apply: (logoUrl: string) => void) {
    if (!file) return;
    if (file.size > 512 * 1024) {
      onMessage("图片不能超过 512KB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      apply(String(reader.result || ""));
      onMessage("");
    };
    reader.readAsDataURL(file);
  }

  return (
    <>
      <form className="panel" onSubmit={(event) => void saveCopy(event)}>
        <h2>担保验证配置</h2>
        <p className="help">
          配置首页「担保验证」的副标题和提示语。留空并保存后，前台将隐藏对应文字。访客只能按网址精确验证，不会看到完整担保名单。
        </p>
        <div className="grid-2" style={{ marginTop: 16 }}>
          <label className="field">
            副标题
            <input
              value={copy.subtitle}
              maxLength={80}
              placeholder="留空则首页不显示副标题"
              onChange={(event) => setCopy({ ...copy, subtitle: event.target.value })}
            />
          </label>
          <label className="field">
            搜索提示
            <input
              value={copy.notice}
              maxLength={200}
              placeholder="留空则首页不显示提示"
              onChange={(event) => setCopy({ ...copy, notice: event.target.value })}
            />
          </label>
        </div>
        <div className="row-actions" style={{ marginTop: 14 }}>
          <button className="btn primary" type="submit" disabled={busy}>
            保存验证文案
          </button>
        </div>
      </form>

      <section className="panel">
        <div className="panel-head">
          <h2>添加担保商家</h2>
          <button
            className="btn"
            type="button"
            aria-expanded={addOpen}
            aria-controls={addOpen ? "guarantee-add-form" : undefined}
            onClick={() => setAddOpen((current) => !current)}
          >
            {addOpen ? "收起" : "+ 添加担保商家"}
          </button>
        </div>
        {addOpen ? (
          <form id="guarantee-add-form" onSubmit={(event) => void addPlatform(event)}>
            <p className="help">每行一个担保网址，也可以用逗号分隔。保存时会自动去掉 http(s)://、www. 和路径，访客输入完整链接也能匹配。</p>
            <PlatformFields
              draft={draft}
              urlField={urlField}
              onChange={setDraft}
              onUrlField={setUrlField}
              onFile={onDraftFile}
            />
            <div className="row-actions" style={{ marginTop: 14 }}>
              <button className="btn primary" type="submit" disabled={busy}>
                添加担保商家
              </button>
              <button className="btn" type="button" onClick={() => setAddOpen(false)}>
                收起
              </button>
            </div>
          </form>
        ) : (
          <p className="help">需要新增品牌时，点击「+ 添加担保商家」展开填写表单。</p>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>已配置担保商家</h2>
          {state.platforms.length >= 1 ? (
            <button
              className="btn"
              type="button"
              onClick={() => (allExpanded ? collapseAll() : expandAll())}
            >
              {allExpanded ? "全部收起" : "全部展开"}
            </button>
          ) : null}
        </div>
        <div className="address-list guarantee-merchant-list">
          {state.platforms.length === 0 ? <p className="quiet">还没有配置担保商家。</p> : null}
          {state.platforms.map((item) => {
            const edit = edits[item.id] ?? toDraft(item);
            const expanded = expandedIds.includes(item.id);
            const logo = visibleLogo(item.logoUrl);
            const formId = `guarantee-merchant-${item.id}`;
            return (
              <article className={expanded ? "address-row guarantee-merchant-card is-open" : "address-row guarantee-merchant-card"} key={item.id}>
                <button
                  className="guarantee-merchant-summary"
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={expanded ? formId : undefined}
                  onClick={() => toggleExpanded(item.id)}
                >
                  {logo ? <img className="guarantee-merchant-thumb" src={logo} alt="" /> : <span className="guarantee-merchant-thumb is-empty" aria-hidden="true" />}
                  <span className="guarantee-merchant-copy">
                    <strong title={item.merchantName}>{item.merchantName}</strong>
                    <span className="guarantee-merchant-meta">
                      <span>{item.depositAmount ? item.depositAmount : "未填写保证金"}</span>
                      <span className="guarantee-merchant-sep" aria-hidden="true">
                        ·
                      </span>
                      <span>{item.domains.length} 个网址</span>
                    </span>
                  </span>
                  <span className="guarantee-merchant-side">
                    <span className={item.enabled ? "payout-status" : "guarantee-merchant-off"}>{item.enabled ? "已启用" : "已停用"}</span>
                    <span className="guarantee-merchant-action">{expanded ? "收起" : "展开编辑"}</span>
                  </span>
                </button>
                {expanded ? (
                  <div id={formId} className="guarantee-merchant-body">
                    <PlatformFields
                      draft={edit}
                      urlField={editUrls[item.id] ?? ""}
                      onChange={(next) => setEdits((current) => ({ ...current, [item.id]: next }))}
                      onUrlField={(value) => setEditUrls((current) => ({ ...current, [item.id]: value }))}
                      onFile={(file) => onEditFile(item.id, file)}
                    />
                    <div className="row-actions">
                      <button className="btn" type="button" disabled={busy} onClick={() => void savePlatform(item.id)}>
                        保存
                      </button>
                      <button
                        className="btn danger"
                        type="button"
                        disabled={busy}
                        onClick={() => void removePlatform(item.id, item.merchantName)}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}

function PlatformFields({
  draft,
  urlField,
  onChange,
  onUrlField,
  onFile,
}: {
  draft: Draft;
  urlField: string;
  onChange: (next: Draft) => void;
  onUrlField: (value: string) => void;
  onFile: (file: File | undefined) => void;
}) {
  const logo = visibleLogo(draft.logoUrl);
  return (
    <div className="guarantee-admin-fields">
      <div className="grid-2" style={{ marginTop: 14 }}>
        <label className="field">
          所属商家
          <input
            value={draft.merchantName}
            maxLength={80}
            placeholder="例如 6G全球"
            onChange={(event) => onChange({ ...draft, merchantName: event.target.value })}
          />
        </label>
        <label className="field">
          担保等级
          <input
            value={draft.guaranteeLevel}
            maxLength={40}
            placeholder="例如 全方位保障"
            onChange={(event) => onChange({ ...draft, guaranteeLevel: event.target.value })}
          />
        </label>
        <label className="field">
          已缴保证金
          <input
            value={draft.depositAmount}
            maxLength={80}
            placeholder="例如 10,000,000 USDT"
            onChange={(event) => onChange({ ...draft, depositAmount: event.target.value })}
          />
        </label>
        <label className="field">
          保证金备注
          <input
            value={draft.depositNote}
            maxLength={80}
            placeholder="例如 等值10,000,000美金"
            onChange={(event) => onChange({ ...draft, depositNote: event.target.value })}
          />
        </label>
        <label className="field">
          担保状态
          <input
            value={draft.statusLabel}
            maxLength={20}
            placeholder="担保中"
            onChange={(event) => onChange({ ...draft, statusLabel: event.target.value })}
          />
        </label>
        <label className="field">
          生效时间
          <input
            value={draft.effectiveTime}
            maxLength={40}
            placeholder="例如 2026/07/04 22:21:32"
            onChange={(event) => onChange({ ...draft, effectiveTime: event.target.value })}
          />
        </label>
      </div>
      <label className="field" style={{ marginTop: 14 }}>
        担保网址
        <textarea
          value={draft.domains}
          rows={3}
          spellCheck={false}
          placeholder={"每行一个网址，例如\n6g.com\n6g88.com"}
          onChange={(event) => onChange({ ...draft, domains: event.target.value })}
        />
      </label>
      <label className="field" style={{ marginTop: 14 }}>
        验证成功提示语
        <input
          value={draft.verifiedNotice}
          maxLength={200}
          placeholder="留空则使用默认提示"
          onChange={(event) => onChange({ ...draft, verifiedNotice: event.target.value })}
        />
      </label>
      <div className="field" style={{ marginTop: 14 }}>
        商家 Logo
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
              onUrlField(value);
              onChange({ ...draft, logoUrl: value.trim() });
            }}
          />
          <button
            className="text-btn"
            type="button"
            onClick={() => {
              onChange({ ...draft, logoUrl: "" });
              onUrlField("");
            }}
          >
            清除
          </button>
        </div>
      </div>
      <label className="field" style={{ marginTop: 14 }}>
        商家简介
        <textarea
          value={draft.intro}
          rows={3}
          placeholder="可选，支持多行"
          onChange={(event) => onChange({ ...draft, intro: event.target.value })}
        />
        <span className="field-hint">支持 **加粗** 和 [链接文字](https://网址)，也可直接填写 https:// 网址。</span>
      </label>
      <label className="field" style={{ marginTop: 14 }}>
        担保内容
        <textarea
          value={draft.guaranteeContent}
          rows={3}
          placeholder="可选，支持多行"
          onChange={(event) => onChange({ ...draft, guaranteeContent: event.target.value })}
        />
        <span className="field-hint">支持 **加粗** 和 [链接文字](https://网址)，也可直接填写 https:// 网址。</span>
      </label>
      <label className="field" style={{ marginTop: 14 }}>
        担保规则
        <textarea
          value={draft.guaranteeRules}
          rows={3}
          placeholder="可选，支持多行"
          onChange={(event) => onChange({ ...draft, guaranteeRules: event.target.value })}
        />
        <span className="field-hint">支持 **加粗** 和 [链接文字](https://网址)，也可直接填写 https:// 网址。</span>
      </label>
      <label className="field check-field" style={{ marginTop: 14 }}>
        <span>
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => onChange({ ...draft, enabled: event.target.checked })}
          />
          启用担保验证
        </span>
      </label>
    </div>
  );
}

function toDraft(item: GuaranteePlatform): Draft {
  return {
    merchantName: item.merchantName,
    logoUrl: item.logoUrl,
    domains: item.domains.join("\n"),
    guaranteeLevel: item.guaranteeLevel,
    depositAmount: item.depositAmount,
    depositNote: item.depositNote,
    verifiedNotice: item.verifiedNotice,
    effectiveTime: item.effectiveTime,
    statusLabel: item.statusLabel || GUARANTEE_DEFAULT_STATUS,
    intro: item.intro,
    guaranteeContent: item.guaranteeContent,
    guaranteeRules: item.guaranteeRules,
    enabled: item.enabled,
  };
}

