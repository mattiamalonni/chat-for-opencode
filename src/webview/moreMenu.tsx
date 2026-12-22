import type { FunctionComponent, SVGAttributes } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { useT } from "./i18n";
import { IconMore, IconRefresh } from "./icons";

export interface MenuItem {
  label: string;
  /** One line under the label: what the action does, or why it is not available now. */
  detail?: string;
  Icon: FunctionComponent<SVGAttributes<SVGSVGElement>>;
  /** Shown at the end of the row, so the shortcut can be learned. */
  shortcut?: string;
  disabled?: boolean;
  run: () => void;
}

/** The "…" button of the header: the less frequent actions on the open conversation. */
export function MoreMenu({ items, syncing }: { items: MenuItem[]; syncing: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const enabled = () => [...(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  // Layout effect: an Escape pressed right after opening must find the listener in place.
  useLayoutEffect(() => {
    if (!open) return;
    enabled()[0]?.focus();
    const outside = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    // Capture phase: this Escape closes the menu and must not also stop the reply.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  const navigate = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Tab") {
      setOpen(false);
      return;
    }
    const list = enabled();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const targets: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 };
    const next = targets[e.key];
    if (next === undefined || list.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    list[(next + list.length) % list.length].focus();
  };
  return (
    <div class="more-menu" ref={wrap} onKeyDown={navigate}>
      <button
        type="button"
        ref={trigger}
        class={`icon-button tooltip-host${open ? " active" : ""}${syncing ? " syncing" : ""}`}
        data-tooltip={t("moreActions")}
        aria-label={t("moreActions")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={syncing}
        onClick={() => setOpen(!open)}
      >
        {/* A sync, started from here or from the keyboard, keeps its feedback in the header. */}
        {syncing ? <IconRefresh /> : <IconMore />}
      </button>
      {open && (
        <div class="more-popup" role="menu" aria-label={t("moreActions")}>
          {items.map(({ label, detail, Icon, shortcut, disabled, run }) => (
            <button
              type="button"
              role="menuitem"
              key={label}
              class="more-item"
              disabled={disabled}
              onClick={() => {
                close();
                run();
              }}
            >
              <Icon />
              <span class="more-text">
                <span>{label}</span>
                {detail && <span class="more-detail">{detail}</span>}
              </span>
              {shortcut && (
                <span class="more-shortcut" aria-hidden="true">
                  {shortcut}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
