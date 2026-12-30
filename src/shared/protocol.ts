import type {
  AgentInfo,
  CommandSuggestion,
  CredentialSummary,
  FileDiff,
  FormRequest,
  FormValue,
  InboxDelivery,
  InboxItem,
  IntegrationInfo,
  ModelInfo,
  ModelRef,
  PermissionDecision,
  PermissionRequest,
  SkillSuggestion,
  ServerEvent,
  SessionMessage,
  TokenUsage,
} from "./api";
import type { Compatibility } from "./compatibility";
import type { ContractReport } from "./contract";
import type { Strings } from "./strings";
import type { SupportPromptAction } from "./supportPrompt";
import type { ReleaseNotes } from "./whatsNew";
import type { UsageLimits, UsageStats } from "./usage";
import type { BrowserInfo, McpServerInfo, PluginInfo, SavedPermission } from "./workspaceTools";

export type ConnectionStatus = "idle" | "starting" | "connected" | "reconnecting" | "error";

/** Runtime whitelists live next to the types so protocol guards cannot silently drift from them. */
export const UI_ERROR_KINDS = [
  "startFailed",
  "unauthorized",
  "noProvider",
  "connectionLost",
  "promptFailed",
  "noWorkspace",
  "untrustedWorkspace",
  "requestFailed",
] as const;

export const ACTION_IDS = [
  "reconnect",
  "showLogs",
  "openSettings",
  "install",
  "login",
  "setPassword",
  "openFolder",
  "trustWorkspace",
  "newSession",
  "retry",
] as const;

export type UiErrorKind = (typeof UI_ERROR_KINDS)[number];
export type ActionId = (typeof ACTION_IDS)[number];

/** Identifies the inline card a failed reply belongs to, so it can re-enable its buttons. */
export interface ReplyTarget {
  kind: "permission" | "form";
  id: string;
}

export interface UiError {
  kind: UiErrorKind;
  message: string;
  detail?: string;
  actions: ActionId[];
  /** Set when the error came from replying to an inline card (see webview/replyFeedback). */
  target?: ReplyTarget;
}

/**
 * A pending request from a session that is neither the open chat nor a tracked subagent — typically
 * a turn started in the TUI on the same server. The webview shows it in the attention panel; the
 * reply uses the `sessionID` already carried by the request, so no new protocol message is needed.
 */
export interface ExternalAttentionItem {
  sessionId: string;
  /** Session title when the picker knows it, so the card says which chat is waiting. */
  label?: string;
  permission?: PermissionRequest;
  question?: FormRequest;
}

/** How the session list is shown: a menu under the header, or a column beside the conversation. */
export const SESSION_LAYOUTS = ["menu", "side"] as const;
export type SessionLayout = (typeof SESSION_LAYOUTS)[number];

export interface SessionSummary {
  id: string;
  title: string;
  updated: number;
  busy: boolean;
  /** A background shell is still running; the turn is idle but the session will resume on completion. */
  waiting?: boolean;
  /** Kind of the live background job(s) behind `waiting` ("subagent", "shell", …; "other" when mixed). */
  waitingJob?: string;
  /** A permission request or a question is waiting for the user to answer. */
  needsInput: boolean;
  /** Last turn ended in a failure or was interrupted; derived from the session history. */
  error?: "failed" | "interrupted";
  /** Name of the workspace folder this session belongs to (shown in multi-root workspaces). */
  folder?: string;
  /** Total cost in US dollars reported by the server, when above zero. */
  cost?: number;
}

/** A `/btw` side question and its answer, shown under the conversation until dismissed. */
export interface AsideAnswer {
  id: string;
  sessionId: string;
  question: string;
  state: "loading" | "done" | "error";
  text?: string;
  /** US dollars, counted in the session's totals by the server. */
  cost?: number;
}

/** A row of the session list's archive view. */
export interface ArchivedSession {
  id: string;
  title: string;
  updated: number;
}

/** A reusable prompt that can be inserted into the composer with `$variable` placeholders. */
export interface PromptDefinition {
  id: string;
  title: string;
  description: string;
  text: string;
}

export interface ContextItem {
  id: string;
  kind: "file" | "selection";
  uri: string;
  label: string;
  detail?: string;
}

export interface Attachment {
  uri: string;
  name: string;
  /** OpenCode reads a folder as the list of what is in it. */
  kind: "file" | "selection" | "folder";
  detail?: string;
}

/** A file dragged into the chat from the OS or from another VS Code view. */
export interface DroppedFile {
  name: string;
  /** `file://` URI supplied by the drag source, when available. */
  uri?: string;
  /** Absolute local path supplied by Electron's `File.path`, when available. */
  path?: string;
  /** Base64 content, used only when the drag source exposes no path. */
  base64?: string;
  /** MIME type of the content, from the dropped `File.type`. */
  mime?: string;
}

export interface FolderInfo {
  uri: string;
  name: string;
}

/** A file icon resolved from the user's active VS Code file icon theme. */
export type FileIconData =
  | { kind: "svg"; src: string }
  | { kind: "font"; fontFamily: string; glyph: string; color?: string; size?: string };

/** A glyph font used by one or more resolved icons, ready to be registered in the webview. */
export interface FileIconFont {
  family: string;
  /** `data:font/woff;base64,...` */
  src: string;
  format: string;
  weight?: string;
  style?: string;
}

interface SessionPayload {
  id: string;
  title?: string;
  agent?: string;
  model?: ModelRef;
  busy: boolean;
  messages: SessionMessage[];
  permissions: PermissionRequest[];
  forms: FormRequest[];
  usage?: { cost: number; tokens: TokenUsage };
}

/**
 * Tail of a session after an event-stream resubscribe. Unlike `session`, it is merged into the existing
 * conversation instead of rebuilding it, so scroll position, staged attachments and the draft
 * survive a resync that found no changes (or only new messages).
 */
export interface SessionDelta {
  sessionId: string;
  messages: SessionMessage[];
  permissions?: PermissionRequest[];
  forms?: FormRequest[];
  usage?: SessionPayload["usage"];
  busy?: boolean;
  title?: string;
  agent?: string;
  model?: ModelRef;
}

/**
 * A child session spawned by the `subagent` tool of the session currently shown in the chat.
 * The host fetches its history once on discovery; live updates arrive as `subagentEvent` messages.
 */
export interface SubagentSnapshot {
  sessionId: string;
  parentId?: string;
  title?: string;
  agent?: string;
  messages: SessionMessage[];
  permissions: PermissionRequest[];
  forms: FormRequest[];
  busy: boolean;
}

/** Running background job from `experimental.job.updated`, kept out of the chat history. */
export interface PendingJob {
  id: string;
  sessionID: string;
  kind: string;
  status: string;
  title?: string;
  command?: string;
  description?: string;
  /** Child session of a background subagent job, used to open its conversation. */
  childSessionID?: string;
  started: number;
}

export type HostMessage =
  | {
      type: "init";
      strings: Strings;
      platform: "mac" | "windows" | "linux";
      folders: FolderInfo[];
      activeFolder?: string;
      issuesUrl?: string;
      /** Whether drag & drop of files into the chat is enabled (defaults to true). */
      dropzone?: boolean;
      /** Layout of the session list (defaults to the menu). */
      sessionLayout?: SessionLayout;
      /** Characters of tool output shown inline before the "show all" affordance. */
      toolOutputLimit?: number;
      /** Gather the steps of a finished turn in one line above its answer (defaults to true). */
      collapseFinishedTurns?: boolean;
    }
  | {
      type: "connection";
      status: ConnectionStatus;
      error?: UiError;
      version?: string;
      compatibility?: Compatibility;
      /** The user already dismissed the compatibility warning for this server version. */
      compatibilityDismissed?: boolean;
      /** Result of the runtime contract smoke test (which features the server really supports). */
      contract?: ContractReport;
      contractDismissed?: boolean;
    }
  | {
      type: "catalog";
      models: ModelInfo[];
      agents: AgentInfo[];
      /** Subagents offered for `#name` mentions; optional so older messages without them still render. */
      mentionAgents?: AgentInfo[];
      skills: SkillSuggestion[];
      /** Slash commands; optional so older hosts/messages without them still render. */
      commands?: CommandSuggestion[];
      selectedModel?: ModelRef;
      selectedAgent?: string;
    }
  | { type: "sessions"; items: SessionSummary[]; currentId?: string; hasMore?: boolean }
  /** Local activity for the usage panel; `data` is null when the server cannot report it. */
  | { type: "usageStats"; days: number; data: UsageStats | null }
  /** `null` lists could not be read from this server. */
  | {
      type: "toolsPanel";
      mcp: McpServerInfo[] | null;
      permissions: SavedPermission[] | null;
      plugins?: PluginInfo[] | null;
      browser?: BrowserInfo | null;
    }
  /** Open the Tools & permissions panel (from the view's title bar or the command palette). */
  | { type: "openTools" }
  /** An OpenCode config file changed on disk (`changed`), or the configuration was just reloaded. */
  | { type: "configChanged"; changed: boolean }
  /** A side question (`/btw`): answered from the session's context, never added to its history. */
  | { type: "aside"; aside: AsideAnswer }
  /** OpenCode Console limits; `data` is null when not signed in, `error` when they could not be read. */
  | { type: "usageLimits"; data: UsageLimits | null; error?: boolean }
  /** Archived sessions of the connected folder, newest first, for the session list's archive view. */
  | { type: "archivedSessions"; items: ArchivedSession[] }
  | { type: "session"; session: SessionPayload | null }
  | { type: "sessionDelta"; delta: SessionDelta }
  | { type: "event"; event: ServerEvent }
  /** Running jobs (shell/subagent/image/video/codemode), refreshed on every job event. */
  | { type: "jobs"; jobs: PendingJob[] }
  /** Initial history of a subagent's child session, so its view survives a reconnect. */
  | { type: "subagent"; snapshot: SubagentSnapshot }
  /** Live event belonging to a subagent's child session (not the one shown in the chat). */
  | { type: "subagentEvent"; sessionId: string; event: ServerEvent }
  /** Pending permissions/questions from other clients on the same server, keyed by request id. */
  | { type: "externalAttention"; items: ExternalAttentionItem[] }
  /**
   * The host saw `metadata.sessionID` on a tool call: link that exact card to the child session.
   * Sent as soon as the tool reports the id, so a card created after the snapshot still gets it.
   */
  | { type: "linkSubagent"; toolId: string; sessionId: string }
  | { type: "context"; items: ContextItem[] }
  /** Built-in and user-defined prompts, shown by `/` in the composer. */
  | { type: "promptCatalog"; items: PromptDefinition[] }
  /** Icons requested by the webview, keyed by the exact path it asked for. */
  | { type: "fileIcons"; icons: Record<string, FileIconData | null>; fonts: Record<string, FileIconFont>; reset?: boolean }
  | { type: "fileResults"; query: string; items: Attachment[] }
  | { type: "addAttachment"; item: Attachment }
  | { type: "changedFiles"; files: FileDiff[] }
  /** The server keeps reporting an undone change until the next turn: the panel leaves this patch out. */
  | { type: "fileUndone"; sessionId: string; file: string; patch: string }
  /** Prompts waiting in the server's inbox for the current session. */
  | { type: "inbox"; items: InboxItem[] }
  /** A session was forked from a turn and is now the open conversation. */
  | { type: "forked"; sessionId: string; title?: string }
  | { type: "autoApprove"; enabled: boolean }
  /** Dropzone setting changed at runtime; lets the webview rebind drag & drop listeners live. */
  | { type: "dropzone"; enabled: boolean }
  /** Session list layout changed at runtime, from the settings or from another chat view. */
  | { type: "sessionLayout"; layout: SessionLayout }
  /** Drafts restored from workspaceState on webview startup (vscode.setState alone dies on reload). */
  | { type: "drafts"; drafts: Record<string, string>; globalDraft?: string }
  /**
   * A prompt that could not be sent returns to the composer with its files. The composer only accepts
   * it while empty, so newer typing is never overwritten. `force` undoes that after
   * a successful retry: `sent` is the text that went out, so anything written since is kept.
   */
  | { type: "draftRestored"; sessionId?: string; text: string; force?: boolean; attachments?: Attachment[]; sent?: string }
  | { type: "focusInput" }
  /** After a reply (see shared/supportPrompt.ts) or on `/sponsor`: invite to star, review or sponsor the project. */
  | { type: "supportPrompt" }
  /** Scroll a message into view after a cross-session search jumped to it. */
  | { type: "revealMessage"; messageId: string; sessionId?: string }
  /** Editor context actions: fill the composer with an intent and attach the current selection. */
  /** `template`: a library prompt whose `$variables` the host fills when it is sent. */
  | { type: "prefillDraft"; sessionId?: string; text: string; attachments: Attachment[]; template?: boolean }
  /** A turn was rolled back; its prompt goes back into the composer so it can be edited and resent. */
  /** The prompt of the turn just rolled back, with the files it was sent with. */
  | { type: "reverted"; sessionId: string; text: string; attachments?: Attachment[] }
  /** Sent after a manual sync completes, so the header button can leave its busy state. */
  | { type: "synced" }
  | { type: "notice"; error: UiError };

export type WebviewMessage =
  | { type: "ready" }
  /**
   * `sessionId` addresses a different session than the open one: a subagent typed into from its
   * conversation modal. Omitted means the current chat, so existing callers are unchanged.
   */
  /** `resolveVariables`: the text came from a library prompt; fill its `$variables` before sending. */
  | {
      type: "send";
      text: string;
      attachments: Attachment[];
      context: ContextItem[];
      delivery?: "steer" | "queue";
      sessionId?: string;
      resolveVariables?: boolean;
    }
  | { type: "abort"; sessionId?: string }
  | { type: "compact" }
  /** Roll the conversation back to the turn opened by `messageID` and restore its prompt. */
  | { type: "revertTo"; sessionId: string; messageID: string; text: string }
  /** Copy the full history into a new sibling session and open it, keeping this one untouched. */
  | { type: "fork" }
  /** Drop the reply after this prompt (keeping files) and immediately resend the same prompt. */
  | {
      type: "regenerate";
      sessionId: string;
      messageID: string;
      text: string;
      attachments: Attachment[];
    }
  | { type: "newSession" }
  | { type: "selectSession"; id: string }
  | { type: "deleteSession"; id: string }
  | { type: "deleteAllSessions" }
  | { type: "renameSession"; id: string; title: string }
  /** Archive (`true`) or restore (`false`) a session; archived sessions leave the main list. */
  | { type: "archiveSession"; id: string; archived: boolean }
  | { type: "listArchivedSessions" }
  /** Switch the open session from the plan agent to build and ask it to carry out the plan. */
  | { type: "implementPlan" }
  /** Asks the agent to run the project's own checks on what it just changed. */
  | { type: "verifyChanges" }
  /** Ask for the OpenCode Console limits shown in the usage panel. */
  | { type: "usageLimits" }
  /** Ask for local activity over the last `days` days, for the usage panel. */
  | { type: "usageStats"; days: number }
  /** Ask for the MCP servers and saved permission rules shown in the Tools & permissions panel. */
  | { type: "toolsPanel" }
  | { type: "removeSavedPermission"; id: string }
  | { type: "setMcpConnected"; server: string; connected: boolean }
  /** Turn the headless browser on or off, for every folder. */
  | { type: "setBrowser"; enabled: boolean }
  /** Stop a running background job (subagent, shell, image or video generation). */
  | { type: "cancelJob"; id: string }
  /** Stop a running `!command`. */
  | { type: "stopShell"; id: string }
  /** Rebuild OpenCode's configuration (opencode.json, .opencode/, global config) without a restart. */
  | { type: "reloadConfig" }
  | { type: "checkPlugins" }
  | { type: "updatePlugins"; targets: string[] }
  | { type: "refreshSessions" }
  | { type: "loadMoreSessions" }
  /** Switch the session list between menu and side column; saved in the user's settings. */
  | { type: "setSessionLayout"; layout: SessionLayout }
  | { type: "setModel"; model: ModelRef }
  | { type: "setAgent"; agent: string }
  | { type: "setAutoApprove"; enabled: boolean }
  | { type: "saveDraft"; sessionId?: string; text: string }
  | { type: "permissionReply"; sessionId: string; requestId: string; decision: PermissionDecision }
  /** Switch a queued prompt between interrupt-and-send (`steer`) and wait-behind (`queue`). */
  | { type: "setInboxDelivery"; sessionId: string; inboxId: string; delivery: InboxDelivery }
  /** Drop a queued prompt from the server's inbox. */
  | { type: "cancelInbox"; sessionId: string; inboxId: string; edit?: boolean }
  | { type: "formReply"; sessionId: string; formId: string; answer: Record<string, FormValue> }
  | { type: "formCancel"; sessionId: string; formId: string }
  | { type: "searchFiles"; query: string }
  | { type: "usePrompt"; id: string }
  /** Lazily request theme icons for file paths the webview is about to render. */
  | { type: "fileIcons"; paths: string[] }
  | { type: "dropFiles"; files: DroppedFile[] }
  | { type: "pickFiles" }
  | { type: "openDiff"; file: string; patch: string; applied: boolean }
  /** Show all the patches of a turn in one read-only VS Code diff view (virtual documents only). */
  | { type: "openDiffs"; files: Array<{ file: string; patch: string }> }
  /** Take one file back to how it was before the session. Answered by `fileUndone` when it was done. */
  | { type: "undoFile"; sessionId: string; file: string; patch: string; status: FileDiff["status"] }
  | { type: "openFile"; path: string }
  /**
   * Opens a file reported by a tool step after the user clicks its name. Unlike `openFile`, it may
   * point outside the workspace: the click is the explicit consent the untrusted prose never gives.
   */
  | { type: "openToolFile"; path: string }
  /** Opens an inline attachment's on-disk copy; the host only accepts files it created itself. */
  | { type: "openAttachment"; uri: string }
  /** A picture a tool returned, as its `data:` address; `file` is where the browser saved it in full size. */
  | { type: "openImage"; src: string; file?: string }
  | { type: "openLink"; href: string }
  | { type: "copy"; text: string }
  /** Apply a code block from a reply; `path` is the nearest file reference, if any. */
  | { type: "applyCode"; text: string; path?: string }
  | { type: "action"; id: ActionId }
  | { type: "selectFolder"; uri: string }
  | { type: "refreshChanges" }
  /** Manual sync from the header: re-read the conversation from the server. */
  | { type: "sync" }
  /** Re-fetch a subagent's child history when its card is expanded without live data. */
  | { type: "refreshSubagent"; sessionId: string }
  | { type: "dismissCompatibility"; version: string }
  | { type: "dismissContract"; signature: string }
  /** The user's answer to the support prompt; links are resolved by the host, never sent from here. */
  /** `never`: "Don't ask again" was ticked when the dialog was answered. */
  | { type: "supportPrompt"; action: SupportPromptAction; never?: boolean }
  /** An unexpected error inside the webview: without this it only reaches the hidden developer tools. */
  | { type: "clientError"; message: string; stack?: string };

/**
 * Messages of the dedicated Connect panel. They are separate from the chat protocol: a different
 * bundle owns that webview, and credentials/OAuth codes must never be mixed with conversation data.
 */
export interface ConnectAttemptView {
  kind: "oauth" | "command";
  integrationID: string;
  integrationName: string;
  /** Kept so the host can look up the server-advertised command instead of trusting the webview. */
  methodID: string;
  methodLabel: string;
  attemptID: string;
  url?: string;
  instructions?: string;
  mode?: "auto" | "code";
  paste?: boolean;
  command?: string[];
}

export type ConnectHostMessage =
  | { type: "init"; strings: Strings; platform: "mac" | "windows" | "linux" }
  | { type: "integrations"; items: IntegrationInfo[]; credentials: CredentialSummary[] }
  | { type: "attempt"; attempt: ConnectAttemptView }
  | { type: "attemptStatus"; status: "pending" | "complete" | "failed" | "needs_auth" | "expired"; message?: string; url?: string }
  /** The attempt ended (completed, failed or cancelled): leave the code-entry screen. */
  | { type: "attemptClosed" }
  | { type: "notice"; kind: "success" | "error"; message: string }
  | { type: "busy"; busy: boolean };

export type ConnectWebviewMessage =
  | { type: "ready" }
  | { type: "refresh" }
  | { type: "connectKey"; integrationID: string; key: string; answer: Record<string, FormValue>; label?: string }
  | { type: "connectExternal"; integrationID: string; methodID: string; answer: Record<string, FormValue>; label?: string }
  | { type: "startOAuth"; integrationID: string; methodID: string; answer: Record<string, FormValue>; label?: string }
  | { type: "startCommand"; integrationID: string; methodID: string; label?: string }
  | { type: "completeOAuth"; code: string }
  /** Ask the host to poll now (device-code flows where the user acts in the browser). */
  | { type: "checkAttempt" }
  | { type: "cancelAttempt" }
  /** Runs the command advertised by the selected integration method, never a webview-supplied string. */
  | { type: "runCommand" }
  | { type: "activateCredential"; id: string }
  | { type: "renameCredential"; id: string; label: string }
  | { type: "deleteCredential"; id: string }
  | { type: "openLink"; href: string }
  | { type: "copy"; text: string };

/** Texts of the What's New / About panel, translated by the host (the panel has no `STRINGS` table of its own). */
export interface WhatsNewText {
  /** The extension's name, the page heading. */
  title: string;
  /** "Version 0.6.3", already formatted. */
  subtitle: string;
  tabWhatsNew: string;
  tabAbout: string;
  /** Intro of the What's New tab. */
  whatsNewIntro: string;
  latest: string;
  /** Badge of the releases newer than the version installed before the update. */
  newSinceUpdate: string;
  empty: string;
  fullChangelog: string;
  showOnUpdate: string;
  showOnUpdateHint: string;
  aboutDetails: string;
  aboutLinks: string;
  copyDetails: string;
  copied: string;
}

export type WhatsNewTab = "whatsNew" | "about";

/** The About tab, composed and translated by the host. */
export interface AboutInfo {
  description: string;
  /** Version, bundled OpenCode, editor, platform…; also what "Copy details" copies. */
  details: { label: string; value: string }[];
  links: { label: string; url: string }[];
  /** Sponsorship, review and star; `primary` marks the sponsorship button. */
  support: { title: string; text: string; actions: { label: string; url: string; primary?: boolean }[] };
  /** "Unofficial community project…". */
  notice: string;
  /** Webview URI of the extension icon. */
  icon?: string;
}

/** Messages of the What's New / About panel: release notes, version details and the "open after updates" toggle. */
export type WhatsNewHostMessage =
  | {
      type: "init";
      tab: WhatsNewTab;
      text: WhatsNewText;
      releases: ReleaseNotes[];
      /** The version that was installed before this update; releases newer than it are marked. */
      since?: string;
      changelogUrl?: string;
      showOnUpdate: boolean;
      about: AboutInfo;
    }
  /** `opencode.showWhatsNew` changed (from the panel or the Settings editor). */
  | { type: "showOnUpdate"; value: boolean };

export type WhatsNewWebviewMessage =
  | { type: "ready" }
  /** The user switched tab; the host restores it when the hidden panel is shown again. */
  | { type: "tab"; tab: WhatsNewTab }
  | { type: "setShowOnUpdate"; value: boolean }
  /** Copies the About details to the clipboard (composed by the host, not sent by the webview). */
  | { type: "copyAbout" }
  /** Opened in the browser only when it is http(s). */
  | { type: "openLink"; href: string };
