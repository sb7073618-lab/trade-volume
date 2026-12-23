export type RichTextNode =
  | { type: "text"; value: string }
  | { type: "strong"; children: RichTextNode[] }
  | { type: "link"; href: string; children: RichTextNode[] };

const TRAILING_URL_PUNCT = new Set([
  ")",
  "]",
  ".",
  ",",
  ";",
  ":",
  "!",
  "?",
  "'",
  '"',
  "`",
  "）",
  "】",
  "。",
  "，",
  "、",
  "；",
  "：",
  "！",
  "？",
  "》",
  "」",
  "』",
  "〉",
  "〕",
  "］",
  "｝",
  "”",
  "’",
]);

const BARE_URL_PATTERN = /^https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i;
const MARKDOWN_LINK_PATTERN = /^\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)/;

export function safeHttpUrl(raw: string): string | null {
  const value = raw.trim();
  if (value === "" || /[\s<>"'`]/.test(value)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return value;
}

export function stripTrailingUrlPunctuation(raw: string): { href: string; trailing: string } {
  let href = raw;
  let trailing = "";
  while (href.length > 0) {
    const last = href[href.length - 1] ?? "";
    if (!TRAILING_URL_PUNCT.has(last)) break;
    href = href.slice(0, -1);
    trailing = last + trailing;
  }
  return { href, trailing };
}

export function parseRichText(input: string): RichTextNode[][] {
  return input.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map((line) => parseInline(line, 0, true));
}

export function splitRichTextParagraphs(input: string): RichTextNode[][][] {
  const paragraphs: RichTextNode[][][] = [];
  let current: RichTextNode[][] = [];
  for (const line of parseRichText(input)) {
    if (isBlankRichTextLine(line)) {
      if (current.length > 0) {
        paragraphs.push(current);
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) paragraphs.push(current);
  return paragraphs;
}

function isBlankRichTextLine(nodes: RichTextNode[]): boolean {
  if (nodes.length === 0) return true;
  return nodes.every((node) => node.type === "text" && node.value.trim() === "");
}

function parseInline(input: string, depth: number, allowLinks: boolean): RichTextNode[] {
  if (input === "") return [];
  if (depth > 8) return [{ type: "text", value: input }];

  const nodes: RichTextNode[] = [];
  let index = 0;
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) nodes.push({ type: "text", value: input.slice(textStart, end) });
  };

  while (index < input.length) {
    if (input.startsWith("**", index)) {
      const close = findBoldClose(input, index + 2, allowLinks);
      if (close > index + 2) {
        flushText(index);
        nodes.push({
          type: "strong",
          children: parseInline(input.slice(index + 2, close), depth + 1, allowLinks),
        });
        index = close + 2;
        textStart = index;
        continue;
      }
    }

    if (allowLinks && input[index] === "[") {
      const matched = MARKDOWN_LINK_PATTERN.exec(input.slice(index));
      if (matched) {
        const raw = matched[0];
        const label = matched[1] ?? "";
        const href = safeHttpUrl(matched[2] ?? "");
        flushText(index);
        if (href) {
          nodes.push({
            type: "link",
            href,
            children: parseInline(label, depth + 1, false),
          });
        } else {
          nodes.push({ type: "text", value: raw });
        }
        index += raw.length;
        textStart = index;
        continue;
      }
    }

    if (allowLinks && isBareUrlStart(input, index)) {
      const matched = BARE_URL_PATTERN.exec(input.slice(index));
      if (matched) {
        const stripped = stripTrailingUrlPunctuation(matched[0]);
        const href = safeHttpUrl(stripped.href);
        if (href) {
          flushText(index);
          nodes.push({
            type: "link",
            href,
            children: [{ type: "text", value: stripped.href }],
          });
          if (stripped.trailing) nodes.push({ type: "text", value: stripped.trailing });
          index += matched[0].length;
          textStart = index;
          continue;
        }
      }
    }

    index += 1;
  }

  flushText(input.length);
  return mergeText(nodes);
}

function findBoldClose(input: string, start: number, allowLinks: boolean): number {
  let index = start;
  while (index < input.length) {
    if (allowLinks && input[index] === "[") {
      const matched = MARKDOWN_LINK_PATTERN.exec(input.slice(index));
      if (matched) {
        index += matched[0].length;
        continue;
      }
    }
    if (input.startsWith("**", index)) return index;
    index += 1;
  }
  return -1;
}

function isBareUrlStart(input: string, index: number): boolean {
  const slice = input.slice(index, index + 8).toLowerCase();
  return slice.startsWith("https://") || slice.startsWith("http://");
}

function mergeText(nodes: RichTextNode[]): RichTextNode[] {
  const merged: RichTextNode[] = [];
  for (const node of nodes) {
    const previous = merged[merged.length - 1];
    if (node.type === "text" && previous?.type === "text") {
      previous.value += node.value;
    } else {
      merged.push(node);
    }
  }
  return merged;
}
