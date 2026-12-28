import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { Marked, type Token, type Tokens } from "marked";
import { fileRefToOpenPath, findFileRefs } from "../shared/fileRef";
import { foldCase } from "../shared/foldCase";
import { MERMAID_BLOCK } from "./mermaid";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Beyond this a code block is escaped, not highlighted: hljs tokenises the whole string on every
 * streaming frame, so a huge paste can dominate render time. Tool output already has a similar cap. */
const MAX_HIGHLIGHT_CHARS = 20_000;
/** Bound the render cache by both entries and rough size; streamed deltas are all distinct keys. One
 * long reply alone holds hundreds of blocks: a cache smaller than that would drop and redo them all. */
const MAX_CACHE_ENTRIES = 3000;
const MAX_CACHE_CHARS = 2_000_000;

let copyLabel = "Copy";
let applyLabel = "Apply to file";
export function setCopyLabel(label: string): void {
  copyLabel = label;
  cache.clear();
  cacheChars = 0;
}
export function setApplyLabel(label: string): void {
  applyLabel = label;
  cache.clear();
  cacheChars = 0;
}

export function highlight(code: string, lang?: string): string {
  const language = lang && hljs.getLanguage(lang) ? lang : undefined;
  if (!language || code.length > MAX_HIGHLIGHT_CHARS) return escapeHtml(code);
  try {
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(code);
  }
}

// DOMPurify keeps `class`, so a reply could forge the renderer's `.code-block .code-header
// .code-copy` structure and regain the copy handler with attacker-chosen text. Mark our own buttons
// with a class generated per page load: untrusted markdown cannot guess it, and it never appears in
// a stored message or in the protocol.
const marker = Math.random().toString(36).slice(2);
const copyMarker = `code-copy-${marker}`;
const applyMarker = `code-apply-${marker}`;

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    code({ text, lang }: Tokens.Code): string {
      const language = (lang ?? "").trim().split(/\s+/)[0] ?? "";
      return (
        `<div class="code-block${language.toLowerCase() === "mermaid" ? ` ${MERMAID_BLOCK}` : ""}"><div class="code-header"><span class="code-lang">${escapeHtml(language)}</span>` +
        `<button type="button" class="code-copy ${copyMarker}" data-action="copy-code">${escapeHtml(copyLabel)}</button>` +
        `<button type="button" class="code-apply ${applyMarker}" data-action="apply-code">${escapeHtml(applyLabel)}</button></div>` +
        `<pre><code class="hljs${language ? ` language-${escapeHtml(language)}` : ""}">${highlight(text, language)}</code></pre></div>`
      );
    },
    // An `<input>` is dropped by the sanitiser, and with it what is done and what is not.
    checkbox({ checked }: Tokens.Checkbox): string {
      return `<span class="task-box${checked ? " done" : ""}">${checked ? "☑" : "☐"}</span> `;
    },
  },
});

const cache = new Map<string, string>();
let cacheChars = 0;

/** Code and existing links keep their text: only prose gets clickable file references. */
const LINKIFY_SKIP = "pre, code, a, script, style, textarea";

/**
 * Turns `src/app.ts:42` in prose into a link the host can open at the exact line.
 *
 * We use a `data-file` attribute instead of an `href` with a path: DOMPurify (rightly) rejects
 * hrefs whose scheme it cannot recognise, and `foo.ts:42` looks like a custom scheme to it.
 * The click is handled by the delegate in `app.tsx`, which posts `openFile` with this value.
 */
function linkifyFileRefs(root: HTMLElement): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);

  for (const node of nodes) {
    const value = node.nodeValue ?? "";
    if (!value || node.parentElement?.closest(LINKIFY_SKIP)) continue;
    const refs = findFileRefs(value);
    if (refs.length === 0) continue;

    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const ref of refs) {
      if (ref.start < cursor) continue;
      fragment.append(value.slice(cursor, ref.start));
      const link = document.createElement("a");
      link.href = "#";
      link.className = "file-ref";
      link.textContent = ref.text;
      link.title = ref.text;
      link.setAttribute("data-file", fileRefToOpenPath(ref.text));
      fragment.append(link);
      cursor = ref.start + ref.text.length;
    }
    fragment.append(value.slice(cursor));
    node.parentNode?.replaceChild(fragment, node);
  }
}

/**
 * The webview CSP only loads images from the extension and `data:` URLs, so a remote image in a
 * reply rendered as a broken icon. Show it as a link to the image instead (which also keeps model
 * output from pinging a URL when the reply is displayed); anything else becomes its alt text.
 */
function replaceBlockedImages(root: HTMLElement): void {
  for (const img of root.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    if (/^data:image\//i.test(src)) continue;
    const label = img.getAttribute("alt")?.trim() || src;
    if (/^https?:\/\//i.test(src)) {
      const link = document.createElement("a");
      link.href = src;
      link.className = "md-image-link";
      link.title = src;
      link.textContent = label;
      img.replaceWith(link);
    } else {
      img.replaceWith(document.createTextNode(img.getAttribute("alt") ?? ""));
    }
  }
}

/**
 * Wraps query matches in `<mark>` inside already-sanitised HTML. Walking text nodes (instead of
 * string-replacing the HTML) keeps Markdown formatting, links and code structure intact and never
 * re-parses model-controlled markup a second time.
 */
function highlightTextNodes(root: HTMLElement, query: string): void {
  const needle = query.toLowerCase();
  if (!needle) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const value = node.nodeValue ?? "";
    const lower = foldCase(value);
    if (!lower.includes(needle)) continue;
    const fragment = document.createDocumentFragment();
    let from = 0;
    let at = lower.indexOf(needle);
    while (at !== -1) {
      if (at > from) fragment.append(value.slice(from, at));
      const mark = document.createElement("mark");
      mark.dataset.searchMatch = "true";
      mark.textContent = value.slice(at, at + needle.length);
      fragment.append(mark);
      from = at + needle.length;
      at = lower.indexOf(needle, from);
    }
    fragment.append(value.slice(from));
    node.parentNode?.replaceChild(fragment, node);
  }
}

/** A hit moves to the end, so the blocks on screen outlive the partial ones left by streaming. */
function recall(key: string): string | undefined {
  const html = cache.get(key);
  if (html === undefined) return undefined;
  cache.delete(key);
  cache.set(key, html);
  return html;
}

function remember(key: string, html: string): string {
  cache.set(key, html);
  cacheChars += key.length + html.length;
  while (cache.size > MAX_CACHE_ENTRIES || cacheChars > MAX_CACHE_CHARS) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    cacheChars -= oldest.length + (cache.get(oldest)?.length ?? 0);
    cache.delete(oldest);
  }
  return html;
}

function hasRawHtml(tokens: Token[]): boolean {
  let found = false;
  marked.walkTokens(tokens, (token) => {
    if (token.type === "html") found = true;
  });
  return found;
}

/**
 * The same HTML as `renderMarkdown`, split into the top-level blocks of the document. Each block is
 * rendered, sanitised and cached on its own, so a streaming reply only pays for the block that is
 * still growing instead of the whole text on every frame.
 *
 * Raw HTML may open a tag in one block and close it in another, so such a document stays whole.
 */
export function renderMarkdownBlocks(source: string, query = ""): string[] {
  if (query.trim()) return [renderMarkdown(source, query)];
  const tokens = marked.lexer(source);
  // Consecutive top-level `text` tokens are joined by the parser: they cannot be rendered apart.
  if (tokens.some((token) => token.type === "text") || (/<[a-z!/?]/i.test(source) && hasRawHtml(tokens))) return [renderMarkdown(source)];
  // A link definition can change blocks that come before it.
  const links = Object.keys(tokens.links).length > 0 ? JSON.stringify(tokens.links) : "";
  const blocks: string[] = [];
  for (const token of tokens) {
    if (token.type === "space" || token.type === "def") continue;
    const key = `\0${token.type}\0${links}\0${token.raw}`;
    blocks.push(recall(key) ?? remember(key, finishHtml(marked.parser([token]))));
  }
  return blocks;
}

/**
 * Markdown → sanitised HTML, optionally with search matches marked. The cache only holds the
 * unmarked variant: a query changes far more often than a message and marking is cheap.
 */
export function renderMarkdown(source: string, query = ""): string {
  const search = query.trim().toLowerCase();
  if (!search) {
    const hit = recall(source);
    if (hit !== undefined) return hit;
  }
  const html = finishHtml(marked.parse(source, { async: false }) as string, search);
  return search ? html : remember(source, html);
}

/** Untrusted HTML from the Markdown parser → what the chat shows. Every path goes through here. */
function finishHtml(raw: string, search = ""): string {
  // Sanitise the model's HTML *before* linkifying. DOMPurify keeps `data-*` attributes by default,
  // so adding our `data-file` links first would let a crafted `<a data-file="...">` in a reply
  // survive as a clickable local-file link. FORBID_ATTR is defence in depth for the same reason.
  const clean = DOMPurify.sanitize(raw, {
    FORBID_TAGS: ["style", "form", "input", "textarea", "select", "iframe"],
    // Our code-block buttons get `data-action` back in the DOM pass below. Forbidding it here
    // stops a reply from smuggling in a fake "Copy" button that copies attacker-chosen text.
    FORBID_ATTR: ["style", "data-file", "data-action"],
  });
  const dom = new DOMParser().parseFromString(clean, "text/html");
  // Restore `data-action` only on buttons the renderer marked. A reply with the same static classes
  // but no marker stays inert (and the delegate in app.tsx never copies anything from it).
  for (const button of dom.body.querySelectorAll<HTMLElement>(`.code-block .code-header .code-copy.${copyMarker}`)) {
    button.dataset.action = "copy-code";
  }
  for (const button of dom.body.querySelectorAll<HTMLElement>(`.code-block .code-header .code-apply.${applyMarker}`)) {
    button.dataset.action = "apply-code";
  }
  replaceBlockedImages(dom.body);
  linkifyFileRefs(dom.body);
  highlightTextNodes(dom.body, search);
  return dom.body.innerHTML;
}
