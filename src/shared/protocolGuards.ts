/**
 * Runtime validation for the webview ↔ extension-host boundary.
 *
 * `HostMessage` / `WebviewMessage` are TypeScript types: they disappear at runtime, so a stale
 * bundle or a compromised webview can deliver any shape. The host side is privileged (it can open
 * files, run terminal commands and delete sessions), so every inbound message is checked before
 * dispatch; the webview validates host messages for the same reason, to fail closed instead of
 * crashing its reducer on an unknown payload.
 *
 * These guards are deliberately structural, not semantic: they check types, enum membership and
 * bounds, not whether a session id exists. Semantic checks stay in the controller where they have
 * access to the current session and can report an actionable error.
 */

import type { CredentialSummary, FormValue, IntegrationInfo, ModelRef, ServerEvent } from "./api";
import type { BrowserInfo, McpServerInfo, PluginInfo, SavedPermission } from "./workspaceTools";
import type { UsageLimits, UsageMeter, UsageStats } from "./usage";
import {
  ACTION_IDS,
  SESSION_LAYOUTS,
  UI_ERROR_KINDS,
  type ActionId,
  type Attachment,
  type ConnectAttemptView,
  type ContextItem,
  type DroppedFile,
  type FileIconData,
  type FileIconFont,
  type PendingJob,
  type PromptDefinition,
  type SessionDelta,
  type SessionSummary,
  type SubagentSnapshot,
  type UiError,
  type WhatsNewTab,
  type ConnectHostMessage,
  type ConnectWebviewMessage,
  type HostMessage,
  type WebviewMessage,
  type WhatsNewHostMessage,
  type WhatsNewWebviewMessage,
} from "./protocol";

/** Generous caps: large prompts and patches are legitimate, unbounded arrays are not. */
const MAX_ID = 4096;
const MAX_LABEL = 1024;
const MAX_URI = 32_768;
const MAX_TEXT = 4_000_000;
/** Icons and fonts of a theme, inlined: the font of VS Code's own default theme takes 50 KB. */
const MAX_INLINE_ASSET = 16_000_000;
/** A file of the largest size that can be attached (20 MB), as base64. */
const MAX_FILE_BASE64 = 28_000_000;
/** The webview cuts its error reports to this length. */
export const MAX_CLIENT_ERROR = 4000;
const MAX_PATCH = 8_000_000;
const MAX_LIST = 2_000;
/** A credential form is small; a key or pasted OAuth code is never more than a few KB. */
const MAX_SECRET = 8_192;

/**
 * A runtime check bound to the exact type it guards. `T` appears on both sides of `exact`, so a check
 * that is narrower or wider than its protocol type does not compile: a field or an enum value added
 * to `protocol.ts` cannot be forgotten here, where it would silently drop real messages.
 */
interface Check<T> {
  (value: unknown): boolean;
  exact?: (value: T) => T;
}
type Fields<T> = { [K in keyof T]-?: Check<T[K]> };

const obj = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** Server data passed through as is: only its being an object is checked, its readers are tolerant. */
const opaque = <T>(): Check<T> => obj;

const str =
  (max = MAX_ID): Check<string> =>
  (value) =>
    typeof value === "string" && value.length <= max;
const bool: Check<boolean> = (value) => typeof value === "boolean";
const finite: Check<number> = (value) => typeof value === "number" && Number.isFinite(value);
const opt =
  <T>(check: Check<T>): Check<T | undefined> =>
  (value) =>
    value === undefined || check(value);
const nullable =
  <T>(check: Check<T>): Check<T | null> =>
  (value) =>
    value === null || check(value);
const arr =
  <T>(check: Check<T>, max = MAX_LIST): Check<T[]> =>
  (value) =>
    Array.isArray(value) && value.length <= max && value.every((item) => check(item));
const rec =
  <T>(check: Check<T>): Check<Record<string, T>> =>
  (value) =>
    obj(value) && Object.values(value).every((item) => check(item));
/** A table of translated texts: a missing key falls back to English, so only the values are checked. */
const texts = <T>(): Check<T> => rec(str(MAX_TEXT)) as (value: unknown) => boolean;
/** `NoInfer`: the type comes from where the check is used, never from the fields listed here. */
const shape =
  <T>(fields: NoInfer<Fields<T>>): Check<T> =>
  (value) =>
    obj(value) && Object.entries(fields as Record<string, (value: unknown) => boolean>).every(([key, check]) => check(value[key]));
const oneOf =
  <const T extends string>(values: readonly T[]): Check<T> =>
  (value) =>
    typeof value === "string" && (values as readonly string[]).includes(value);

type Message = { type: string };
/** One entry per message type; `true` marks a message without a payload. */
type Validators<M extends Message> = {
  [K in M["type"]]: Payload<M, K> extends Record<string, never> ? true : Check<Payload<M, K>>;
};
type Payload<M extends Message, K extends string> = Omit<Extract<M, { type: K }>, "type">;

function accepts<M extends Message>(validators: Validators<M>, value: unknown): value is M {
  // Own keys only: "toString" or "constructor" is not a message type.
  if (!obj(value) || typeof value.type !== "string" || !Object.hasOwn(validators, value.type)) return false;
  const check = (validators as Record<string, true | Check<never>>)[value.type];
  return check === true || check(value);
}

const isAttachment: Check<Attachment> = shape({
  uri: str(MAX_URI),
  name: str(MAX_LABEL),
  kind: oneOf(["file", "selection", "folder"]),
  detail: opt(str(MAX_TEXT)),
});

const isContextItem: Check<ContextItem> = shape({
  id: str(),
  uri: str(MAX_URI),
  label: str(MAX_LABEL),
  kind: oneOf(["file", "selection"]),
  detail: opt(str(MAX_TEXT)),
});

const isPromptDefinition: Check<PromptDefinition> = shape({
  id: str(),
  title: str(MAX_LABEL),
  description: str(MAX_TEXT),
  text: str(MAX_TEXT),
});

const isDroppedFile: Check<DroppedFile> = shape({
  name: str(MAX_LABEL),
  uri: opt(str(MAX_URI)),
  path: opt(str(MAX_URI)),
  base64: opt(str(MAX_FILE_BASE64)),
  mime: opt(str(MAX_LABEL)),
});

const isModelRef: Check<ModelRef> = shape({
  id: str(),
  providerID: str(),
  variant: opt(str()),
});

const isEvent: Check<ServerEvent> = (value) => obj(value) && str(256)(value.type);

const isUiError: Check<UiError> = shape({
  kind: oneOf(UI_ERROR_KINDS),
  message: str(MAX_TEXT),
  detail: opt(str(MAX_TEXT)),
  actions: arr(oneOf(ACTION_IDS), ACTION_IDS.length),
  target: opt(shape({ kind: oneOf(["permission", "form"]), id: str() })),
});

const isFileIcon: Check<FileIconData> = (value) => {
  if (!obj(value)) return false;
  if (value.kind === "svg") return str(MAX_INLINE_ASSET)(value.src);
  if (value.kind === "font") {
    return shape({
      fontFamily: str(MAX_LABEL),
      glyph: str(MAX_LABEL),
      color: opt(str(MAX_LABEL)),
      size: opt(str(MAX_LABEL)),
    })(value);
  }
  return false;
};

const isFileIconFont: Check<FileIconFont> = shape({
  family: str(MAX_LABEL),
  src: str(MAX_INLINE_ASSET),
  format: str(MAX_LABEL),
  weight: opt(str(MAX_LABEL)),
  style: opt(str(MAX_LABEL)),
});

const isPendingJob: Check<PendingJob> = shape({
  id: str(),
  sessionID: str(),
  kind: str(MAX_LABEL),
  status: str(MAX_LABEL),
  title: opt(str(MAX_TEXT)),
  command: opt(str(MAX_TEXT)),
  description: opt(str(MAX_TEXT)),
  childSessionID: opt(str()),
  started: finite,
});

const isSessionRow: Check<SessionSummary> = shape({
  id: str(),
  title: str(MAX_TEXT),
  updated: finite,
  busy: bool,
  waiting: opt(bool),
  waitingJob: opt(str(MAX_LABEL)),
  needsInput: bool,
  error: opt(oneOf(["failed", "interrupted"])),
  folder: opt(str(MAX_LABEL)),
  cost: opt(finite),
});

const isUsageStats: Check<UsageStats> = shape({
  from: finite,
  to: finite,
  sessions: finite,
  prompts: finite,
  steps: finite,
  cost: finite,
  tokens: shape({ input: finite, output: finite, reasoning: finite, cacheRead: finite, cacheWrite: finite }),
  activeDays: finite,
  tools: opt(shape({ calls: finite, failed: finite })),
  models: arr(shape({ name: str(MAX_LABEL), cost: finite, steps: finite })),
});
const isMcpServer: Check<McpServerInfo> = shape({
  name: str(MAX_LABEL),
  title: opt(str(MAX_LABEL)),
  status: oneOf(["connected", "pending", "disabled", "failed", "needs_auth"]),
  error: opt(str(MAX_TEXT)),
});
const isBrowser: Check<BrowserInfo> = shape({
  enabled: bool,
  hosts: arr(str(MAX_LABEL)),
  status: opt(oneOf(["connected", "pending", "disabled", "failed", "needs_auth"])),
  error: opt(str(MAX_TEXT)),
});
const isPlugin: Check<PluginInfo> = shape({
  name: str(MAX_TEXT),
  kind: oneOf(["package", "local"]),
  version: opt(str(MAX_LABEL)),
  outdated: opt(bool),
  updating: opt(bool),
  status: oneOf(["active", "failed"]),
  error: opt(str(MAX_TEXT)),
});
const isSavedPermission: Check<SavedPermission> = shape({
  id: str(MAX_LABEL),
  action: str(MAX_LABEL),
  resource: str(MAX_TEXT),
  created: finite,
});

const isMeter: Check<UsageMeter> = shape({
  percent: (value) => typeof value === "number" && value >= 0 && value <= 100,
  limited: bool,
  resetsAt: finite,
});
const isUsageLimits: Check<UsageLimits> = shape({
  workspace: shape({ name: opt(str(MAX_LABEL)), usageURL: opt(str(MAX_URI)) }),
  go: opt(shape({ rolling: isMeter, weekly: isMeter, monthly: isMeter })),
  budgets: arr(
    shape({
      id: str(MAX_LABEL),
      limit: finite,
      spent: finite,
      resetsAt: finite,
      models: arr(str(MAX_LABEL)),
    }),
  ),
});

const isSessionPayload: Check<NonNullable<Extract<HostMessage, { type: "session" }>["session"]>> = shape({
  id: str(),
  title: opt(str(MAX_TEXT)),
  agent: opt(str()),
  model: opt(isModelRef),
  busy: bool,
  messages: arr(opaque()),
  permissions: arr(opaque()),
  forms: arr(opaque()),
  usage: opt(opaque()),
});

const isSessionDelta: Check<SessionDelta> = shape({
  sessionId: str(),
  messages: arr(opaque()),
  permissions: opt(arr(opaque())),
  forms: opt(arr(opaque())),
  usage: opt(opaque()),
  busy: opt(bool),
  title: opt(str(MAX_TEXT)),
  agent: opt(str()),
  model: opt(isModelRef),
});

const isSubagentSnapshot: Check<SubagentSnapshot> = shape({
  sessionId: str(),
  parentId: opt(str()),
  title: opt(str(MAX_TEXT)),
  agent: opt(str()),
  messages: arr(opaque()),
  permissions: arr(opaque()),
  forms: arr(opaque()),
  busy: bool,
});

const isFormValue: Check<FormValue> = (value) =>
  (typeof value === "string" && value.length <= MAX_TEXT) ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  arr(str(MAX_TEXT), MAX_LIST)(value);

const WEBVIEW_VALIDATORS: Validators<WebviewMessage> = {
  ready: true,
  send: shape({
    text: str(MAX_TEXT),
    attachments: arr(isAttachment),
    context: arr(isContextItem),
    delivery: opt(oneOf(["steer", "queue"])),
    sessionId: opt(str()),
    resolveVariables: opt(bool),
  }),
  abort: shape({ sessionId: opt(str()) }),
  compact: true,
  revertTo: shape({ sessionId: str(), messageID: str(), text: str(MAX_TEXT) }),
  fork: true,
  regenerate: shape({ sessionId: str(), messageID: str(), text: str(MAX_TEXT), attachments: arr(isAttachment) }),
  newSession: true,
  selectSession: shape({ id: str() }),
  deleteSession: shape({ id: str() }),
  deleteAllSessions: true,
  renameSession: shape({ id: str(), title: str(MAX_LABEL) }),
  archiveSession: shape({ id: str(), archived: bool }),
  listArchivedSessions: true,
  implementPlan: true,
  verifyChanges: true,
  usageLimits: true,
  usageStats: shape({ days: (value) => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 366 }),
  toolsPanel: true,
  removeSavedPermission: shape({ id: str(MAX_LABEL) }),
  setMcpConnected: shape({ server: str(MAX_LABEL), connected: bool }),
  setBrowser: shape({ enabled: bool }),
  cancelJob: shape({ id: str(MAX_LABEL) }),
  stopShell: shape({ id: str(MAX_LABEL) }),
  reloadConfig: true,
  checkPlugins: true,
  updatePlugins: shape({ targets: arr(str(MAX_LABEL)) }),
  refreshSessions: true,
  loadMoreSessions: true,
  setSessionLayout: shape({ layout: oneOf(SESSION_LAYOUTS) }),
  setModel: shape({ model: isModelRef }),
  setAgent: shape({ agent: str() }),
  setAutoApprove: shape({ enabled: bool }),
  saveDraft: shape({ sessionId: opt(str()), text: str(MAX_TEXT) }),
  permissionReply: shape({ sessionId: str(), requestId: str(), decision: oneOf(["once", "always", "reject"]) }),
  setInboxDelivery: shape({ sessionId: str(), inboxId: str(), delivery: oneOf(["steer", "queue"]) }),
  cancelInbox: shape({ sessionId: str(), inboxId: str(), edit: opt(bool) }),
  formReply: shape({ sessionId: str(), formId: str(), answer: rec(isFormValue) }),
  formCancel: shape({ sessionId: str(), formId: str() }),
  searchFiles: shape({ query: str(MAX_LABEL) }),
  usePrompt: shape({ id: str() }),
  fileIcons: shape({ paths: arr(str(MAX_URI)) }),
  dropFiles: shape({ files: arr(isDroppedFile, 100) }),
  pickFiles: true,
  openDiff: shape({ file: str(MAX_URI), patch: str(MAX_PATCH), applied: bool }),
  openDiffs: shape({ files: arr(shape({ file: str(MAX_URI), patch: str(MAX_PATCH) }), 500) }),
  undoFile: shape({
    sessionId: str(),
    file: str(MAX_URI),
    patch: str(MAX_PATCH),
    status: oneOf(["added", "deleted", "modified"]),
  }),
  openFile: shape({ path: str(MAX_URI) }),
  openToolFile: shape({ path: str(MAX_URI) }),
  openAttachment: shape({ uri: str(MAX_URI) }),
  openImage: shape({ src: str(MAX_FILE_BASE64), file: opt(str(MAX_URI)) }),
  openLink: shape({ href: str(MAX_URI) }),
  copy: shape({ text: str(MAX_TEXT) }),
  applyCode: shape({ text: str(MAX_TEXT), path: opt(str(MAX_URI)) }),
  // `action` is the privileged one: never dispatch an id outside the protocol whitelist.
  action: shape({ id: oneOf(ACTION_IDS) }),
  selectFolder: shape({ uri: str(MAX_URI) }),
  refreshChanges: true,
  sync: true,
  refreshSubagent: shape({ sessionId: str() }),
  dismissCompatibility: shape({ version: str(256) }),
  dismissContract: shape({ signature: str(256) }),
  clientError: shape({ message: str(MAX_CLIENT_ERROR), stack: opt(str(MAX_CLIENT_ERROR)) }),
  supportPrompt: shape({ action: oneOf(["star", "sponsor", "review", "later", "never"]), never: opt(bool) }),
};

const HOST_VALIDATORS: Validators<HostMessage> = {
  init: shape({
    strings: texts(),
    platform: oneOf(["mac", "windows", "linux"]),
    folders: arr(shape({ uri: str(MAX_URI), name: str(MAX_LABEL) })),
    activeFolder: opt(str(MAX_URI)),
    issuesUrl: opt(str(MAX_URI)),
    dropzone: opt(bool),
    sessionLayout: opt(oneOf(SESSION_LAYOUTS)),
    toolOutputLimit: opt(finite),
    collapseFinishedTurns: opt(bool),
  }),
  connection: shape({
    status: oneOf(["idle", "starting", "connected", "reconnecting", "error"]),
    error: opt(isUiError),
    version: opt(str(256)),
    compatibility: opt(oneOf(["ok", "untested", "unsupported", "unknown"])),
    compatibilityDismissed: opt(bool),
    contract: opt(opaque()),
    contractDismissed: opt(bool),
  }),
  catalog: shape({
    models: arr(opaque()),
    agents: arr(opaque()),
    mentionAgents: opt(arr(opaque())),
    skills: arr(opaque()),
    commands: opt(arr(opaque())),
    selectedModel: opt(isModelRef),
    selectedAgent: opt(str()),
  }),
  sessions: shape({ items: arr(isSessionRow), currentId: opt(str()), hasMore: opt(bool) }),
  usageLimits: shape({ data: nullable(isUsageLimits), error: opt(bool) }),
  usageStats: shape({ days: finite, data: nullable(isUsageStats) }),
  toolsPanel: shape({
    mcp: nullable(arr(isMcpServer)),
    permissions: nullable(arr(isSavedPermission)),
    plugins: opt(nullable(arr(isPlugin))),
    browser: opt(nullable(isBrowser)),
  }),
  configChanged: shape({ changed: bool }),
  openTools: true,
  aside: shape({
    aside: shape({
      id: str(MAX_LABEL),
      sessionId: str(),
      question: str(MAX_TEXT),
      state: oneOf(["loading", "done", "error"]),
      text: opt(str(MAX_TEXT)),
      cost: opt(finite),
    }),
  }),
  archivedSessions: shape({
    items: arr(shape({ id: str(), title: str(MAX_TEXT), updated: finite })),
  }),
  session: shape({ session: nullable(isSessionPayload) }),
  sessionDelta: shape({ delta: isSessionDelta }),
  event: shape({ event: isEvent }),
  jobs: shape({ jobs: arr(isPendingJob, 200) }),
  subagent: shape({ snapshot: isSubagentSnapshot }),
  subagentEvent: shape({ sessionId: str(), event: isEvent }),
  externalAttention: shape({
    items: arr(
      shape({
        sessionId: str(),
        label: opt(str(MAX_LABEL)),
        permission: opt(opaque()),
        question: opt(opaque()),
      }),
      200,
    ),
  }),
  linkSubagent: shape({ toolId: str(), sessionId: str() }),
  context: shape({ items: arr(isContextItem) }),
  promptCatalog: shape({ items: arr(isPromptDefinition) }),
  fileIcons: shape({
    icons: rec(nullable(isFileIcon)),
    fonts: rec(isFileIconFont),
    reset: opt(bool),
  }),
  fileResults: shape({ query: str(MAX_LABEL), items: arr(isAttachment) }),
  addAttachment: shape({ item: isAttachment }),
  changedFiles: shape({ files: arr(opaque()) }),
  fileUndone: shape({ sessionId: str(), file: str(MAX_URI), patch: str(MAX_PATCH) }),
  inbox: shape({ items: arr(opaque()) }),
  forked: shape({ sessionId: str(), title: opt(str(MAX_TEXT)) }),
  autoApprove: shape({ enabled: bool }),
  dropzone: shape({ enabled: bool }),
  sessionLayout: shape({ layout: oneOf(SESSION_LAYOUTS) }),
  drafts: shape({ drafts: rec(str(MAX_TEXT)), globalDraft: opt(str(MAX_TEXT)) }),
  draftRestored: shape({
    sessionId: opt(str()),
    text: str(MAX_TEXT),
    force: opt(bool),
    attachments: opt(arr(isAttachment)),
    sent: opt(str(MAX_TEXT)),
  }),
  focusInput: true,
  supportPrompt: true,
  revealMessage: shape({ messageId: str(), sessionId: opt(str()) }),
  prefillDraft: shape({ sessionId: opt(str()), text: str(MAX_TEXT), attachments: arr(isAttachment), template: opt(bool) }),
  reverted: shape({ sessionId: str(), text: str(MAX_TEXT), attachments: opt(arr(isAttachment)) }),
  synced: true,
  notice: shape({ error: isUiError }),
};

/** Validate a message coming from the webview before the host dispatches it. */
export function isWebviewMessage(value: unknown): value is WebviewMessage {
  return accepts<WebviewMessage>(WEBVIEW_VALIDATORS, value);
}

/** Validate a message coming from the host before the webview handles it. */
export function isHostMessage(value: unknown): value is HostMessage {
  return accepts<HostMessage>(HOST_VALIDATORS, value);
}

/** Exported for tests: check a single action id against the protocol whitelist. */
export function isActionId(value: unknown): value is ActionId {
  return oneOf(ACTION_IDS)(value);
}

// ---- Connect panel ---------------------------------------------------------------------------

const isFormAnswer: Check<Record<string, FormValue>> = rec(isFormValue);

const isIntegrationMethod: Check<IntegrationInfo["methods"][number]> = shape({
  id: opt(str()),
  type: oneOf(["oauth", "command", "key", "external", "env"]),
  label: opt(str(MAX_LABEL)),
  form: opt(arr(opaque(), 100)),
  command: opt(arr(str(MAX_LABEL), 50)),
  names: opt(arr(str(MAX_LABEL), 50)),
});

const isIntegration: Check<IntegrationInfo> = shape({
  id: str(),
  name: str(MAX_LABEL),
  methods: arr(isIntegrationMethod, 100),
  connections: arr(opaque(), 200),
  metadata: opt(opaque()),
});

const isCredentialSummary: Check<CredentialSummary> = shape({
  id: str(),
  integrationID: str(),
  label: str(MAX_LABEL),
  active: bool,
  type: oneOf(["key", "oauth", "external"]),
});

const isConnectAttempt: Check<ConnectAttemptView> = shape({
  kind: oneOf(["oauth", "command"]),
  integrationID: str(),
  integrationName: str(MAX_LABEL),
  methodID: str(),
  methodLabel: str(MAX_LABEL),
  attemptID: str(),
  url: opt(str(MAX_URI)),
  instructions: opt(str(MAX_TEXT)),
  mode: opt(oneOf(["auto", "code"])),
  paste: opt(bool),
  command: opt(arr(str(MAX_LABEL), 50)),
});

const CONNECT_WEBVIEW_VALIDATORS: Validators<ConnectWebviewMessage> = {
  ready: true,
  refresh: true,
  connectKey: shape({
    integrationID: str(),
    key: str(MAX_SECRET),
    answer: isFormAnswer,
    label: opt(str(MAX_LABEL)),
  }),
  connectExternal: shape({
    integrationID: str(),
    methodID: str(),
    answer: isFormAnswer,
    label: opt(str(MAX_LABEL)),
  }),
  startOAuth: shape({
    integrationID: str(),
    methodID: str(),
    answer: isFormAnswer,
    label: opt(str(MAX_LABEL)),
  }),
  startCommand: shape({ integrationID: str(), methodID: str(), label: opt(str(MAX_LABEL)) }),
  completeOAuth: shape({ code: str(MAX_SECRET) }),
  checkAttempt: true,
  cancelAttempt: true,
  runCommand: true,
  activateCredential: shape({ id: str() }),
  renameCredential: shape({ id: str(), label: str(MAX_LABEL) }),
  deleteCredential: shape({ id: str() }),
  openLink: shape({ href: str(MAX_URI) }),
  copy: shape({ text: str(MAX_TEXT) }),
};

const CONNECT_HOST_VALIDATORS: Validators<ConnectHostMessage> = {
  init: shape({
    strings: texts(),
    platform: oneOf(["mac", "windows", "linux"]),
  }),
  // A real OpenCode 2.4.0 server exposes ~335 integrations; a tighter cap silently dropped the
  // whole message and left the panel stuck on "Loading providers…".
  integrations: shape({ items: arr(isIntegration, MAX_LIST), credentials: arr(isCredentialSummary, MAX_LIST) }),
  attempt: shape({ attempt: isConnectAttempt }),
  attemptStatus: shape({
    status: oneOf(["pending", "complete", "failed", "needs_auth", "expired"]),
    message: opt(str(MAX_TEXT)),
    url: opt(str(MAX_URI)),
  }),
  attemptClosed: true,
  notice: shape({ kind: oneOf(["success", "error"]), message: str(MAX_TEXT) }),
  busy: shape({ busy: bool }),
};

/** Validate a message coming from the Connect webview before the host dispatches it. */
export function isConnectWebviewMessage(value: unknown): value is ConnectWebviewMessage {
  return accepts<ConnectWebviewMessage>(CONNECT_WEBVIEW_VALIDATORS, value);
}

/** Validate a message coming from the host before the Connect webview handles it. */
export function isConnectHostMessage(value: unknown): value is ConnectHostMessage {
  return accepts<ConnectHostMessage>(CONNECT_HOST_VALIDATORS, value);
}

// ---- What's New panel ------------------------------------------------------------------------

const isWhatsNewTab: Check<WhatsNewTab> = oneOf(["whatsNew", "about"]);

const WHATS_NEW_WEBVIEW_VALIDATORS: Validators<WhatsNewWebviewMessage> = {
  ready: true,
  tab: shape({ tab: isWhatsNewTab }),
  copyAbout: true,
  setShowOnUpdate: shape({ value: bool }),
  openLink: shape({ href: str(MAX_URI) }),
};

const WHATS_NEW_HOST_VALIDATORS: Validators<WhatsNewHostMessage> = {
  init: shape({
    tab: isWhatsNewTab,
    text: texts(),
    releases: arr(shape({ version: str(MAX_LABEL), date: str(MAX_LABEL), entries: arr(str(MAX_TEXT)) }), 100),
    since: opt(str(MAX_LABEL)),
    changelogUrl: opt(str(MAX_URI)),
    showOnUpdate: bool,
    about: shape({
      description: str(MAX_TEXT),
      details: arr(shape({ label: str(MAX_LABEL), value: str(MAX_TEXT) }), 50),
      links: arr(shape({ label: str(MAX_LABEL), url: str(MAX_URI) }), 50),
      support: shape({
        title: str(MAX_LABEL),
        text: str(MAX_TEXT),
        actions: arr(shape({ label: str(MAX_LABEL), url: str(MAX_URI), primary: opt(bool) }), 10),
      }),
      notice: str(MAX_TEXT),
      icon: opt(str(MAX_URI)),
    }),
  }),
  showOnUpdate: shape({ value: bool }),
};

/** Validate a message coming from the What's New webview before the host dispatches it. */
export function isWhatsNewWebviewMessage(value: unknown): value is WhatsNewWebviewMessage {
  return accepts<WhatsNewWebviewMessage>(WHATS_NEW_WEBVIEW_VALIDATORS, value);
}

/** Validate a message coming from the host before the What's New webview handles it. */
export function isWhatsNewHostMessage(value: unknown): value is WhatsNewHostMessage {
  return accepts<WhatsNewHostMessage>(WHATS_NEW_HOST_VALIDATORS, value);
}
