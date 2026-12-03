import DOMPurify from "dompurify";
import { Marked } from "marked";
import { useEffect, useState } from "preact/hooks";
import type { AboutInfo, WhatsNewTab, WhatsNewText } from "../../shared/protocol";
import { compareVersions, parseEntry, type ReleaseNotes } from "../../shared/whatsNew";
import { onHostMessage, post } from "./vscode";

interface State {
  tab: WhatsNewTab;
  text: WhatsNewText;
  about: AboutInfo;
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

/**
 * Links open in the browser through the host. VS Code's webview frame also opens any clicked
 * `<a href>` from a bubbling `click` listener on the window that ignores `preventDefault()`, so the
 * event must stop here or the page opens twice.
 */
function onLinkClick(e: MouseEvent): void {
  const link = (e.target as HTMLElement | null)?.closest("a");
  if (!link) return;
  e.preventDefault();
  e.stopPropagation();
  const href = link.getAttribute("href");
  if (href) post({ type: "openLink", href });
}

const TABS: WhatsNewTab[] = ["whatsNew", "about"];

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
  const { text, about, tab } = state;

  const select = (next: WhatsNewTab) => {
    setState({ ...state, tab: next });
    post({ type: "tab", tab: next });
  };
  // Arrow keys move between tabs, as in a native tab list.
  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    select(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  const toggle = (value: boolean) => {
    setState({ ...state, showOnUpdate: value });
    post({ type: "setShowOnUpdate", value });
  };

  return (
    <div class="wn-page">
      <main class="wn" onClick={onLinkClick}>
        <header class="wn-header">
          {about.icon && <img class="wn-logo" src={about.icon} alt="" width={48} height={48} />}
          <div>
            <h1>{text.title}</h1>
            <p class="wn-subtitle">{text.subtitle}</p>
          </div>
        </header>

        <div class="wn-tabs" role="tablist" onKeyDown={onTabKey}>
          {TABS.map((id) => (
            <button
              type="button"
              role="tab"
              id={`tab-${id}`}
              key={id}
              class="wn-tab"
              aria-selected={tab === id}
              aria-controls={`panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => select(id)}
            >
              {id === "whatsNew" ? text.tabWhatsNew : text.tabAbout}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} class="wn-panel">
          {tab === "whatsNew" ? <WhatsNew state={state} /> : <About text={text} about={about} />}
        </div>
      </main>

      {tab === "whatsNew" && (
        <footer class="wn-footer">
          <div class="wn-footer-inner">
            <label class="wn-toggle">
              <input type="checkbox" checked={state.showOnUpdate} onChange={(e) => toggle((e.currentTarget as HTMLInputElement).checked)} />
              <span>{text.showOnUpdate}</span>
            </label>
            <span class="wn-hint">{text.showOnUpdateHint}</span>
          </div>
        </footer>
      )}
    </div>
  );
}

function WhatsNew({ state }: { state: State }) {
  const { text, releases, since } = state;
  return (
    <>
      <p class="wn-intro">{text.whatsNewIntro}</p>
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
    </>
  );
}

function About({ text, about }: { text: WhatsNewText; about: AboutInfo }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      <p class="wn-intro">{about.description}</p>

      <section class="wn-card" aria-labelledby="about-details">
        <div class="wn-card-head">
          <h2 id="about-details">{text.aboutDetails}</h2>
          <button
            type="button"
            class="wn-button"
            onClick={() => {
              post({ type: "copyAbout" });
              setCopied(true);
            }}
          >
            {copied ? `✓ ${text.copied}` : text.copyDetails}
          </button>
        </div>
        <dl class="wn-details">
          {about.details.map((row) => (
            <div class="wn-detail" key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section class="wn-card" aria-labelledby="about-links">
        <div class="wn-card-head">
          <h2 id="about-links">{text.aboutLinks}</h2>
        </div>
        <ul class="wn-links">
          {about.links.map((link) => (
            <li key={link.url}>
              <a href={link.url}>{link.label} ↗</a>
            </li>
          ))}
        </ul>
      </section>

      {about.support.actions.length > 0 && (
        <section class="wn-support" aria-labelledby="about-support">
          <div class="wn-support-text">
            <h2 id="about-support">
              <span class="wn-heart" aria-hidden="true">
                ♥
              </span>{" "}
              {about.support.title}
            </h2>
            <p>{about.support.text}</p>
          </div>
          <div class="wn-support-actions">
            {about.support.actions.map((action) => (
              <a key={action.url} href={action.url} class={`wn-action${action.primary ? " wn-action--primary" : ""}`}>
                {action.label}
              </a>
            ))}
          </div>
        </section>
      )}

      <p class="wn-notice">{about.notice}</p>
    </>
  );
}
