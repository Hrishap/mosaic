import { GIT_STATUS, GIT_STATUS_FIXED, LS, REPORT, REPORT_FIXED } from "./fixtures";

export const NOT_AVAILABLE = "simulated terminal: command not available";

// Pure lookup table: input is only compared, never executed or parsed further.
export function runCommand(input: string, fixed = false): { out: string[]; clear?: boolean; passed?: boolean } {
  const cmd = input.trim().replace(/\s+/g, " ");
  if (!cmd) return { out: [] };
  if (cmd === "clear") return { out: [], clear: true };
  if (cmd === "npm test") return fixed ? { out: REPORT_FIXED, passed: true } : { out: REPORT };
  if (cmd === "ls") return { out: LS };
  if (cmd === "git status") return { out: fixed ? GIT_STATUS_FIXED : GIT_STATUS };
  return { out: [NOT_AVAILABLE] };
}
