import type { SiteTheme } from "@monyo-markets/contract";
const safe = Symbol("html");
type SafeHtml = { readonly [safe]: string };
const escapes: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};

export function html(parts: TemplateStringsArray, ...values: (SafeHtml | string | number)[]): SafeHtml {
  return {
    [safe]: parts.reduce((output, part, index) => {
      if (index === 0) return part;
      const value = values[index - 1];
      const escaped = typeof value === "object" ? value[safe] : String(value).replace(/[&<>"']/g, (char) => escapes[char]);
      return output + escaped + part;
    }, ""),
  };
}

export function htmlString(markup: SafeHtml): string {
  return markup[safe];
}

export function document(
  title: string, content: SafeHtml, bodyClass = "", theme?: Pick<SiteTheme, "name"> & Partial<Pick<SiteTheme, "decoration">>,
  head?: SafeHtml,
): string {
  const themeAttribute = theme ? html` data-theme="${theme.name}"` : html``;
  const snowLayer = theme?.decoration === "snow" || theme?.decoration === "light-snow"
    ? html`<span class="snow-layer"></span>` : html``;
  const decoration = theme ? html`<div class="theme-fx theme-fx-${theme.name}" aria-hidden="true">${snowLayer}</div>` : html``;
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/plain.css">${head ?? ""}</head>
<body${bodyClass ? html` class="${bodyClass}"` : html``}${themeAttribute}>${decoration}${content}</body></html>`[safe];
}

export function page(title: string, content: SafeHtml, head?: SafeHtml): string {
  return document(title, html`<main>${content}</main>`, undefined, undefined, head);
}
