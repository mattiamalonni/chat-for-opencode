import DOMPurify from "dompurify";
import { Marked } from "marked";
import { useEffect, useState } from "preact/hooks";
import type { WhatsNewText } from "../../shared/protocol";
import { compareVersions, parseEntry, type ReleaseNotes } from "../../shared/whatsNew";
import { onHostMessage, post } from "./vscode";

interface State {
  text: WhatsNewText;
  releases: ReleaseNotes[];
  since?: string;
  changelogUrl?: string;
  showOnUpdate: boolean;
}

const marked = new Marked({ gfm: true, breaks: false });

/** Release notes are our own CHANGELOG, but they are still rendered as untrusted HTML. */
function inlineHtml(markdown: string): string {
  const html = marked.parseInline(markdown, { async: false });
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["a", "b", "strong", "em", "i", "code", "del", "br"],
    ALLOWED_ATTR: ["href", "title"],
  });
}

/** `2026-12-02` in the display language, read as a calendar day (no time-zone shift). */
function formatDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  try {
    return new Intl.DateTimeFormat(document.documentElement.lang || undefined, { dateStyle: "long", timeZone: "UTC" }).format(day);
  } catch {
    return date;
  }
}

/** Links inside the notes open in the browser through the host, never inside the webview. */
function onLinkClick(e: MouseEvent): void {
  const link = (e.target as HTMLElement | null)?.closest("a");
  if (!link) return;
  e.preventDefault();
  const href = link.getAttribute("href");
  if (href) post({ type: "openLink", href });
}

export function App() {
  const [state, setState] = useState<State | undefined>();

  useEffect(() => {
    const off = onHostMessage((msg) => {
      if (msg.type === "init") setState({ ...msg });
      else setState((s) => (s ? { ...s, showOnUpdate: msg.value } : s));
    });
    post({ type: "ready" });
    return off;
  }, []);

  if (!state) return <main class="wn" aria-busy="true" />;
  const { text, releases, since } = state;

  const toggle = (value: boolean) => {
    setState({ ...state, showOnUpdate: value });
    post({ type: "setShowOnUpdate", value });
  };

  return (
    <div class="wn-page">
      <main class="wn" onClick={onLinkClick}>
        <header class="wn-header">
          <h1>{text.title}</h1>
          <p class="wn-subtitle">{text.subtitle}</p>
        </header>

        {releases.length === 0 && <p class="wn-empty">{text.empty}</p>}

        {releases.map((release, index) => {
          const isNew = since !== undefined && compareVersions(release.version, since) > 0;
          return (
            <section
              class={`wn-release${index === 0 ? " wn-release--latest" : ""}`}
              key={release.version}
              aria-labelledby={`v-${release.version}`}
            >
              <div class="wn-release-head">
                <h2 id={`v-${release.version}`}>{release.version}</h2>
                {index === 0 && <span class="wn-badge wn-badge--accent">{text.latest}</span>}
                {isNew && <span class="wn-badge">{text.newSinceUpdate}</span>}
                <time class="wn-date" dateTime={release.date}>
                  {formatDate(release.date)}
                </time>
              </div>
              <ul class="wn-entries">
                {release.entries.map((raw, i) => {
                  const entry = parseEntry(raw);
                  return (
                    <li class="wn-entry" key={i}>
                      {entry.title && <h3 class="wn-entry-title" dangerouslySetInnerHTML={{ __html: inlineHtml(entry.title) }} />}
                      <p class="wn-entry-body" dangerouslySetInnerHTML={{ __html: inlineHtml(entry.body) }} />
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}

        {state.changelogUrl && (
          <p class="wn-more">
            <a href={state.changelogUrl}>{text.fullChangelog} ↗</a>
          </p>
        )}
      </main>

      <footer class="wn-footer">
        <div class="wn-footer-inner">
          <label class="wn-toggle">
            <input type="checkbox" checked={state.showOnUpdate} onChange={(e) => toggle((e.currentTarget as HTMLInputElement).checked)} />
            <span>{text.showOnUpdate}</span>
          </label>
          <span class="wn-hint">{text.showOnUpdateHint}</span>
        </div>
      </footer>
    </div>
  );
}
