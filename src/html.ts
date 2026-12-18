// Tiny HTML templating: every interpolated value is escaped unless wrapped in raw().

export class Raw {
  constructor(readonly html: string) {}
  toString(): string {
    return this.html;
  }
}

export function raw(html: string): Raw {
  return new Raw(html);
}

export function escape(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function render(v: unknown): string {
  if (v instanceof Raw) return v.html;
  if (Array.isArray(v)) return v.map(render).join("");
  if (v === null || v === undefined || v === false) return "";
  return escape(v);
}

export function h(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = strings[0] ?? "";
  values.forEach((v, i) => {
    out += render(v) + (strings[i + 1] ?? "");
  });
  return new Raw(out);
}

/** JSON safe to place inside a <script> element. */
export function jsonForScript(value: unknown): Raw {
  return raw(JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026"));
}

const CSS = `
:root{--ink:#1d2433;--muted:#5b6478;--line:#d9dde6;--bg:#f7f8fa;--accent:#1f5fbf;--ok:#1d7a46;--warn:#9a5b00;--bad:#b42318}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:720px;margin:0 auto;padding:24px 16px 64px}h1{font-size:1.6rem;margin:.2em 0 .4em}h2{font-size:1.15rem;margin:1.6em 0 .5em}
a{color:var(--accent)}.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:12px 0}
.muted{color:var(--muted)}.small{font-size:.9rem}label{display:block;margin:.7em 0 .25em;font-weight:600}
input,select,textarea{font:inherit;width:100%;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:#fff}
input[type=checkbox],input[type=radio]{width:auto}button,.button{font:inherit;display:inline-block;padding:9px 16px;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer;text-decoration:none}
button.secondary{background:#fff;color:var(--accent)}button.danger{background:#fff;color:var(--bad);border-color:var(--bad)}button:disabled{opacity:.5;cursor:default}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.slots{display:flex;flex-wrap:wrap;gap:6px}.slots button{background:#fff;color:var(--accent);padding:6px 10px}
.slots button.on{background:var(--accent);color:#fff}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:6px 4px;border-bottom:1px solid var(--line);vertical-align:top}
.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}code{background:#eef1f6;padding:2px 5px;border-radius:5px;word-break:break-all}
footer{max-width:720px;margin:0 auto;padding:0 16px 32px;color:var(--muted);font-size:.85rem}
`;

export function page(title: string, body: Raw, opts: { script?: Raw } = {}): Response {
  const html = h`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="Standing lets clients book a whole recurring series of sessions in Calendly at once. Free and open source.">
<style>${raw(CSS)}</style></head>
<body><main>${body}</main>
<footer>Standing is free and open source. It is not made by or affiliated with Calendly.
<a href="/privacy">Privacy</a> · <a href="https://github.com/thomas-sodon/standing">Source</a></footer>
${opts.script ? h`<script>${opts.script}</script>` : ""}</body></html>`;
  return new Response(html.html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'self' https://auth.calendly.com; base-uri 'none'; frame-ancestors 'none'",
      // same-origin, not no-referrer: no-referrer makes browsers send "Origin: null" on
      // form posts. same-origin still keeps private series links from other sites.
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
