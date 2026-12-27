import { isImeKey } from "../shared/keys";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isolateKeys } from "./env";
import { IconCheck, IconChevron, IconSearch } from "./icons";

export interface PickerItem {
  value: string;
  label: string;
  description?: string;
  group?: string;
  /** Short right-aligned detail, e.g. the context window size. */
  meta?: string;
  metaLabel?: string;
}

export interface PickerProps {
  /** Accessible name of the trigger (e.g. "Model"). */
  label: string;
  items: PickerItem[];
  value?: string;
  onChange: (value: string) => void;
  /** Shown in the trigger; defaults to the selected item's label. */
  display?: ComponentChildren;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  icon?: ComponentChildren;
  class?: string;
  /** Opens above the trigger (composer toolbar) or below (header). */
  placement?: "top" | "bottom";
  /** Bumping this opens the popup; used by the Cmd/Ctrl+M shortcut for the model picker. */
  openToken?: number;
  /** Keep the trigger in the DOM for focus/keyboard handling, but hide it (chord-opened pickers). */
  hideTrigger?: boolean;
  /** Called after a selection, so the host view can move focus somewhere else than the trigger. */
  onSelected?: () => void;
  /** Accessible name of the selected value when `display` shows more than its label. */
  valueLabel?: string;
  /** A side menu reached from an option (hovering it, or ArrowRight). */
  submenu?: PickerSubmenu;
}

export interface PickerSubmenu {
  label: string;
  /** The side menu's choices for an option; empty or `undefined` when it has none. */
  items: (item: PickerItem) => PickerItem[] | undefined;
  /** The side menu's current value for an option. */
  value: (item: PickerItem) => string;
  onChange: (item: PickerItem, value: string) => void;
  /** Lines of information shown under the side menu's choices (e.g. a model's context and inputs). */
  info?: (item: PickerItem) => string[] | undefined;
}

let uid = 0;

/** Custom dropdown (button + popup listbox) themed with VS Code variables, replacing native <select>. */
export function Picker(props: PickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [shift, setShift] = useState(0);
  const id = useMemo(() => `picker-${++uid}`, []);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const subPopup = useRef<HTMLDivElement>(null);
  /** Index (in `filtered`) of the option whose side menu is open. */
  const [sub, setSub] = useState<number | null>(null);
  const [subActive, setSubActive] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.items;
    return props.items.filter((i) => `${i.label} ${i.value} ${i.group ?? ""} ${i.description ?? ""}`.toLowerCase().includes(q));
  }, [props.items, query]);

  const selected = props.items.find((i) => i.value === props.value);

  const subItemsOf = (item: PickerItem | undefined) => {
    const items = item && props.submenu?.items(item);
    return items && items.length > 0 ? items : undefined;
  };
  const subItems = sub === null ? undefined : subItemsOf(filtered[sub]);
  const subInfo = subItems && props.submenu?.info?.(filtered[sub!]);

  const openSub = (i: number) => {
    const item = filtered[i];
    const items = subItemsOf(item);
    if (!item || !items) return;
    const idx = items.findIndex((s) => s.value === props.submenu!.value(item));
    setActive(i);
    setSub(i);
    setSubActive(idx >= 0 ? idx : 0);
  };

  const chooseSub = (choice: PickerItem | undefined) => {
    const item = sub === null ? undefined : filtered[sub];
    if (!item || !choice || !props.submenu) return;
    if (item.value !== props.value || choice.value !== props.submenu.value(item)) props.submenu.onChange(item, choice.value);
    close();
    props.onSelected?.();
  };

  const close = (focusTrigger = true) => {
    setOpen(false);
    setSub(null);
    setQuery("");
    if (focusTrigger) trigger.current?.focus();
  };

  const openPopup = () => {
    setOpen(true);
    setQuery("");
    const idx = props.items.findIndex((i) => i.value === props.value);
    setActive(idx >= 0 ? idx : 0);
  };

  const choose = (item: PickerItem | undefined) => {
    if (!item) return;
    if (item.value !== props.value) props.onChange(item.value);
    close();
    // After `close` focused the trigger: a caller can move focus to the composer instead.
    props.onSelected?.();
  };

  // Keep the popup inside the (narrow) webview horizontally.
  useLayoutEffect(() => {
    if (!open || !popup.current) return;
    popup.current.style.marginLeft = "";
    const rect = popup.current.getBoundingClientRect();
    const overflow = rect.right - (document.documentElement.clientWidth - 6);
    setShift(overflow > 0 ? -Math.min(overflow, rect.left - 6) : 0);
  }, [open, filtered.length]);

  useLayoutEffect(() => {
    if (open) (props.searchable ? search.current : list.current)?.focus();
  }, [open]);

  const lastOpenToken = useRef(props.openToken ?? 0);
  useLayoutEffect(() => {
    const token = props.openToken ?? 0;
    if (token === lastOpenToken.current) return;
    lastOpenToken.current = token;
    if (token === 0) return;
    if (open) (props.searchable ? search.current : list.current)?.focus();
    else openPopup();
  }, [props.openToken]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    setActive(0);
    setSub(null);
  }, [query]);

  // Place the side menu beside its option: right of the popup, else left, else below/above the row.
  useLayoutEffect(() => {
    const el = subPopup.current;
    const box = popup.current;
    if (sub === null || !el || !box) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${sub}"]`);
    if (!row) return;
    const boxRect = box.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const width = el.offsetWidth;
    const viewW = document.documentElement.clientWidth;
    const viewH = document.documentElement.clientHeight;
    const gap = 4;
    // The popup's border offsets absolute children: positions are relative to its padding box.
    const border = box.clientLeft;
    const height = el.offsetHeight;
    let left: number;
    let top: number;
    const rightRoom = viewW - 6 - boxRect.right;
    const leftRoom = boxRect.left - 6;
    if (rightRoom >= width + gap) left = boxRect.width + gap;
    else if (leftRoom >= width + gap) left = -width - gap;
    // Mostly fits beside: pin it to the view's edge, overlapping only the end of the rows.
    else if (Math.max(rightRoom, leftRoom) >= width / 2) left = rightRoom >= leftRoom ? viewW - 6 - width - boxRect.left : 6 - boxRect.left;
    else left = NaN;
    if (Number.isNaN(left)) {
      // No room beside the popup (a sidebar): drop right-aligned below the row (or above it). The
      // hovered row stays uncovered and the names of the others stay reachable on the left.
      left = Math.max(6 - boxRect.left, boxRect.width - width - gap);
      top = rowRect.bottom - boxRect.top - border + 2;
      if (rowRect.bottom + 2 + height > viewH - 6) top = rowRect.top - boxRect.top - border - 2 - height;
    } else top = rowRect.top - boxRect.top - border - 5;
    top = Math.min(top, viewH - 6 - boxRect.top - border - height);
    top = Math.max(top, 6 - boxRect.top - border);
    el.style.left = `${left - border}px`;
    el.style.top = `${top}px`;
    el.style.visibility = "visible";
  }, [sub, subItems?.length]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onSubKeyDown = (e: KeyboardEvent, count: number) => {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setSubActive((a) => Math.min(count - 1, a + 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setSubActive((a) => Math.max(0, a - 1));
        break;
      case "Home":
        e.preventDefault();
        setSubActive(0);
        break;
      case "End":
        e.preventDefault();
        setSubActive(count - 1);
        break;
      case "Enter":
        e.preventDefault();
        chooseSub(subItems?.[subActive]);
        break;
      case "ArrowLeft":
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        setSub(null);
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    isolateKeys(e);
    // Enter, Escape and the arrows belong to the input method while it composes a word.
    if (isImeKey(e)) return;
    if (subItems) {
      onSubKeyDown(e, subItems.length);
      return;
    }
    switch (e.key) {
      case "ArrowRight": {
        // In the search box ArrowRight moves the caret until it reaches the end of the query.
        const input = props.searchable ? search.current : null;
        if (input && input.selectionStart !== input.value.length) break;
        if (!subItemsOf(filtered[active])) break;
        e.preventDefault();
        openSub(active);
        break;
      }
      case "ArrowDown":
        e.preventDefault();
        setActive((a) => Math.min(filtered.length - 1, a + 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
        break;
      case "Home":
        if (!props.searchable) {
          e.preventDefault();
          setActive(0);
        }
        break;
      case "End":
        if (!props.searchable) {
          e.preventDefault();
          setActive(filtered.length - 1);
        }
        break;
      case "Enter":
        e.preventDefault();
        choose(filtered[active]);
        break;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        close();
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  let lastGroup: string | undefined;
  const listId = `${id}-list`;
  const subId = `${id}-sub`;
  const activeId = subItems ? `${subId}-opt-${subActive}` : filtered.length ? `${id}-opt-${active}` : undefined;

  return (
    <div class={`picker ${props.class ?? ""}`} ref={root}>
      <button
        ref={trigger}
        type="button"
        class={`picker-trigger${open ? " open" : ""}${props.hideTrigger ? " hidden-trigger" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${props.label}: ${props.valueLabel ?? selected?.label ?? props.placeholder ?? ""}`}
        title={selected ? `${props.label}: ${props.valueLabel ?? selected.description ?? selected.label}` : props.label}
        onClick={() => (open ? close() : openPopup())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openPopup();
          }
        }}
      >
        {props.icon}
        <span class="picker-value">{props.display ?? selected?.label ?? props.placeholder}</span>
        <IconChevron class="picker-chevron" />
      </button>
      {open && (
        <div
          ref={popup}
          class={`picker-popup ${props.placement === "bottom" ? "below" : "above"}`}
          style={shift ? { marginLeft: `${shift}px` } : undefined}
          onKeyDown={onKeyDown}
        >
          {props.searchable && (
            <label class="picker-search-box">
              <IconSearch />
              <input
                ref={search}
                class="picker-search"
                type="text"
                role="combobox"
                aria-label={props.searchPlaceholder ?? props.label}
                aria-controls={subItems ? subId : listId}
                aria-expanded="true"
                aria-activedescendant={activeId}
                placeholder={props.searchPlaceholder}
                value={query}
                onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              />
            </label>
          )}
          <ul
            ref={list}
            id={listId}
            class="picker-list"
            role="listbox"
            aria-label={props.label}
            tabIndex={props.searchable ? -1 : 0}
            aria-activedescendant={!props.searchable ? activeId : undefined}
            onScroll={() => setSub(null)}
          >
            {filtered.length === 0 && <li class="picker-empty">{props.emptyText ?? "—"}</li>}
            {filtered.map((item, i) => {
              const header = item.group && item.group !== lastGroup ? item.group : undefined;
              lastGroup = item.group;
              const isSelected = item.value === props.value;
              const itemSubs = subItemsOf(item);
              return (
                <Fragment key={item.value}>
                  {header && (
                    <li class="picker-group" role="presentation">
                      {header}
                    </li>
                  )}
                  <li
                    id={`${id}-opt-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={isSelected}
                    aria-haspopup={itemSubs ? "listbox" : undefined}
                    aria-expanded={itemSubs ? sub === i : undefined}
                    class={`picker-option${i === active ? " active" : ""}${isSelected ? " selected" : ""}${sub === i ? " sub-open" : ""}`}
                    onMouseMove={() => {
                      setActive(i);
                      if (sub === i) return;
                      // Hovering a model opens its effort menu; clicking it keeps the default effort.
                      if (itemSubs) openSub(i);
                      else if (sub !== null) setSub(null);
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(item);
                    }}
                  >
                    <span class="picker-check">{isSelected && <IconCheck />}</span>
                    <span class="picker-text">
                      <span class="picker-label">{item.label}</span>
                      {item.description && <span class="picker-desc">{item.description}</span>}
                    </span>
                    {item.meta && (
                      <span class="picker-meta" title={item.metaLabel}>
                        <span aria-hidden="true">{item.meta}</span>
                        {item.metaLabel && <span class="sr-only">{item.metaLabel}</span>}
                      </span>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ul>
          {subItems && (
            <div ref={subPopup} class="picker-submenu" style={{ visibility: "hidden" }}>
              <ul
                id={subId}
                class="picker-sub-list"
                role="listbox"
                aria-label={props.submenu!.label}
                aria-describedby={subInfo?.length ? `${subId}-info` : undefined}
              >
                {subItems.map((choice, j) => {
                  const isSelected = choice.value === props.submenu!.value(filtered[sub!]);
                  return (
                    <li
                      key={choice.value}
                      id={`${subId}-opt-${j}`}
                      role="option"
                      aria-selected={isSelected}
                      class={`picker-option${j === subActive ? " active" : ""}${isSelected ? " selected" : ""}`}
                      onMouseMove={() => setSubActive(j)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        chooseSub(choice);
                      }}
                    >
                      <span class="picker-text">
                        <span class="picker-label">{choice.label}</span>
                      </span>
                      <span class="picker-check">{isSelected && <IconCheck />}</span>
                    </li>
                  );
                })}
              </ul>
              {subInfo && subInfo.length > 0 && (
                <div id={`${subId}-info`} class="picker-sub-info">
                  {subInfo.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
