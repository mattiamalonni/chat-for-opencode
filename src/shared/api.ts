// Subset of the OpenCode v2 HTTP API used by the extension.
// Shapes checked against the bundled OpenAPI snapshot — see docs/API_NOTES.md.

export interface ModelRef {
  id: string;
  providerID: string;
  variant?: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface StructuredError {
  type: string;
  message: string;
  status?: number;
}

export interface SessionInfo {
  id: string;
  parentID?: string;
  projectID: string;
  agent?: string;
  model?: ModelRef;
  cost: number;
  tokens: TokenUsage;
  outcome?: "succeeded" | "failed" | "interrupted";
  time: { created: number; updated: number; busy?: number; idle?: number; archived?: number };
  title?: string;
  location: { directory: string };
  permissions?: { action: string; resource: string; effect: "allow" | "deny" | "ask" }[];
}

export interface FileAttachment {
  uri: string;
  name?: string;
  description?: string;
}

export type ToolContent = { type: "text"; text: string } | { type: "file"; uri: string; mime: string; name?: string | null };

export type ToolState =
  | { status: "streaming"; input: string }
  | { status: "running"; input: Record<string, unknown>; metadata?: Record<string, unknown> }
  | { status: "completed"; input: Record<string, unknown>; content: ToolContent[]; metadata?: Record<string, unknown> }
  | {
      status: "error";
      input: Record<string, unknown>;
      error: StructuredError;
      content?: ToolContent[];
      metadata?: Record<string, unknown>;
    };

export type AssistantContent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string; time?: { created: number; completed?: number } }
  | { type: "tool"; id: string; name: string; state: ToolState; time?: { created: number; completed?: number } };

interface MessageBase {
  id: string;
  time: { created: number; completed?: number };
  metadata?: Record<string, unknown>;
}

export interface UserMessage extends MessageBase {
  type: "user";
  text: string;
  files?: PromptFile[];
}

/** A file as the server keeps it: its bytes, and where they came from unless they were sent inline. */
export interface PromptFile {
  uri?: string;
  name?: string;
  source?: { type: string; uri?: string };
  data?: string;
  mime?: string;
}

export interface AssistantMessage extends MessageBase {
  type: "assistant";
  agent: string;
  model: ModelRef;
  content: AssistantContent[];
  finish?: string;
  error?: StructuredError;
  /** Set while the server waits to try the step again. */
  retry?: { attempt: number; error?: StructuredError };
  /** Paths the step changed, by whatever means: a shell command reports none in its metadata. */
  files?: string[];
  cost?: number;
  tokens?: TokenUsage;
}

export interface IdleMessage extends MessageBase {
  type: "idle";
  outcome: "succeeded" | "failed" | "interrupted";
  error?: StructuredError;
}

/**
 * Types of `OtherMessage` in the OpenAPI snapshot, as a value so the adapter can narrow raw
 * wire strings at runtime instead of asserting an unknown string into the union.
 */
export const OTHER_MESSAGE_TYPES = [
  "synthetic",
  "system",
  "skill",
  "shell",
  "agent-switched",
  "model-switched",
  "location-switched",
  "compaction",
] as const;

export type OtherMessageType = (typeof OTHER_MESSAGE_TYPES)[number];

export interface OtherMessage extends MessageBase {
  type: OtherMessageType;
  text?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  agent?: string;
  model?: ModelRef;
  command?: string;
  name?: string;
  /** How a `shell` command or a `compaction` stands (`running`, `exited`, `completed`, `failed`, …). */
  status?: string;
  /** Why a `compaction` failed. */
  error?: StructuredError;
  shellID?: string;
  exit?: number | string;
  /** What a finished `shell` command printed. */
  output?: { output: string };
}

export type SessionMessage = UserMessage | AssistantMessage | IdleMessage | OtherMessage;

export interface FileDiff {
  file: string;
  patch: string;
  additions: number;
  deletions: number;
  status: "added" | "deleted" | "modified";
}

/** How an inbox item will be delivered when the agent loop picks it up (OpenCode 2.4.0). */
export type InboxDelivery = "steer" | "queue";

/** A pending item of `GET /api/session/{id}/inbox` — a prompt not delivered yet. */
export interface InboxItem {
  id: string;
  sessionID: string;
  time: { created: number };
  type: "user" | "synthetic" | "compaction" | "move";
  delivery: InboxDelivery;
  payload: { text?: string; description?: string; [key: string]: unknown };
}

/**
 * OpenCode's fork plugin admits a synthetic notice with `resume: false` into the new session's
 * inbox. It is meant for the model, never leaves the inbox and must not look like a queued prompt.
 */
export function isForkNotice(item: InboxItem): boolean {
  return item.type === "synthetic" && (item.id.startsWith("msg_fork_notice_") || item.payload.description === "Fork notice");
}

export interface PermissionRequest {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  save?: string[];
  metadata?: { files?: FileDiff[]; [key: string]: unknown };
  source?: { type: "tool"; messageID: string; id: string };
  message?: string;
}

export type PermissionDecision = "once" | "always" | "reject";

export interface FormOption {
  value: string;
  label: string;
  description?: string;
}

export interface FormWhen {
  key: string;
  op: "eq" | "neq";
  value: string | number | boolean;
}

export interface FormField {
  key: string;
  type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external";
  title?: string;
  description?: string;
  required?: boolean;
  hidden?: boolean;
  options?: FormOption[];
  custom?: boolean;
  placeholder?: string;
  default?: unknown;
  url?: string;
  minimum?: number | "Infinity" | "-Infinity" | "NaN";
  maximum?: number | "Infinity" | "-Infinity" | "NaN";
  when?: FormWhen[];
}

/** Integration methods returned by `GET /api/integration`, used by the Connect panel. */
export type IntegrationMethodType = "oauth" | "command" | "key" | "external" | "env";

export interface IntegrationMethod {
  /** Key and env methods have no id; the other methods need it to start a connection. */
  id?: string;
  type: IntegrationMethodType;
  label?: string;
  form?: FormField[];
  command?: string[];
  names?: string[];
}

export interface ConnectionInfo {
  type: "credential" | "env";
  id?: string;
  name?: string;
  label?: string;
  method?: string;
  status?: { status: string; message: string; url?: string };
}

export interface IntegrationInfo {
  id: string;
  name: string;
  methods: IntegrationMethod[];
  connections: ConnectionInfo[];
  metadata?: Record<string, unknown>;
}

/** OAuth/command attempt returned when a connection starts (never contains a secret). */
export interface ConnectAttempt {
  attemptID: string;
  url?: string;
  instructions?: string;
  mode?: "auto" | "code";
  paste?: boolean;
  command?: string[];
}

export interface AttemptStatus {
  status: "pending" | "complete" | "failed" | "needs_auth" | "expired";
  message?: string;
  url?: string;
}

/**
 * Safe projection of a stored credential. `GET /api/credential` also returns the secret value;
 * the host must strip it before posting anything to a webview.
 */
export interface CredentialSummary {
  id: string;
  integrationID: string;
  label: string;
  active: boolean;
  type: "key" | "oauth" | "external";
}

export interface FormRequest {
  id: string;
  sessionID: string;
  title: string;
  metadata?: Record<string, unknown>;
  fields: FormField[];
}

export type FormValue = string | number | boolean | string[];

export interface ModelInfo {
  id: string;
  modelID: string;
  providerID: string;
  name: string;
  family?: string;
  type?: string;
  enabled: boolean;
  status?: string;
  variants: { id: string }[];
  capabilities?: { tools: boolean; input: string[]; output: string[] };
  limit?: { context: number; input?: number; output: number };
  /** Every price the server lists for it is zero. */
  free?: boolean;
}

export interface AgentInfo {
  id: string;
  name: string;
  description?: string;
  mode: "subagent" | "primary" | "all";
  hidden: boolean;
  color?: string;
  model?: ModelRef;
}

export interface SkillInfo {
  id: string;
  name: string;
  description?: string;
  autoinvoke?: boolean;
  path: string;
  content: string;
}

export type SkillSuggestion = Pick<SkillInfo, "id" | "name" | "description">;

/** Slash command exposed by GET /api/command (no `id`, only a name). */
export interface CommandInfo {
  name: string;
  description?: string;
}

export type CommandSuggestion = Pick<CommandInfo, "name" | "description">;

export interface ServerInfo {
  version: string;
  pid: number;
  urls: string[];
}

export interface ServerEvent {
  id?: string;
  type: string;
  created?: number;
  location?: { directory: string };
  data: unknown;
}
