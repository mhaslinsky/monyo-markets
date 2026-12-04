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

export function document(title: string, content: SafeHtml, bodyClass = ""): string {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/site.css"></head>
<body${bodyClass ? html` class="${bodyClass}"` : html``}>${content}</body></html>`[safe];
}

export function page(title: string, content: SafeHtml): string {
  return document(title, html`<main>${content}</main>`);
}
