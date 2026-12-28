import { useEffect, useRef, useState } from "preact/hooks";

import { useT } from "../i18n";
import { IconCheck, IconCopy } from "../icons";

import { post } from "../vscode";

/** Copies a whole message; the tick confirms it, like the "Copied" of a code block. */
export function CopyButton(props: { class: string; label: string; disabled?: boolean; text: () => string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const label = copied ? t("copied") : props.label;
  return (
    <button
      type="button"
      class={`icon-button ${props.class} tooltip-host`}
      data-tooltip={label}
      aria-label={label}
      disabled={props.disabled}
      onClick={() => {
        post({ type: "copy", text: props.text() });
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1200);
      }}
    >
      {copied ? <IconCheck /> : <IconCopy />}
    </button>
  );
}
