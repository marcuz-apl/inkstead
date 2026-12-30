// Turns Markdown into HTML.
import MarkdownIt from "markdown-it";
import Prism from "prismjs";
import loadLanguages from "prismjs/components/index.js";

// ---- Code colouring -------------------------------------------------------
// Add a language here to colour it. Anything not listed is shown as plain text.
loadLanguages.silent = true;
loadLanguages(["bash", "batch", "powershell", "yaml", "json", "python", "ini", "sql", "c", "cpp", "docker", "typescript"]);
const sameAs = { sh: "bash", shell: "bash", console: "bash", cmd: "batch", bat: "batch", ps1: "powershell", yml: "yaml", js: "javascript", ts: "typescript", dockerfile: "docker" };

export const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const entities = { amp: "&", lt: "<", gt: ">", quot: '"' };
export const plainText = (html) => html.replace(/<\/?(?:a|b|code|em|i|mark|s|span|strong|sub|sup|u)\b[^>]*>/gi, "").replace(/<[^>]+>/g, " ").replace(/&(amp|lt|gt|quot);/g, (_, n) => entities[n]).replace(/\s+/g, " ").trim();

function highlight(code, lang = "") {
  const name = lang.toLowerCase();
  const grammar = Prism.languages[sameAs[name] || name];
  const html = typeof grammar === "object" ? Prism.highlight(code, grammar, sameAs[name] || name) : escapeHtml(code);
  return `<pre tabindex="0"><code>${html}</code></pre>`;
}

const md = new MarkdownIt({ html: true, linkify: false, highlight });
const strict = new MarkdownIt({ html: false, linkify: false, highlight }); // shows HTML as text: for posts that came by email

// ---- Heading anchors ------------------------------------------------------
// Same rule as the old blog, so links to a section (/post/#step-2) still work.
const headingId = (text) =>
  encodeURIComponent(text.toWellFormed().trim().toLowerCase().replace(/[\][!"#$%&'()*+,./:;<=>?@\\^_{|}~]/g, "").replace(/\s+/g, "-").replace(/^-|-{2,}|-$/g, ""));

for (const m of [md, strict]) m.core.ruler.push("heading_ids", (state) => {
  const used = Object.create(null);
  state.tokens.forEach((token, i) => {
    if (token.type !== "heading_open") return;
    const text = state.tokens[i + 1].children.map((c) => (c.type === "softbreak" ? " " : c.content)).join("");
    const id = headingId(text);
    if (!id) return;
    used[id] = (used[id] ?? -1) + 1;
    token.attrSet("id", used[id] ? `${id}-${used[id]}` : id);
  });
});

// ---- Callouts -------------------------------------------------------------
// A quote that starts with [!NOTE], [!TIP] or [!WARNING] becomes a callout.
for (const m of [md, strict]) m.core.ruler.before("inline", "callouts", (state) => {
  const t = state.tokens;
  for (let i = 0; i < t.length - 2; i++) {
    if (t[i].type !== "blockquote_open" || t[i + 2].type !== "inline") continue;
    const found = t[i + 2].content.match(/^\[!([a-z]+)\]\s*/i);
    if (!found) continue;
    const kind = found[1].toLowerCase();
    t[i].attrSet("class", `callout ${kind}`);
    t[i + 2].content = t[i + 2].content.slice(found[0].length);
    const title = new state.Token("html_block", "", 0);
    title.content = `<p class="callout-title">${kind[0].toUpperCase() + kind.slice(1)}</p>\n`;
    t.splice(i + 1, t[i + 2].content ? 0 : 3, title);
  }
});

export const minutes = (html) => Math.max(1, Math.round((plainText(html).match(/[\p{L}\p{N}]+/gu) || []).length / 230));
export const renderInline = (markdown) => md.renderInline(markdown);
export const render = (markdown, noHtml = false) => (noHtml ? strict : md).render(markdown);

export function summary(html) {
  const text = plainText((html.match(/<p>[\s\S]*?<\/p>/g) || []).join(" "));
  return text.length > 160 ? text.slice(0, 157).replace(/\s\S*$/, "") + "…" : text;
}
export const sections = (html) => [...html.matchAll(/<h2 id="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g)].map(([, id, text]) => ({ id, text: plainText(text) }));
