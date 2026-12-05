import { focusWindow } from "../../shell/Spine";
import { useIntent } from "../../store/intent";
import { useShell } from "../../store/shell";
import type { Target } from "./engine";

// Opens what a result points at in the current workspace; opening closes the layer.
export function openResult(t: Target) {
  const st = useShell.getState();
  if ("spaces" in t) return st.setLayer("spaces");
  const app = "reveal" in t ? "files" : t.app;
  const { send } = useIntent.getState();
  if ("reveal" in t) send({ space: st.current, app: "files", id: t.reveal });
  else if (t.codeFile) send({ space: st.current, app: "code", file: t.codeFile });
  st.open(app);
  focusWindow(app);
}
