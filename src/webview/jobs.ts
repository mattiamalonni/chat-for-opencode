import type { StringKey } from "../shared/strings";

/** Label for a running background job, by its server-side kind. */
export function jobKey(kind: string): StringKey {
  switch (kind) {
    case "shell":
      return "jobShell";
    case "subagent":
      return "jobSubagent";
    case "image":
      return "jobImage";
    case "video":
      return "jobVideo";
    case "codemode":
      return "jobCodemode";
    default:
      return "jobOther";
  }
}
