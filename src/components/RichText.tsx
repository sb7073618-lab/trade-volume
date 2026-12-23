import React, { Fragment, type ReactNode } from "react";
import { splitRichTextParagraphs, type RichTextNode } from "@/lib/rich-text";

export function RichText({ text }: { text: string }) {
  const paragraphs = splitRichTextParagraphs(text);
  return (
    <div className="guarantee-rich-text">
      {paragraphs.map((lines, paragraphIndex) => (
        <p key={paragraphIndex} className="guarantee-copy-paragraph">
          {lines.map((nodes, lineIndex) => (
            <Fragment key={lineIndex}>
              {lineIndex > 0 ? <br /> : null}
              {renderNodes(nodes, `${paragraphIndex}-${lineIndex}`)}
            </Fragment>
          ))}
        </p>
      ))}
    </div>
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
