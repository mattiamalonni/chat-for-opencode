import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

/**
 * Mermaid diagrams in replies.
 *
 * - The library is a separate bundle (`dist/mermaid.js`, built from `mermaid/entry.ts`) loaded on
 *   the first diagram with the same nonce as the chat script, so the CSP stays `script-src 'nonce-…'`.
 * - Diagrams are shown as an `<img>` with an SVG `data:` URL. The webview CSP has no inline styles,
 *   which Mermaid's SVG needs; an image document keeps them, runs no script, and adds nothing the
 *   reply can interact with. The code block stays available behind **Source**.
 * - Sources are rendered once and cached; a block that does not parse (for example while it is
 *   still streaming) keeps showing as code.
 */

type MermaidApi = {
  initialize(config: Record<string, unknown>): void;
  render(id: string, text: string): Promise<{ svg: string }>;
};

/** Larger sources stay as code: layout cost grows quickly and such diagrams are unreadable inline. */
const MAX_SOURCE_CHARS = 20_000;
/** Wait for streaming to settle before trying a source that has not been seen yet. */
const RENDER_DELAY_MS = 300;
const MAX_CACHE_ENTRIES = 100;

const script = document.currentScript as HTMLScriptElement | null;
const bundleUrl = script?.src ? script.src.replace(/webview\.js(\?.*)?$/, "mermaid.js") : undefined;
const nonce = script?.nonce || script?.getAttribute("nonce") || undefined;

let loading: Promise<MermaidApi | undefined> | undefined;
let theme: string | undefined;
let sequence = 0;
const rendered = new Map<string, Promise<string | undefined>>();

function load(): Promise<MermaidApi | undefined> {
  loading ??= new Promise((resolve) => {
    const existing = (window as unknown as { __ocMermaid?: MermaidApi }).__ocMermaid;
    if (existing) return resolve(existing);
    if (!bundleUrl) return resolve(undefined);
    const tag = document.createElement("script");
    tag.src = bundleUrl;
    if (nonce) tag.nonce = nonce;
    tag.onload = () => resolve((window as unknown as { __ocMermaid?: MermaidApi }).__ocMermaid);
    tag.onerror = () => resolve(undefined);
    document.head.append(tag);
  });
  return loading;
}

function currentTheme(): string {
  const body = document.body.classList;
  return body.contains("vscode-light") || body.contains("vscode-high-contrast-light") ? "default" : "dark";
}

/**
 * Mermaid sizes its SVG with `width="100%"` and a `max-width` style, meant for inline SVG. As an image
 * that makes every diagram as wide as the chat, so small ones are blown up. Give it the pixel size of
 * its view box instead; CSS then only scales it down.
 */
export function withIntrinsicSize(svg: string): string {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  const box = root
    .getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (root.nodeName !== "svg" || !box || box.length !== 4 || !box.every(Number.isFinite)) return svg;
  root.setAttribute("width", String(Math.ceil(box[2])));
  root.setAttribute("height", String(Math.ceil(box[3])));
  root.style.removeProperty("max-width");
  return new XMLSerializer().serializeToString(root);
}

/** SVG `data:` URL of a diagram, or undefined when Mermaid is unavailable or the source is invalid. */
export function renderMermaid(source: string): Promise<string | undefined> {
  const wanted = currentTheme();
  if (theme !== wanted) {
    // A theme switch makes every cached image stale.
    theme = wanted;
    rendered.clear();
  }
  const cached = rendered.get(source);
  if (cached) return cached;
  const result = (async () => {
    const mermaid = await load();
    if (!mermaid) return undefined;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: wanted,
      // HTML labels are `foreignObject` content; plain SVG text renders the same inside an image.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Ubuntu, sans-serif",
    });
    const id = `oc-mermaid-${++sequence}`;
    try {
      const { svg } = await mermaid.render(id, source);
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withIntrinsicSize(svg))}`;
    } catch {
      return undefined;
    } finally {
      // A failed render can leave its scratch elements behind in the body.
      document.getElementById(`d${id}`)?.remove();
      document.getElementById(id)?.remove();
    }
  })();
  rendered.set(source, result);
  if (rendered.size > MAX_CACHE_ENTRIES) rendered.delete(rendered.keys().next().value as string);
  return result;
}

/** Code blocks the Markdown renderer tagged as Mermaid (see `markdown.ts`). */
export const MERMAID_BLOCK = "mermaid-block";

/**
 * Replaces Mermaid code blocks inside `ref` with their diagram once they render. `content`
 * is the rendered Markdown: a new value may have rebuilt some blocks, so the work starts again for
 * those without a diagram.
 */
export function useMermaidDiagrams(
  ref: RefObject<HTMLElement | null>,
  content: unknown,
  labels: { source: string; diagram: string },
): void {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const blocks = [...root.querySelectorAll<HTMLElement>(`.code-block.${MERMAID_BLOCK}:not(.has-diagram)`)];
    if (blocks.length === 0) return;
    let cancelled = false;
    const run = () => {
      for (const block of blocks) {
        const source = block.querySelector("pre code")?.textContent ?? "";
        if (!source.trim() || source.length > MAX_SOURCE_CHARS) continue;
        void renderMermaid(source).then((url) => {
          if (cancelled || !url || !block.isConnected || block.querySelector(".mermaid-diagram")) return;
          const figure = document.createElement("figure");
          figure.className = "mermaid-diagram";
          const img = document.createElement("img");
          img.src = url;
          img.alt = labels.diagram;
          figure.append(img);
          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "code-source-toggle";
          toggle.textContent = labels.source;
          toggle.setAttribute("aria-pressed", "false");
          toggle.addEventListener("click", () => {
            const showing = block.classList.toggle("show-source");
            toggle.setAttribute("aria-pressed", String(showing));
          });
          block.querySelector(".code-header")?.append(toggle);
          block.querySelector("pre")?.before(figure);
          block.classList.add("has-diagram");
        });
      }
    };
    // Sources rendered before (a reload, a re-render) appear at once; new ones wait for the stream.
    const known = blocks.every((block) => rendered.has(block.querySelector("pre code")?.textContent ?? ""));
    const timer = setTimeout(run, known ? 0 : RENDER_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ref, content, labels.source, labels.diagram]);
}
