/** Storage keys shared by the controller and the webview command handler. */
export const PASSWORD_KEY = (endpoint: string) => `opencode.password:${endpoint}`;
export const SESSION_KEY = (folder: string) => `opencode.session:${folder}`;
export const COMPAT_DISMISSED_KEY = "opencode.compatibilityDismissedFor";
export const CONTRACT_DISMISSED_KEY = "opencode.contractDismissedFor";
/** The user said yes to the headless browser: its setting alone does not turn it on. */
export const BROWSER_CONSENT_KEY = "opencode.headlessBrowserAllowed";
/** Extension version seen at the last activation, to open "What's New" once after an update. */
export const WHATS_NEW_SEEN_KEY = "opencode.whatsNewSeen";
export const DRAFTS_KEY = (folder: string) => `opencode.drafts:${folder}`;
/** When the chat last invited to support the project; see shared/supportPrompt.ts. */
export const SUPPORT_PROMPT_KEY = "opencode.supportPrompt";
