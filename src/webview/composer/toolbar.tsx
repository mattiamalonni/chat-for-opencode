import type { AgentInfo, ModelInfo, ModelRef } from "../../shared/api";
import { chord } from "../env";
import { useT } from "../i18n";
import { IconAttach, IconSend, IconStop } from "../icons";
import { isShellCommand } from "./statusBar";
import { useMemo } from "preact/hooks";
import { Picker, type PickerItem, type PickerSubmenu } from "../picker";
import { formatTokens } from "../../shared/format";
import { chosenVariant } from "../../shared/variants";
import { variantItems, variantValue } from "./variants";
import { post } from "../vscode";
import { ModePicker } from "./modePicker";

/** Labels of the input kinds OpenCode reports for a model; any other kind shows as reported. */
const INPUT_LABELS: Record<string, "modelInputText" | "modelInputImage" | "modelInputAudio" | "modelInputVideo" | "modelInputPdf"> = {
  text: "modelInputText",
  image: "modelInputImage",
  audio: "modelInputAudio",
  video: "modelInputVideo",
  pdf: "modelInputPdf",
};

type ModelPickerItem = {
  value: string;
  label: string;
  group: string;
  description: string;
  meta?: string;
  metaLabel?: string;
};

export function Toolbar(props: {
  selectedAgent?: string;
  selectedModel?: ModelRef;
  agents: AgentInfo[];
  models: ModelInfo[];
  busy: boolean;
  disabled: boolean;
  hasExtraAgents: boolean;
  modelItems: ModelPickerItem[];
  modelKey: string;
  currentModel?: ModelInfo;
  text: string;
  modelPickerToken: number;
  onModelSelected: () => void;
  onSend: () => void;
}) {
  const { hasExtraAgents, modelItems, modelKey, currentModel, text } = props;
  const t = useT();
  // A `!command` runs at once, also while the agent works.
  const queues = props.busy && !isShellCommand(text);
  const byKey = useMemo(() => new Map(props.models.map((m) => [`${m.providerID}/${m.id}`, m])), [props.models]);
  const selectedVariant = props.selectedModel?.variant;
  const defaultLabel = t("defaultVariant");
  // Reasoning effort is a side menu of each model: the selected model shows its chosen effort,
  // any other model starts from its default.
  const variantMenu = useMemo<PickerSubmenu>(
    () => ({
      label: t("variant"),
      items: (item: PickerItem) => {
        const model = byKey.get(item.value);
        if (!model?.variants.length) return undefined;
        return variantItems(model.variants, item.value === modelKey ? selectedVariant : undefined, defaultLabel);
      },
      value: (item: PickerItem) => {
        const model = byKey.get(item.value);
        return model && item.value === modelKey ? variantValue(model.variants, selectedVariant) : "";
      },
      onChange: (item: PickerItem, variant: string) => {
        const model = byKey.get(item.value);
        if (!model) return;
        post({ type: "setModel", model: { providerID: model.providerID, id: model.id, ...(variant ? { variant } : {}) } });
      },
      // What the model accepts ("Text, Image, Tools"), under the efforts.
      info: (item: PickerItem) => {
        const model = byKey.get(item.value);
        if (!model) return undefined;
        const inputs = (model.capabilities?.input ?? []).map((input) => {
          const key = INPUT_LABELS[input];
          return key ? t(key) : input;
        });
        if (model.capabilities?.tools) inputs.push(t("modelTools"));
        return inputs.length ? [inputs.join(", ")] : undefined;
      },
    }),
    [byKey, modelKey, selectedVariant, defaultLabel, t("variant")],
  );
  // The closed trigger also shows the context window and the effort (for a model that has efforts),
  // dimmed after the name; the name is what truncates when the toolbar is narrow.
  const effort =
    currentModel && currentModel.variants.length > 0 ? (chosenVariant(selectedVariant, currentModel.variants) ?? defaultLabel) : undefined;
  const context = currentModel?.limit?.context ? formatTokens(currentModel.limit.context) : undefined;
  const details = [context, effort].filter(Boolean).join(" · ");
  return (
    <div class="toolbar">
      <button
        type="button"
        class="icon-button attach tooltip-host tooltip-above"
        data-tooltip={t("pickFiles")}
        aria-label={t("pickFiles")}
        disabled={props.disabled}
        onClick={() => post({ type: "pickFiles" })}
      >
        <IconAttach />
      </button>
      {/* Both pickers set the agent: with custom agents the full list already has Build and Plan,
          so showing the Build/Plan toggle too printed "Build ▾ Build ▾" side by side. */}
      {!hasExtraAgents && <ModePicker selectedAgent={props.selectedAgent} onSelect={(agent) => post({ type: "setAgent", agent })} />}
      {hasExtraAgents && (
        <Picker
          label={t("agent")}
          class="agent"
          items={props.agents.map((a) => ({ value: a.id, label: a.name, description: a.description }))}
          value={props.selectedAgent}
          onChange={(agent) => post({ type: "setAgent", agent })}
        />
      )}
      {props.models.length > 0 && (
        <Picker
          label={t("model")}
          class="model"
          searchable={props.models.length > 6}
          searchPlaceholder={t("searchModels")}
          emptyText={t("noModelsFound")}
          placeholder={t("model")}
          items={modelItems}
          value={modelKey}
          submenu={variantMenu}
          display={
            currentModel && (
              <>
                <span class="picker-model-name">{currentModel.name}</span>
                {details && <span class="picker-model-details">{details}</span>}
              </>
            )
          }
          valueLabel={
            currentModel &&
            [currentModel.name, context && t("contextWindow", context), effort && `${t("variant")} ${effort}`].filter(Boolean).join(", ")
          }
          openToken={props.modelPickerToken}
          onChange={(key) => {
            const [providerID, ...rest] = key.split("/");
            post({ type: "setModel", model: { providerID, id: rest.join("/") } });
          }}
          onSelected={props.onModelSelected}
        />
      )}
      {props.busy && (
        <button
          type="button"
          class="send stop tooltip-host tooltip-above"
          data-tooltip={`${t("stop")} (Esc)`}
          aria-label={t("stop")}
          onClick={() => post({ type: "abort" })}
        >
          <IconStop />
        </button>
      )}
      <button
        type="button"
        class={`send ${props.busy ? "queue" : ""} tooltip-host tooltip-above`}
        // The button does what Enter does: a click must not interrupt the reply by surprise.
        data-tooltip={queues ? t("queueTooltip", chord("")) : t("sendTooltip")}
        aria-label={queues ? t("queueSend") : t("send")}
        disabled={props.disabled || !text.trim()}
        onClick={() => props.onSend()}
      >
        <IconSend />
      </button>
    </div>
  );
}
