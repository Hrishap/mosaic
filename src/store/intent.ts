import { create } from "zustand";
import type { FileName } from "../apps/code/fixtures";
import type { SpaceId } from "../shell/fixtures";

// A one-off request to the window of one app in one workspace: show this item.
export type Intent = { space: SpaceId; app: "files"; id: string } | { space: SpaceId; app: "code"; file: FileName };

export const useIntent = create<{ intent: Intent | null; send(i: Intent): void; done(): void }>()((set) => ({
  intent: null,
  send: (intent) => set({ intent }),
  done: () => set({ intent: null }),
}));

// For an app body: applies a waiting or later intent addressed to it, once. Returns the unsubscribe.
export function takeIntent<A extends Intent["app"]>(app: A, space: SpaceId, apply: (i: Extract<Intent, { app: A }>) => void): () => void {
  const take = () => {
    const { intent, done } = useIntent.getState();
    if (intent?.app !== app || intent.space !== space) return;
    done();
    apply(intent as Extract<Intent, { app: A }>);
  };
  take();
  return useIntent.subscribe(take);
}
