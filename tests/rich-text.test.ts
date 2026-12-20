import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RichText } from "../src/components/RichText";
import { parseRichText, safeHttpUrl, splitRichTextParagraphs, stripTrailingUrlPunctuation } from "../src/lib/rich-text";

const SAMPLE_RULES = `**5. 验证方式**

**（1）如何验证**：因为“**网址是唯一的理赔依据**”，所以充币前可以先到大资本官网（[dzb66.vip](https://dzb66.vip) 或 [www.dzb66.vip](https://www.dzb66.vip)）查询当前网址是否在担保范围内。

**（2）验证步骤**：请务必手动输入大资本官网 [dzb66.vip](https://dzb66.vip)，然后复制当前平台完整网址进行查验；请勿相信或点击可疑链接，以免遇到假的大资本。`;

function render(text: string): string {
  return renderToStaticMarkup(createElement(RichText, { text }));
}

describe("担保文案安全富文本", () => {
  it("把带中文括号的 Markdown 链接渲染成可点击超链接", () => {
    const html = render("（[dzb66.vip](https://dzb66.vip) 或 [www.dzb66.vip](https://www.dzb66.vip)）");
    assert.match(html, /（<a [^>]*href="https:\/\/dzb66\.vip"[^>]*>dzb66\.vip<\/a> 或 <a [^>]*href="https:\/\/www\.dzb66\.vip"[^>]*>www\.dzb66\.vip<\/a>）/);
    assert.match(html, /target="_blank"/);
    assert.match(html, /rel="noopener noreferrer"/);
    assert.equal(html.includes("[dzb66.vip]"), false);
  });

  it("渲染加粗标题、序号和中文引号内的加粗", () => {
    const html = render(SAMPLE_RULES);
    assert.match(html, /<strong>5\. 验证方式<\/strong>/);
    assert.match(html, /<strong>（1）如何验证<\/strong>/);
    assert.match(html, /“<strong>网址是唯一的理赔依据<\/strong>”/);
    assert.match(html, /<strong>（2）验证步骤<\/strong>/);
    assert.equal(html.includes("**5. 验证方式**"), false);
    assert.equal(html.includes("**（1）如何验证**"), false);
    assert.match(html, /<p class="guarantee-copy-paragraph"><strong>5\. 验证方式<\/strong><\/p>/);
    assert.match(html, /<p class="guarantee-copy-paragraph"><strong>（1）如何验证<\/strong>/);
    assert.equal((html.match(/<p class="guarantee-copy-paragraph">/g) ?? []).length, 3);
  });

  it("按空行拆成独立段落，并保留段内换行", () => {
    const html = render("第一段第一行\n第一段第二行\n\n第二段");
    assert.match(
      html,
      /<p class="guarantee-copy-paragraph">第一段第一行<br\/>第一段第二行<\/p><p class="guarantee-copy-paragraph">第二段<\/p>/,
    );
    assert.equal(splitRichTextParagraphs("甲\n\n\n乙").length, 2);
    assert.equal(splitRichTextParagraphs("   \n正文").length, 1);
  });

  it("自动链接裸 https 地址并去掉末尾中英文标点", () => {
    const html = render("请打开 https://dzb66.vip。也可访问 https://www.dzb66.vip，或 https://dzb66.vip）以及 https://dzb66.vip.");
    assert.match(html, /请打开 <a [^>]*href="https:\/\/dzb66\.vip"[^>]*>https:\/\/dzb66\.vip<\/a>。也可访问/);
    assert.match(html, /href="https:\/\/dzb66\.vip"/);
    assert.match(html, /href="https:\/\/www\.dzb66\.vip"/);
    assert.equal(html.includes('href="https://dzb66.vip。"'), false);
    assert.equal(html.includes('href="https://www.dzb66.vip，"'), false);
    assert.equal(html.includes('href="https://dzb66.vip）"'), false);
    assert.equal(html.includes('href="https://dzb66.vip."'), false);
    assert.match(html, /<\/a>。/);
    assert.match(html, /<\/a>，/);
    assert.match(html, /<\/a>）/);
    assert.match(html, /<\/a>\./);

    const stripped = stripTrailingUrlPunctuation("https://dzb66.vip）。");
    assert.equal(stripped.href, "https://dzb66.vip");
    assert.equal(stripped.trailing, "）。");
  });

  it("拒绝 javascript 与 data 协议，按纯文本展示", () => {
    const markdown = render("[点击这里](javascript:alert(1)) 以及 [bad](data:text/html,hi)");
    assert.equal(markdown.includes("<a "), false);
    assert.equal(markdown.includes("href="), false);
    assert.match(markdown, /\[点击这里\]\(javascript:alert\(1\)\)/);
    assert.match(markdown, /\[bad\]\(data:text\/html,hi\)/);

    const bare = render("javascript:alert(1) data:text/html,hi");
    assert.equal(bare.includes("<a "), false);
    assert.match(bare, /javascript:alert\(1\)/);

    assert.equal(safeHttpUrl("javascript:alert(1)"), null);
    assert.equal(safeHttpUrl("data:text/html,hi"), null);
    assert.equal(safeHttpUrl("https://dzb66.vip"), "https://dzb66.vip");
  });

  it("支持加粗与链接相邻或互相包含，并转义原始 HTML", () => {
    const html = render("**<strong>官网</strong> [**dzb66.vip**](https://dzb66.vip)** 与 **请看 [dzb66.vip](https://dzb66.vip)**");
    assert.match(html, /<strong>&lt;strong&gt;官网&lt;\/strong&gt; <a [^>]*href="https:\/\/dzb66\.vip"[^>]*><strong>dzb66\.vip<\/strong><\/a><\/strong>/);
    assert.match(html, /<strong>请看 <a [^>]*href="https:\/\/dzb66\.vip"[^>]*>dzb66\.vip<\/a><\/strong>/);
    assert.equal(html.includes("<strong>官网</strong>"), false);
    assert.equal(html.includes("[**dzb66.vip**]"), false);

    const parsed = parseRichText("**请看 [dzb66.vip](https://dzb66.vip)**");
    assert.equal(parsed[0]?.[0]?.type, "strong");
  });
});
