import Link from "next/link.js";
import { parseFragment } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { createElement } from "react";
import type { ReactNode } from "react";

function marketHref(node: DefaultTreeAdapterTypes.Element) {
  return node.tagName === "a" ? node.attrs.find(({ name, value }) => name === "href" && value.startsWith("/markets/"))?.value : undefined;
}

export function profileMarkup(html: string): ReactNode[] {
  const markup = parseFragment(html, { sourceCodeLocationInfo: true });
  function hasMarketLink(node: DefaultTreeAdapterTypes.ChildNode): boolean {
    return "tagName" in node && (marketHref(node) !== undefined || node.childNodes.some(hasMarketLink));
  }
  function render(node: DefaultTreeAdapterTypes.ChildNode, index: number): ReactNode {
    if ("value" in node) return node.value;
    if (!("tagName" in node)) return null;
    const { tagName, attrs, sourceCodeLocation: location, childNodes } = node;
    const props = Object.fromEntries(attrs.map(({ name, value }) => [name === "class" ? "className" : name, value]));
    const href = marketHref(node);
    if (href) {
      return <Link key={index} {...props} href={href}>{childNodes.map(render)}</Link>;
    }
    if (location?.startTag && location.endTag && !childNodes.some(hasMarketLink)) {
      const inner = html.slice(location.startTag.endOffset, location.endTag.startOffset);
      return createElement(tagName, { ...props, key: index, dangerouslySetInnerHTML: { __html: inner } });
    }
    return createElement(tagName, { ...props, key: index }, childNodes.map(render));
  }
  return markup.childNodes.map(render);
}
