import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SupportPromptAction } from "../shared/supportPrompt";
import { isolateKeys } from "./env";
import { useT } from "./i18n";
import { IconClose, IconHeart, IconStar } from "./icons";
import { post } from "./vscode";

/**
 * The invitation to support the project, shown over the chat after a reply (the host decides
 * when). Every way out (an action, "Not now", Escape, a click outside) posts one answer, with
 * whether "Don't ask again" was ticked; only that box ends the invitation.
 */
export function SupportPrompt({ onClose }: { onClose: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [never, setNever] = useState(false);
  const answered = useRef(false);

  const answer = (action: SupportPromptAction) => {
    if (answered.current) return;
    answered.current = true;
    post({ type: "supportPrompt", action, never });
    onClose();
  };
  const dismiss = () => answer("later");
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  // Before paint: an Escape pressed as soon as the dialog shows must not be lost.
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>(".support-action")?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      dismissRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  return (
    <div
      class="support-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div
        ref={ref}
        class="support-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="support-title"
        aria-describedby="support-text"
        onKeyDown={isolateKeys}
      >
        <button type="button" class="icon-button support-close" aria-label={t("dismiss")} onClick={dismiss}>
          <IconClose />
        </button>
        <div class="support-mark" aria-hidden="true">
          <IconHeart />
        </div>
        <h2 id="support-title">{t("supportTitle")}</h2>
        <p id="support-text">{t("supportText")}</p>
        <div class="support-actions">
          <button type="button" class="support-action primary" onClick={() => answer("star")}>
            <IconStar /> {t("supportStar")}
          </button>
          <button type="button" class="support-action" onClick={() => answer("review")}>
            {t("supportReview")}
          </button>
          <button type="button" class="support-action sponsor" onClick={() => answer("sponsor")}>
            <IconHeart /> {t("supportSponsor")}
          </button>
        </div>
        <div class="support-footer">
          <label class="support-never">
            <input type="checkbox" checked={never} onChange={(e) => setNever((e.currentTarget as HTMLInputElement).checked)} />
            {t("supportNever")}
          </label>
          <button type="button" class="support-later" onClick={dismiss}>
            {t("supportLater")}
          </button>
        </div>
      </div>
    </div>
  );
}
