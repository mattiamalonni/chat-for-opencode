import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import { useT } from "./i18n";
import { getSessionSide, setSessionSide } from "./vscode";

export const SIDE_MIN_WIDTH = 200;
const SIDE_MAX_WIDTH = 420;
const SIDE_DEFAULT_WIDTH = 260;
const KEY_STEP = 16;
/** Width always left to the chat; below it the composer toolbar starts dropping labels (see styles.css). */
const CHAT_MIN_WIDTH = 440;

const WIDE_QUERY = `(min-width: ${SIDE_MIN_WIDTH + CHAT_MIN_WIDTH}px)`;

/** Whether the view has room for the session column beside the chat. */
export function useWideView(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY);
    const onChange = () => setWide(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return wide;
}

const maxWidth = () => Math.max(SIDE_MIN_WIDTH, Math.min(SIDE_MAX_WIDTH, window.innerWidth - CHAT_MIN_WIDTH));
const clamp = (width: number) => Math.round(Math.min(maxWidth(), Math.max(SIDE_MIN_WIDTH, width)));

/** The resizable column holding the session list. The width is local state: a drag must not re-render the chat. */
export function SessionSide(props: { children: ComponentChildren }) {
  const t = useT();
  const [width, setWidth] = useState(() => getSessionSide().width ?? SIDE_DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; width: number } | undefined>(undefined);
  // A narrower window shows a narrower column but keeps the chosen width for when there is room again.
  const [, setResizes] = useState(0);
  useEffect(() => {
    const onResize = () => setResizes((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const shown = clamp(width);
  const commit = (next: number) => {
    const value = clamp(next);
    setWidth(value);
    setSessionSide({ width: value });
  };
  const endDrag = () => {
    if (!drag.current) return;
    drag.current = undefined;
    setDragging(false);
    setSessionSide({ width: shown });
  };
  return (
    <div class="session-side" style={{ width: `${shown}px` }}>
      {props.children}
      <div
        class={`session-resizer${dragging ? " dragging" : ""}`}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("resizeSessions")}
        aria-valuemin={SIDE_MIN_WIDTH}
        aria-valuemax={maxWidth()}
        aria-valuenow={shown}
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, width: shown };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (drag.current) setWidth(clamp(drag.current.width + e.clientX - drag.current.x));
        }}
        onPointerUp={endDrag}
        onLostPointerCapture={endDrag}
        onDblClick={() => commit(SIDE_DEFAULT_WIDTH)}
        onKeyDown={(e) => {
          const next =
            e.key === "ArrowLeft"
              ? shown - KEY_STEP
              : e.key === "ArrowRight"
                ? shown + KEY_STEP
                : e.key === "Home"
                  ? SIDE_MIN_WIDTH
                  : e.key === "End"
                    ? maxWidth()
                    : undefined;
          if (next === undefined) return;
          e.preventDefault();
          e.stopPropagation();
          commit(next);
        }}
      />
    </div>
  );
}
