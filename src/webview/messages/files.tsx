import { type ChangedFile } from "../../shared/chatReducer";

import { FileTypeIcon } from "../fileIcons";
import { useT } from "../i18n";
import { IconRevert } from "../icons";

import { post } from "../vscode";

/** `preview` shows each file's changed lines under its row; the row itself opens the native diff. */
export function FileList<T extends ChangedFile>({
  files,
  applied,
  preview = false,
  onUndo,
  canUndo,
}: {
  files: T[];
  applied: boolean;
  preview?: boolean;
  onUndo?: (file: T) => void;
  canUndo?: (file: T) => boolean;
}) {
  const t = useT();
  return (
    <ul class="file-list">
      {files.map((f) => {
        const { name, dir } = splitFilePath(f.file);
        const label = (
          <span class="file-name">
            <span class="file-base">{name}</span>
            {dir && <span class="file-path">{dir}</span>}
          </span>
        );
        return (
          <li key={f.file} class={`file-item${preview && f.patch ? " with-diff" : ""}`}>
            {f.patch ? (
              <button
                type="button"
                class="file-row"
                title={`${t("openDiff")}: ${f.file}`}
                onClick={() => post({ type: "openDiff", file: f.file, patch: f.patch, applied })}
              >
                <FileTypeIcon path={f.file} />
                {label}
                <span class="adds">+{f.additions}</span>
                <span class="dels">-{f.deletions}</span>
              </button>
            ) : (
              <span class="file-row" title={t("noDiffAvailable")}>
                <FileTypeIcon path={f.file} />
                {label}
              </span>
            )}
            {onUndo && canUndo?.(f) && (
              // The list is a scrolling panel: a CSS tooltip inside it would be cut off.
              <button
                type="button"
                class="icon-button undo-file"
                title={t("undoFileChanges")}
                aria-label={`${t("undoFileChanges")}: ${f.file}`}
                onClick={() => onUndo(f)}
              >
                <IconRevert />
              </button>
            )}
            {preview && f.patch && <InlineDiff file={f.file} patch={f.patch} limit={files.length > 1 ? 8 : 14} />}
          </li>
        );
      })}
    </ul>
  );
}

import { InlineDiff } from "./diff";
import { splitFilePath } from "./text";
