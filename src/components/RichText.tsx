import React, { Fragment, type ReactNode } from "react";
import { parseRichText, type RichTextNode } from "@/lib/rich-text";

export function RichText({ text }: { text: string }) {
  const lines = parseRichText(text);
  return (
    <>
      {lines.map((nodes, lineIndex) => (
        <Fragment key={lineIndex}>
          {lineIndex > 0 ? "\n" : null}
          {renderNodes(nodes, `${lineIndex}`)}
        </Fragment>
      ))}
    </>
  );
}

function renderNodes(nodes: RichTextNode[], keyPrefix: string): ReactNode {
  return nodes.map((node, index) => renderNode(node, `${keyPrefix}-${index}`));
}

function renderNode(node: RichTextNode, key: string): ReactNode {
  if (node.type === "text") return <Fragment key={key}>{node.value}</Fragment>;
  if (node.type === "strong") return <strong key={key}>{renderNodes(node.children, key)}</strong>;
  return (
    <a key={key} className="guarantee-copy-link" href={node.href} target="_blank" rel="noopener noreferrer">
      {renderNodes(node.children, key)}
    </a>
  );
}
