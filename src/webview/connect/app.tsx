import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CredentialSummary, FormField, FormValue, IntegrationInfo, IntegrationMethod } from "../../shared/api";
import type { ConnectAttemptView, ConnectHostMessage } from "../../shared/protocol";
import { CUSTOM_ANSWER, fieldApplies, formAnswer } from "../../shared/formWhen";
import { STRINGS, type StringKey, type Strings } from "../../shared/strings";
import { StringsContext, useT } from "../i18n";
import { IconCheck, IconChevron, IconClose, IconCopy, IconEdit, IconOpen, IconRefresh, IconTrash, IconWarning } from "../icons";
import { onHostMessage, post } from "./vscode";

type View =
  | { kind: "list" }
  | { kind: "methods"; integration: IntegrationInfo }
  | { kind: "form"; integration: IntegrationInfo; method: IntegrationMethod }
  | { kind: "attempt" };

interface Notice {
  kind: "success" | "error";
  message: string;
}

interface AttemptStatus {
  status: "pending" | "complete" | "failed" | "needs_auth" | "expired";
  message?: string;
}

type T = (key: StringKey, ...args: (string | number)[]) => string;

function methodLabel(type: IntegrationMethod["type"], t: T, fallback?: string): string {
  if (fallback) return fallback;
  switch (type) {
    case "key":
      return t("connectMethodKey");
    case "oauth":
      return t("connectMethodOAuth");
    case "command":
      return t("connectMethodCommand");
    case "external":
      return t("connectMethodExternal");
    case "env":
      return t("connectMethodEnv");
  }
}

/** One line under a method's name in the picker: what the user will be asked to do. */
function methodHint(type: IntegrationMethod["type"], t: T): string {
  switch (type) {
    case "key":
      return t("connectMethodKeyHint");
    case "oauth":
      return t("connectMethodOAuthHint");
    case "command":
      return t("connectMethodCommandHint");
    case "external":
      return t("connectMethodExternalHint");
    case "env":
      return t("connectMethodEnv");
  }
}

/** Saved credentials are typed `key` / `oauth` / `external`; show them the way sign-in methods are named. */
function credentialType(type: CredentialSummary["type"], t: T): string {
  return methodLabel(type, t);
}

function accountCount(count: number, t: T): string {
  return count === 1 ? t("connectAccountCountOne") : t("connectAccountCountMany", count);
}

function initialValues(fields: FormField[]): Record<string, FormValue> {
  const out: Record<string, FormValue> = {};
  for (const field of fields) {
    if (field.default !== undefined && ["string", "number", "integer", "boolean", "multiselect"].includes(field.type)) {
      out[field.key] = field.default as FormValue;
    } else if (field.type === "boolean") out[field.key] = false;
    else if (field.type === "multiselect") out[field.key] = [];
    else if (field.options?.length && field.required) out[field.key] = field.options[0].value;
    else out[field.key] = "";
  }
  return out;
}

export function App() {
  const [strings, setStrings] = useState<Strings>({ ...STRINGS });
  return (
    <StringsContext.Provider value={strings}>
      <Connect setStrings={setStrings} />
    </StringsContext.Provider>
  );
}

function Connect({ setStrings }: { setStrings: (value: Strings) => void }) {
  const t = useT();
  const [items, setItems] = useState<IntegrationInfo[]>([]);
  const [credentials, setCredentials] = useState<CredentialSummary[]>([]);
  const [view, setView] = useState<View>({ kind: "list" });
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState<ConnectAttemptView | null>(null);
  const [status, setStatus] = useState<AttemptStatus | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [search, setSearch] = useState("");
  const [values, setValues] = useState<Record<string, FormValue>>({});
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [code, setCode] = useState("");
  const [renaming, setRenaming] = useState<string | undefined>();
  const [renameValue, setRenameValue] = useState("");
  // `autoFocus` only works on page load; move focus into the rename box when it opens.
  useEffect(() => {
    if (renaming) document.getElementById(`connect-rename-${renaming}`)?.focus();
  }, [renaming]);

  // Each step replaces the one before, and the focus with it: land on the first thing to do, and on
  // the provider that was opened when coming back to the list. Before paint: moved later, the focus
  // could leave a field already being filled, and what was typed ended up in the first one.
  const lastProvider = useRef<string | undefined>(undefined);
  const lastView = useRef(view.kind);
  useLayoutEffect(() => {
    if (view.kind === "form" || view.kind === "methods") lastProvider.current = view.integration.id;
    if (lastView.current === view.kind) return;
    lastView.current = view.kind;
    const target =
      view.kind === "list"
        ? [...document.querySelectorAll<HTMLElement>(".connect-provider")].find((el) => el.dataset.provider === lastProvider.current)
        : document.querySelector<HTMLElement>(
            { form: ".connect-form :is(input, select)", methods: ".connect-method", attempt: ".connect-steps .primary" }[view.kind],
          );
    target?.focus();
  }, [view]);

  useEffect(() => {
    const off = onHostMessage((msg: ConnectHostMessage) => {
      switch (msg.type) {
        case "init":
          setStrings(msg.strings);
          break;
        case "integrations":
          setItems(msg.items);
          setCredentials(msg.credentials);
          setLoaded(true);
          break;
        case "attempt":
          setAttempt(msg.attempt);
          setStatus(null);
          setView({ kind: "attempt" });
          break;
        case "attemptStatus":
          setStatus({ status: msg.status, message: msg.message });
          // Fallback for a host that reports the terminal state without closing the attempt.
          if (msg.status === "complete" || msg.status === "failed" || msg.status === "expired") {
            setAttempt(null);
            setCode("");
            setView({ kind: "list" });
          }
          break;
        case "attemptClosed":
          setAttempt(null);
          setStatus(null);
          setCode("");
          setView({ kind: "list" });
          break;
        case "notice":
          setNotice({ kind: msg.kind, message: msg.message });
          // The account was saved: a form emptied of its key has nothing left to say.
          if (msg.kind === "success") setView((prev) => (prev.kind === "form" ? { kind: "list" } : prev));
          break;
        case "busy":
          setBusy(msg.busy);
          break;
      }
    });
    post({ type: "ready" });
    return off;
  }, [setStrings]);

  const openForm = (integration: IntegrationInfo, method: IntegrationMethod) => {
    setValues(initialValues(method.form ?? []));
    setCustomValues({});
    setKey("");
    setLabel("");
    setCode("");
    setNotice(null);
    setView({ kind: "form", integration, method });
  };

  /** Env methods cannot be started from a webview: the variable belongs to the server process. */
  const signInMethods = (integration: IntegrationInfo): IntegrationMethod[] =>
    integration.methods.filter((method) => method.type !== "env");

  const signIn = (integration: IntegrationInfo) => {
    const methods = signInMethods(integration);
    if (methods.length === 0) return;
    // One method (e.g. GitHub Copilot's OAuth): skip the picker and open its form directly.
    if (methods.length === 1) openForm(integration, methods[0]);
    else setView({ kind: "methods", integration });
  };

  const back = () => {
    setView(attempt ? { kind: "attempt" } : { kind: "list" });
  };

  const answer = (): Record<string, FormValue> => {
    return view.kind === "form" ? formAnswer(view.method.form ?? [], values, customValues) : {};
  };

  const submit = () => {
    if (view.kind !== "form" || busy) return;
    const labelValue = label.trim() || undefined;
    const fields = answer();
    switch (view.method.type) {
      case "key":
        post({ type: "connectKey", integrationID: view.integration.id, key, answer: fields, label: labelValue });
        // Drop the secret from the DOM as soon as it has been handed to the host.
        setKey("");
        break;
      case "oauth":
        if (!view.method.id) return;
        post({ type: "startOAuth", integrationID: view.integration.id, methodID: view.method.id, answer: fields, label: labelValue });
        break;
      case "external":
        if (!view.method.id) return;
        post({ type: "connectExternal", integrationID: view.integration.id, methodID: view.method.id, answer: fields, label: labelValue });
        break;
      case "command":
        if (!view.method.id) return;
        post({ type: "startCommand", integrationID: view.integration.id, methodID: view.method.id, label: labelValue });
        break;
      case "env":
        return;
    }
  };

  const setField = (field: FormField, value: FormValue) => setValues((prev) => ({ ...prev, [field.key]: value }));

  const fieldInput = (field: FormField) => {
    if (field.hidden || !fieldApplies(field, answer())) return null;
    const value = values[field.key];
    const id = `field-${field.key}`;
    const help = field.description ? `${id}-help` : undefined;
    const common = { id, disabled: busy, "aria-describedby": help };
    let input;
    const options = field.options ?? [];
    if (field.type === "external") input = null;
    else if (field.type === "boolean") {
      input = <input type="checkbox" checked={value === true} onChange={(e) => setField(field, e.currentTarget.checked)} {...common} />;
    } else if (field.type !== "multiselect" && options.length > 0) {
      // Providers send option lists even for `type: "string"` (e.g. GitHub deployment type).
      // Rendering those as a free-text box made the field unusable.
      const selected = typeof value === "string" || typeof value === "number" ? String(value) : "";
      input = (
        <>
          <select {...common} value={selected} onChange={(e) => setField(field, e.currentTarget.value)}>
            {!field.required ? <option value="">—</option> : null}
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.description ? `${option.label} — ${option.description}` : option.label}
              </option>
            ))}
            {field.custom ? <option value={CUSTOM_ANSWER}>{t("customAnswer")}</option> : null}
          </select>
          {selected === CUSTOM_ANSWER ? (
            <input
              type="text"
              placeholder={field.placeholder}
              value={customValues[field.key] ?? ""}
              onInput={(e) => setCustomValues((prev) => ({ ...prev, [field.key]: e.currentTarget.value }))}
              {...common}
              id={`${id}-custom`}
            />
          ) : null}
        </>
      );
    } else if (field.type === "multiselect") {
      const selected = Array.isArray(value) ? value : [];
      input = (
        <select
          multiple
          {...common}
          onChange={(e) =>
            setField(
              field,
              Array.from(e.currentTarget.selectedOptions).map((option) => option.value),
            )
          }
        >
          {(field.options ?? []).map((option) => (
            <option value={option.value} selected={selected.includes(option.value)}>
              {option.label}
            </option>
          ))}
        </select>
      );
    } else if (field.type === "number" || field.type === "integer") {
      const step = field.type === "integer" ? 1 : "any";
      input = (
        <input
          type="number"
          step={step}
          min={field.minimum}
          max={field.maximum}
          placeholder={field.placeholder}
          // Not controlled: writing back the number read from "1." would erase the point.
          defaultValue={typeof value === "number" ? String(value) : ""}
          onInput={(e) => setField(field, e.currentTarget.value === "" ? "" : Number(e.currentTarget.value))}
          {...common}
        />
      );
    } else {
      input = (
        <input
          type="text"
          placeholder={field.placeholder}
          value={typeof value === "string" ? value : ""}
          onInput={(e) => setField(field, e.currentTarget.value)}
          {...common}
        />
      );
    }
    return (
      <div class={`connect-field${field.type === "boolean" ? " connect-field-check" : ""}`} key={field.key}>
        <label for={id}>
          {field.title ?? field.key}
          {field.required ? (
            <span class="connect-required" aria-hidden="true">
              {" "}
              *
            </span>
          ) : null}
        </label>
        {input}
        {field.type === "external" && field.url ? (
          <button type="button" class="link" onClick={() => post({ type: "openLink", href: field.url! })}>
            {t("connectOpenBrowser")}
          </button>
        ) : null}
        {field.description ? <small id={help}>{field.description}</small> : null}
      </div>
    );
  };

  const query = search.trim().toLowerCase();
  const providerName = (id: string) => items.find((item) => item.id === id)?.name ?? id;
  const visibleItems = query
    ? items.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.id.toLowerCase().includes(query) ||
          credentials.some((credential) => credential.integrationID === item.id && credential.label.toLowerCase().includes(query)),
      )
    : items;

  // Accounts live at the top of the panel: with hundreds of providers, finding one by scrolling
  // the provider list is impractical. Active accounts come first.
  const visibleAccounts = [...credentials]
    .sort((a, b) => Number(b.active) - Number(a.active) || a.label.localeCompare(b.label))
    .filter((credential) => {
      if (!query) return true;
      return credential.label.toLowerCase().includes(query) || providerName(credential.integrationID).toLowerCase().includes(query);
    });

  const accountRow = (credential: CredentialSummary) => {
    const name = credential.label || providerName(credential.integrationID);
    return (
      <li class={`connect-account${credential.active ? " is-active" : ""}`} key={credential.id}>
        <span class="connect-avatar" aria-hidden="true">
          {(providerName(credential.integrationID) || "?").slice(0, 1).toUpperCase()}
        </span>
        <div class="connect-account-main">
          <strong title={name}>{name}</strong>
          <span class="connect-muted">
            {providerName(credential.integrationID)} · {credentialType(credential.type, t)}
          </span>
        </div>
        <div class="connect-account-actions">
          {credential.active ? (
            <span class="connect-badge connect-badge-active">
              <IconCheck aria-hidden="true" /> {t("connectActive")}
            </span>
          ) : (
            <button
              type="button"
              class="secondary"
              disabled={busy}
              aria-label={`${t("connectActivate")}: ${name}`}
              onClick={() => post({ type: "activateCredential", id: credential.id })}
            >
              {t("connectUse")}
            </button>
          )}
          <button
            type="button"
            class="icon-button"
            disabled={busy}
            title={t("connectRename")}
            aria-label={`${t("connectRename")}: ${name}`}
            aria-expanded={renaming === credential.id}
            onClick={() => {
              setRenaming(renaming === credential.id ? undefined : credential.id);
              setRenameValue(credential.label);
            }}
          >
            <IconEdit />
          </button>
          <button
            type="button"
            class="icon-button danger"
            disabled={busy}
            title={t("connectDelete")}
            aria-label={`${t("connectDelete")}: ${name}`}
            onClick={() => post({ type: "deleteCredential", id: credential.id })}
          >
            <IconTrash />
          </button>
        </div>
        {renaming === credential.id ? (
          <form
            class="connect-rename"
            onSubmit={(e) => {
              e.preventDefault();
              if (!renameValue.trim()) return;
              post({ type: "renameCredential", id: credential.id, label: renameValue.trim() });
              setRenaming(undefined);
            }}
          >
            <input
              id={`connect-rename-${credential.id}`}
              type="text"
              value={renameValue}
              onInput={(e) => setRenameValue(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setRenaming(undefined);
              }}
              aria-label={t("connectNewLabel")}
            />
            <button type="submit" class="primary" disabled={busy || !renameValue.trim()}>
              {t("save")}
            </button>
            <button type="button" class="secondary" onClick={() => setRenaming(undefined)}>
              {t("connectCancel")}
            </button>
          </form>
        ) : null}
      </li>
    );
  };

  const providerCard = (integration: IntegrationInfo) => {
    const accounts = credentials.filter((credential) => credential.integrationID === integration.id).length;
    const methods = signInMethods(integration);
    const envNames = integration.methods.flatMap((method) => (method.type === "env" ? (method.names ?? []) : []));
    const envOnly = methods.length === 0;
    return (
      <li key={integration.id}>
        <button
          type="button"
          class={`connect-provider${envOnly ? " is-env-only" : ""}`}
          disabled={busy || envOnly}
          data-provider={integration.id}
          aria-label={`${integration.name} — ${envOnly ? t("connectNoMethods") : t("connectAddAccount")}`}
          onClick={() => signIn(integration)}
        >
          <span class="connect-provider-head">
            <span class="connect-avatar" aria-hidden="true">
              {integration.name.slice(0, 1).toUpperCase()}
            </span>
            <strong>{integration.name}</strong>
            {accounts > 0 ? <span class="connect-count">{accountCount(accounts, t)}</span> : null}
          </span>
          {envOnly ? (
            <span class="connect-provider-hint">
              {envNames.length > 0 ? t("connectEnvOnly", envNames.join(", ")) : t("connectNoMethods")}
            </span>
          ) : (
            <span class="connect-provider-meta">
              {methods.map((method, index) => (
                <span class="connect-chip" key={`${method.type}-${index}`}>
                  {methodLabel(method.type, t, method.label)}
                </span>
              ))}
            </span>
          )}
        </button>
      </li>
    );
  };

  const backLink = (
    <button type="button" class="link connect-back" onClick={back}>
      <IconChevron class="flip" aria-hidden="true" /> {t("connectBack")}
    </button>
  );

  const pasteCode = attempt ? attempt.kind === "oauth" && (attempt.paste === true || attempt.mode === "code") : false;

  return (
    <main class="connect-app">
      <header class="connect-header">
        <div class="connect-heading">
          <h1>{t("connectTitle")}</h1>
          <p class="connect-muted">{t("connectSubtitle")}</p>
        </div>
        <button
          type="button"
          class="secondary connect-refresh"
          disabled={busy}
          title={t("connectRefresh")}
          aria-label={t("connectRefresh")}
          onClick={() => post({ type: "refresh" })}
        >
          <IconRefresh class={busy && loaded ? "spin" : undefined} />
          <span class="connect-refresh-label">{t("connectRefresh")}</span>
        </button>
      </header>

      {notice ? (
        <div class={`connect-notice ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
          {notice.kind === "error" ? <IconWarning aria-hidden="true" /> : <IconCheck aria-hidden="true" />}
          <span>{notice.message}</span>
          <button type="button" class="icon-button" aria-label={t("dismiss")} title={t("dismiss")} onClick={() => setNotice(null)}>
            <IconClose />
          </button>
        </div>
      ) : null}

      {view.kind === "list" ? (
        <>
          <section class="connect-section connect-connected" aria-labelledby="connect-accounts-title">
            <div class="connect-section-head">
              <h2 id="connect-accounts-title">{t("connectConnectedAccounts")}</h2>
              {credentials.length > 0 ? <span class="connect-count">{credentials.length}</span> : null}
            </div>
            {visibleAccounts.length > 0 ? (
              <ul class="connect-accounts">{visibleAccounts.map(accountRow)}</ul>
            ) : (
              <p class="connect-empty">{credentials.length > 0 ? t("connectNoAccountMatch") : t("connectNoAccountsYet")}</p>
            )}
          </section>

          <section class="connect-section" aria-labelledby="connect-providers-title">
            <div class="connect-section-head">
              <h2 id="connect-providers-title">{t("connectProviders")}</h2>
              {loaded && items.length > 0 ? <span class="connect-count">{items.length}</span> : null}
            </div>
            {loaded && items.length > 0 ? (
              <div class="connect-search-wrap">
                <svg class="connect-search-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="6.8" cy="6.8" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5" />
                  <path d="m10.2 10.2 3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                </svg>
                <input
                  type="search"
                  class="connect-search"
                  placeholder={t("connectSearch")}
                  value={search}
                  aria-label={t("connectSearch")}
                  onInput={(e) => setSearch(e.currentTarget.value)}
                />
              </div>
            ) : null}
            {!loaded ? (
              <p class="connect-empty connect-loading">
                <span class="connect-spinner" aria-hidden="true" /> {t("connectLoading")}
              </p>
            ) : null}
            {loaded && items.length === 0 ? <p class="connect-empty">{t("connectEmpty")}</p> : null}
            {loaded && items.length > 0 && visibleItems.length === 0 ? (
              <p class="connect-empty">{t("connectNoMatch", search.trim())}</p>
            ) : null}
            <ul class="connect-providers">{visibleItems.map(providerCard)}</ul>
          </section>
        </>
      ) : null}

      {view.kind === "methods" ? (
        <section class="connect-section connect-panel" aria-labelledby="connect-methods-title">
          {backLink}
          <h2 id="connect-methods-title" class="connect-panel-title">
            {view.integration.name}
          </h2>
          <p class="connect-muted">{t("connectChooseMethod")}</p>
          <ul class="connect-methods">
            {signInMethods(view.integration).map((method, index) => (
              <li key={`${method.type}-${index}`}>
                <button type="button" class="connect-method" disabled={busy} onClick={() => openForm(view.integration, method)}>
                  <span class="connect-method-text">
                    <strong>{methodLabel(method.type, t, method.label)}</strong>
                    <span class="connect-muted">{methodHint(method.type, t)}</span>
                  </span>
                  <IconChevron aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {view.kind === "form" ? (
        <section class="connect-section connect-panel" aria-labelledby="connect-form-title">
          {backLink}
          <h2 id="connect-form-title" class="connect-panel-title">
            {view.integration.name}
            <span class="connect-muted"> · {methodLabel(view.method.type, t, view.method.label)}</span>
          </h2>
          <form
            class="connect-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {view.method.type === "key" ? (
              <div class="connect-field">
                <label for="connect-key">
                  {t("connectApiKey")}
                  <span class="connect-required" aria-hidden="true">
                    {" "}
                    *
                  </span>
                </label>
                <input
                  id="connect-key"
                  type="password"
                  autocomplete="off"
                  spellcheck={false}
                  placeholder={t("connectApiKeyPlaceholder")}
                  value={key}
                  disabled={busy}
                  aria-describedby="connect-key-help"
                  onInput={(e) => setKey(e.currentTarget.value)}
                />
                <small id="connect-key-help">{t("connectKeyHelp")}</small>
              </div>
            ) : null}
            {(view.method.form ?? []).map(fieldInput)}
            <div class="connect-field">
              <label for="connect-label">{t("connectAccountLabel")}</label>
              <input
                id="connect-label"
                type="text"
                placeholder={t("connectAccountLabelPlaceholder")}
                value={label}
                disabled={busy}
                onInput={(e) => setLabel(e.currentTarget.value)}
              />
            </div>
            <div class="connect-actions">
              <button type="submit" class="primary" disabled={busy || (view.method.type === "key" && !key.trim())}>
                {t("connectSubmit")}
              </button>
              <button type="button" class="secondary" disabled={busy} onClick={back}>
                {t("connectCancel")}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {view.kind === "attempt" && attempt ? (
        <section class="connect-section connect-panel" aria-labelledby="connect-attempt-title">
          <h2 id="connect-attempt-title" class="connect-panel-title">
            {attempt.integrationName}
            <span class="connect-muted"> · {attempt.methodLabel}</span>
          </h2>
          {attempt.instructions ? <p class="connect-callout">{attempt.instructions}</p> : null}
          <ol class="connect-steps">
            {attempt.url ? (
              <li>
                <span class="connect-step-title">{t("connectStepOpen")}</span>
                <div class="connect-actions">
                  <button type="button" class="primary" onClick={() => post({ type: "openLink", href: attempt.url! })}>
                    <IconOpen aria-hidden="true" /> {t("connectOpenBrowser")}
                  </button>
                  <button
                    type="button"
                    class="secondary"
                    onClick={() => post({ type: "copy", text: `${attempt.instructions ?? ""}\n${attempt.url}`.trim() })}
                  >
                    <IconCopy aria-hidden="true" /> {t("connectCopyDetails")}
                  </button>
                </div>
              </li>
            ) : null}
            {attempt.command && attempt.command.length > 0 ? (
              <li>
                <span class="connect-step-title">{t("connectStepCommand")}</span>
                <code class="connect-command">{attempt.command.join(" ")}</code>
                <div class="connect-actions">
                  <button type="button" class="primary" disabled={busy} onClick={() => post({ type: "runCommand" })}>
                    {t("connectRunCommand")}
                  </button>
                </div>
              </li>
            ) : null}
            {pasteCode ? (
              <li>
                <label class="connect-step-title" for="connect-code">
                  {t("connectStepPaste")}
                </label>
                <input
                  id="connect-code"
                  type="text"
                  autocomplete="off"
                  spellcheck={false}
                  placeholder={t("connectCodePlaceholder")}
                  value={code}
                  disabled={busy}
                  aria-describedby="connect-code-help"
                  onInput={(e) => setCode(e.currentTarget.value)}
                />
                <small id="connect-code-help">{t("connectCodeHelp")}</small>
              </li>
            ) : null}
            <li>
              <span class="connect-step-title">{t("connectStepConfirm")}</span>
              <div class="connect-actions">
                <button
                  type="button"
                  class={attempt.url && !pasteCode ? "secondary" : "primary"}
                  disabled={busy}
                  onClick={() => {
                    if (pasteCode && code.trim()) {
                      post({ type: "completeOAuth", code: code.trim() });
                      setCode("");
                    } else {
                      post({ type: "checkAttempt" });
                    }
                  }}
                >
                  {t("connectComplete")}
                </button>
                <button type="button" class="secondary" disabled={busy} onClick={() => post({ type: "cancelAttempt" })}>
                  {t("connectCancel")}
                </button>
              </div>
            </li>
          </ol>
          {status ? (
            <p class={`connect-status${status.status === "pending" ? " is-pending" : " is-error"}`} role="status">
              {status.status === "pending" ? <span class="connect-spinner" aria-hidden="true" /> : <IconWarning aria-hidden="true" />}
              {status.status === "pending" ? t("connectWaiting") : (status.message ?? status.status)}
            </p>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}
