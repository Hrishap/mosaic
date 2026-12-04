import { GIT_STATUS, LS, REPORT, REPORT_FIXED } from "./fixtures";

export const NOT_AVAILABLE = "simulated terminal: command not available";

// Pure lookup table: input is only compared, never executed or parsed further.
export function runCommand(input: string, fixed = false): { out: string[]; clear?: boolean } {
  const cmd = input.trim().replace(/\s+/g, " ");
  if (!cmd) return { out: [] };
  if (cmd === "clear") return { out: [], clear: true };
  if (cmd === "npm test") return { out: fixed ? REPORT_FIXED : REPORT };
  if (cmd === "ls") return { out: LS };
  if (cmd === "git status") return { out: GIT_STATUS };
  return { out: [NOT_AVAILABLE] };
}
