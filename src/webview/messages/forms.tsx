import { useEffect, useState } from "preact/hooks";
import type { FormField, FormRequest, FormValue, PermissionRequest } from "../../shared/api";
import { fileRefToOpenPath, fileRefToPath, isFileRef } from "../../shared/fileRef";
import { CUSTOM_ANSWER } from "../../shared/formWhen";

import { isolateKeys } from "../env";

import { useT } from "../i18n";
import { IconInfo, IconWarning } from "../icons";

import { clearReplyFailure, useReplyFailed } from "../replyFeedback";
import { post } from "../vscode";

export function PermissionCard({ request }: { request: PermissionRequest }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const failed = useReplyFailed("permission", request.id);
  // A resync re-posts the same pending request as a fresh object: re-enable its buttons.
  useEffect(() => setBusy(false), [request]);
  const files = request.metadata?.files ?? [];
  // A file shown below with its +/- diff does not need a second line as a bare resource link.
  const resources = request.resources.filter(
    (r) => !(isFileRef(r) && files.some((f) => f.file === fileRefToPath(r) || f.file.endsWith(`/${fileRefToPath(r)}`))),
  );
  // For an MCP tool the resource is only `*`: what it is asked to do is in its input.
  const input = request.metadata?.input;
  const details =
    input && typeof input === "object" && files.length === 0 && resources.every((r) => r === "*")
      ? Object.entries(input).map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
      : [];
  const reply = (decision: "once" | "always" | "reject") => {
    clearReplyFailure({ kind: "permission", id: request.id });
    setBusy(true);
    post({ type: "permissionReply", sessionId: request.sessionID, requestId: request.id, decision });
  };
  const disabled = busy && !failed;
  const labelId = `perm-${request.id}`;
  const hasAlways = (request.save?.length ?? 0) > 0;
  return (
    <div class="card permission" role="group" aria-labelledby={labelId} tabIndex={0}>
      <div class="card-title" id={labelId}>
        <IconWarning /> {t("permissionTitle")}: <code>{request.action}</code>
      </div>
      {request.message && <p class="card-text">{request.message}</p>}
      {details.length > 0 && <pre class="tool-pre permission-input">{details.join("\n").slice(0, 4000)}</pre>}
      {resources.length > 0 && details.length === 0 && (
        <ul class="resources" aria-label={t("permissionResources")}>
          {resources.map((r) => (
            <li key={r}>
              {isFileRef(r) ? (
                <button
                  type="button"
                  class="link-button resource-link"
                  title={`${t("openFile")}: ${r}`}
                  aria-label={`${t("openFile")}: ${r}`}
                  onClick={() => post({ type: "openFile", path: fileRefToOpenPath(r) })}
                >
                  {r}
                </button>
              ) : (
                <code>{r}</code>
              )}
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && <FileList files={files} applied={false} preview />}
      <div class="card-actions">
        <button type="button" class="primary" data-shortcut="1" disabled={disabled} onClick={() => reply("once")}>
          {t("permissionAllowOnce")}
          <Shortcut>1</Shortcut>
        </button>
        {hasAlways && (
          <button type="button" class="secondary" data-shortcut="2" disabled={disabled} onClick={() => reply("always")}>
            {t("permissionAllowAlways")}
            <Shortcut>2</Shortcut>
          </button>
        )}
        <button type="button" class="secondary danger" data-shortcut="3" disabled={disabled} onClick={() => reply("reject")}>
          {t("permissionReject")}
          <Shortcut>3</Shortcut>
        </button>
      </div>
    </div>
  );
}

/** The key that presses a button; dimmed while the focus is elsewhere and the key would be typed. */
function Shortcut({ children }: { children: string }) {
  return (
    <kbd class="shortcut-key" aria-hidden="true">
      {children}
    </kbd>
  );
}

export function initialValue(f: FormField): FormValue | undefined {
  const d = f.default;
  if (d !== undefined) {
    // A malformed default (null, object, array for a string field) must not leak into the input as
    // "[object Object]" or be submitted verbatim.
    switch (f.type) {
      case "boolean":
        return typeof d === "boolean" ? d : false;
      case "multiselect":
        return Array.isArray(d) ? d.filter((x): x is string => typeof x === "string") : [];
      case "number":
      case "integer":
        return typeof d === "number" && Number.isFinite(d) ? d : undefined;
      case "external":
        return undefined;
      default:
        return typeof d === "string" || (typeof d === "number" && Number.isFinite(d)) ? (d as FormValue) : undefined;
    }
  }
  if (f.type === "boolean") return false;
  if (f.type === "multiselect") return [];
  return undefined;
}

function numericValue(raw: string): FormValue | undefined {
  if (raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * One field of a question form, shown on its own in the attention overlay.
 *
 * A `question` tool can bundle several questions in one server-side form, so the answers are owned
 * by the overlay (one reply is posted for the whole form at the end) and this card only renders the
 * current field. The last card submits; earlier ones just move to the next question.
 */
export function QuestionCard({
  form,
  field,
  value,
  custom,
  missing,
  busy,
  last,
  onChange,
  onCustom,
  onNext,
  onSubmit,
  onCancel,
}: {
  form: FormRequest;
  field?: FormField;
  value: FormValue | undefined;
  custom: string;
  /** This field must be answered and is not yet. */
  missing: boolean;
  busy: boolean;
  last: boolean;
  onChange: (v: FormValue | undefined) => void;
  onCustom: (v: string) => void;
  onNext: () => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const failed = useReplyFailed("form", form.id);
  const disabled = busy && !failed;
  const labelId = `form-${form.id}`;
  return (
    <form
      class="card question"
      aria-labelledby={labelId}
      onSubmit={(e) => {
        e.preventDefault();
        // Enter in a text field sends a form even without a submit button: move on like "Next" does.
        if (missing) return;
        if (!last) onNext();
        else if (!disabled) onSubmit();
      }}
    >
      <div class="card-title" id={labelId}>
        <IconInfo /> {form.title || t("questionTitle")}
      </div>
      {field && <FieldInput field={field} value={value} onChange={onChange} custom={custom} onCustom={onCustom} resetKey={form.id} />}
      <div class="card-actions">
        {last ? (
          <button type="submit" class="primary" disabled={disabled || missing}>
            {t("submit")}
          </button>
        ) : (
          <button type="button" class="primary" disabled={missing} onClick={onNext}>
            {t("nextQuestion")}
          </button>
        )}
        <button type="button" class="secondary" disabled={disabled} onClick={onCancel}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

function FieldInput(props: {
  field: FormField;
  value: FormValue | undefined;
  onChange: (v: FormValue | undefined) => void;
  custom: string;
  onCustom: (v: string) => void;
  resetKey: string;
}) {
  const { field: f, value, onChange } = props;
  const t = useT();
  const id = `field-${f.key}`;
  const label = (
    <>
      <span class="field-title">{f.title ?? f.key}</span>
      {f.description && <span class="field-desc">{f.description}</span>}
    </>
  );
  if (f.type === "external") {
    return (
      <div class="field">
        {label}
        {f.url && (
          <button type="button" class="link-button" onClick={() => post({ type: "openLink", href: f.url! })}>
            {f.url}
          </button>
        )}
      </div>
    );
  }
  if (f.type === "boolean") {
    return (
      <label class="field inline" for={id}>
        <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
        {label}
      </label>
    );
  }
  if (f.type === "multiselect") {
    const selected = Array.isArray(value) ? value : [];
    const pickCustom = (on: boolean) => {
      if (on !== selected.includes(CUSTOM_ANSWER))
        onChange(on ? [...selected, CUSTOM_ANSWER] : selected.filter((x) => x !== CUSTOM_ANSWER));
    };
    return (
      <fieldset class="field">
        <legend>{label}</legend>
        {(f.options ?? []).map((o) => (
          <label class="option" key={o.value}>
            <input
              type="checkbox"
              checked={selected.includes(o.value)}
              onChange={(e) =>
                onChange((e.target as HTMLInputElement).checked ? [...selected, o.value] : selected.filter((x) => x !== o.value))
              }
            />
            <span class="option-text">
              <span class="option-label">{o.label}</span>
              {o.description && <span class="field-desc">{o.description}</span>}
            </span>
          </label>
        ))}
        {f.custom && (
          <label class="option">
            <input
              type="checkbox"
              checked={selected.includes(CUSTOM_ANSWER)}
              aria-label={t("customAnswer")}
              onChange={(e) => pickCustom((e.target as HTMLInputElement).checked)}
            />
            <input
              type="text"
              class="text-input"
              placeholder={t("customAnswer")}
              value={props.custom}
              onInput={(e) => {
                const text = (e.target as HTMLInputElement).value;
                props.onCustom(text);
                pickCustom(text.trim() !== "");
              }}
              onKeyDown={isolateKeys}
              onKeyUp={isolateKeys}
            />
          </label>
        )}
      </fieldset>
    );
  }
  if (f.type === "string" && f.options && f.options.length > 0) {
    return (
      <fieldset class="field">
        <legend>{label}</legend>
        {f.options.map((o) => (
          <label class="option" key={o.value}>
            <input type="radio" name={id} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span class="option-text">
              <span class="option-label">{o.label}</span>
              {o.description && <span class="field-desc">{o.description}</span>}
            </span>
          </label>
        ))}
        {f.custom && (
          <label class="option">
            <input type="radio" name={id} checked={value === CUSTOM_ANSWER} onChange={() => onChange(CUSTOM_ANSWER)} />
            <input
              type="text"
              class="text-input"
              placeholder={t("customAnswer")}
              value={props.custom}
              onFocus={() => onChange(CUSTOM_ANSWER)}
              onInput={(e) => props.onCustom((e.target as HTMLInputElement).value)}
              onKeyDown={isolateKeys}
              onKeyUp={isolateKeys}
            />
          </label>
        )}
      </fieldset>
    );
  }
  const numeric = f.type === "number" || f.type === "integer";
  const common = {
    id,
    class: "text-input",
    placeholder: f.placeholder,
    onKeyDown: isolateKeys,
    onKeyUp: isolateKeys,
  };
  return (
    <label class="field" for={id}>
      {label}
      {numeric ? (
        <NumericFieldInput key={props.resetKey} id={id} field={f} value={value} onChange={onChange} />
      ) : (
        <input
          {...common}
          type="text"
          value={value === undefined ? "" : String(value)}
          onInput={(e) => onChange((e.target as HTMLInputElement).value)}
        />
      )}
    </label>
  );
}

/** Keeps the raw text while typing: `Number("-")` is NaN and would erase the sign mid-entry. */
function NumericFieldInput(props: {
  id: string;
  field: FormField;
  value: FormValue | undefined;
  onChange: (v: FormValue | undefined) => void;
}) {
  const { id, field, value, onChange } = props;
  const [raw, setRaw] = useState(value === undefined ? "" : String(value));
  return (
    <input
      id={id}
      class="text-input"
      type="number"
      step={field.type === "integer" ? 1 : "any"}
      placeholder={field.placeholder}
      value={raw}
      onKeyDown={isolateKeys}
      onKeyUp={isolateKeys}
      onInput={(e) => {
        const next = (e.target as HTMLInputElement).value;
        setRaw(next);
        onChange(numericValue(next));
      }}
      onBlur={() => {
        if (raw !== "" && numericValue(raw) === undefined) setRaw(value === undefined ? "" : String(value));
      }}
    />
  );
}

import { FileList } from "./files";
