import { describe, expect, it, vi } from "vitest";
import { attachDesktopKeys, type KeyDispatch } from "./keys";

// Node environment: a tiny fake root and fake events stand in for the DOM.
type Fake = { inside: boolean; editable: boolean; dialog?: boolean };
const target = ({ inside, editable, dialog }: Fake) => ({
  inside,
  closest: (sel: string) => ((editable && /input|textarea/.test(sel)) || (dialog && sel === "[role=dialog]") ? {} : null),
});
function setup(layers: Partial<ReturnType<KeyDispatch["layers"]>> = {}) {
  let handler: (e: unknown) => void = () => {};
  const root = {
    addEventListener: vi.fn((_t: string, h: (e: unknown) => void) => (handler = h)),
    removeEventListener: vi.fn(),
    contains: (t: { inside: boolean }) => t.inside,
  };
  const state = { menu: false, panel: false, toast: false, dragging: false, layer: false, ...layers };
  const d: KeyDispatch = {
    layers: () => state,
    closeMenu: vi.fn(() => (state.menu = false)),
    closePanel: vi.fn(() => (state.panel = false)),
    closeToast: vi.fn(() => (state.toast = false)),
    closeLayer: vi.fn(() => (state.layer = false)),
    openWindowMenu: vi.fn(),
    toggleSearch: vi.fn(),
    toggleCommand: vi.fn(),
    enabled: vi.fn(() => true),
    lock: vi.fn(),
    notify: vi.fn(),
    quick: vi.fn(),
    modes: vi.fn(),
  };
  const off = attachDesktopKeys(root as unknown as HTMLElement, d);
  const press = (key: string, t: Fake = { inside: true, editable: false }, extra: object = {}) => {
    const e = { key, target: target(t), defaultPrevented: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), ...extra };
    handler(e);
    return e;
  };
  return { root, d, press, off };
}

describe("attachDesktopKeys", () => {
  it("Esc closes one layer per press: menu, then panel, then toast", () => {
    const { d, press } = setup({ menu: true, panel: true, toast: true });
    press("Escape");
    expect([d.closeMenu, d.closePanel, d.closeToast].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 0, 0]);
    press("Escape");
    expect([d.closeMenu, d.closePanel, d.closeToast].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1, 0]);
    press("Escape");
    expect([d.closeMenu, d.closePanel, d.closeToast].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1, 1]);
  });
  it("Esc with nothing open does nothing and is not prevented", () => {
    const { press } = setup();
    expect(press("Escape").preventDefault).not.toHaveBeenCalled();
  });
  it("Esc during a drag is left to the window", () => {
    const { d, press } = setup({ menu: true, dragging: true });
    press("Escape");
    expect(d.closeMenu).not.toHaveBeenCalled();
  });
  it("Menu key and Shift+F10 open window options only", () => {
    const { d, press } = setup();
    expect(press("ContextMenu").preventDefault).toHaveBeenCalled();
    press("F10", undefined, { shiftKey: true });
    press("F10");
    expect(d.openWindowMenu).toHaveBeenCalledTimes(2);
  });
  it("Ctrl K toggles Search and prevents the browser default, also with a layer open", () => {
    const { d, press } = setup({ layer: true });
    expect(press("k", undefined, { ctrlKey: true }).preventDefault).toHaveBeenCalled();
    expect(press("K", { inside: true, editable: true, dialog: true }, { ctrlKey: true }).preventDefault).toHaveBeenCalled();
    expect(d.toggleSearch).toHaveBeenCalledTimes(2);
  });
  it("Ctrl Space toggles MOSAIC AI under the same rules as Ctrl K", () => {
    const { d, press } = setup();
    expect(press(" ", undefined, { ctrlKey: true }).preventDefault).toHaveBeenCalled();
    press(" ", { inside: true, editable: true, dialog: true }, { ctrlKey: true });
    press(" ", { inside: true, editable: true }, { ctrlKey: true });
    press(" ", undefined, { ctrlKey: true, shiftKey: true });
    press(" ", undefined, { ctrlKey: true, repeat: true });
    expect(d.toggleCommand).toHaveBeenCalledTimes(2);
  });
  it("leaves every other Ctrl, Alt and Meta key alone, and Ctrl K to a window's text field or outside the stage", () => {
    const { d, press } = setup({ menu: true });
    const cases: [string, Fake | undefined, object][] = [
      ["j", undefined, { ctrlKey: true }],
      ["k", undefined, { metaKey: true }],
      ["k", undefined, { ctrlKey: true, altKey: true }],
      ["k", undefined, { ctrlKey: true, shiftKey: true }],
      ["Escape", undefined, { ctrlKey: true }],
      ["k", { inside: true, editable: true }, { ctrlKey: true }], // Terminal, Notes
      ["k", { inside: false, editable: false }, { ctrlKey: true }],
    ];
    for (const [key, t, extra] of cases) expect(press(key, t, extra).preventDefault).not.toHaveBeenCalled();
    expect(d.toggleSearch).not.toHaveBeenCalled();
    expect(d.closeMenu).not.toHaveBeenCalled();
    expect(d.openWindowMenu).not.toHaveBeenCalled();
  });
  it("ignores events from an input outside the root", () => {
    const { d, press } = setup({ menu: true });
    const e = press("Escape", { inside: false, editable: true });
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(d.closeMenu).not.toHaveBeenCalled();
  });
  it("ignores a textarea inside the root (Notes), Esc and Shift+F10 alike", () => {
    const { d, press } = setup({ menu: true, toast: true });
    const ta = { inside: true, editable: true };
    expect(press("Escape", ta).preventDefault).not.toHaveBeenCalled();
    expect(press("ContextMenu", ta).preventDefault).not.toHaveBeenCalled();
    expect(d.closeMenu).not.toHaveBeenCalled();
    expect(d.closeToast).not.toHaveBeenCalled();
    expect(d.openWindowMenu).not.toHaveBeenCalled();
  });
  it("with a layer open: Esc closes a menu above it, then the layer; other desktop keys do nothing", () => {
    const { d, press } = setup({ menu: true, layer: true, toast: true });
    expect(press("ContextMenu").preventDefault).toHaveBeenCalled(); // no native menu either
    press("F10", undefined, { shiftKey: true });
    expect(d.openWindowMenu).not.toHaveBeenCalled();
    press("Escape");
    expect(d.closeMenu).toHaveBeenCalledTimes(1);
    expect(d.closeLayer).not.toHaveBeenCalled();
    press("Escape");
    expect(d.closeLayer).toHaveBeenCalledTimes(1);
    expect(d.closeToast).not.toHaveBeenCalled();
  });
  it("cleanup removes the same listener it added", () => {
    const { root, off } = setup();
    off();
    expect(root.removeEventListener).toHaveBeenCalledWith("keydown", root.addEventListener.mock.calls[0][1]);
  });
});

describe("session gate and lock key", () => {
  it("nothing reaches the desktop while it is not the active phase", () => {
    const { d, press } = setup({ menu: true });
    (d.enabled as ReturnType<typeof vi.fn>).mockReturnValue(false);
    press("Escape");
    press("k", undefined, { ctrlKey: true });
    press("l", undefined, { ctrlKey: true, altKey: true });
    expect(d.closeMenu).not.toHaveBeenCalled();
    expect(d.toggleSearch).not.toHaveBeenCalled();
    expect(d.lock).not.toHaveBeenCalled();
  });
  it("Ctrl Alt L locks once, even while typing, and Alt alone still does nothing", () => {
    const { d, press } = setup();
    expect(press("l", { inside: true, editable: true }, { ctrlKey: true, altKey: true }).preventDefault).toHaveBeenCalled();
    press("l", undefined, { ctrlKey: true, altKey: true, repeat: true });
    press("l", undefined, { altKey: true });
    press("l", undefined, { ctrlKey: true, altKey: true, shiftKey: true });
    expect(d.lock).toHaveBeenCalledTimes(1);
  });
});

describe("panel keys", () => {
  it("Ctrl Alt N and Ctrl Alt Q open the panels once, also while typing, and not without Ctrl", () => {
    const { d, press } = setup();
    expect(press("n", { inside: true, editable: true }, { ctrlKey: true, altKey: true }).preventDefault).toHaveBeenCalled();
    press("q", undefined, { ctrlKey: true, altKey: true });
    press("n", undefined, { ctrlKey: true, altKey: true, repeat: true });
    press("q", undefined, { altKey: true });
    expect(d.notify).toHaveBeenCalledTimes(1);
    expect(d.quick).toHaveBeenCalledTimes(1);
  });
  it("Ctrl Alt M opens the mode switcher once, also while typing", () => {
    const { d, press } = setup();
    expect(press("m", { inside: true, editable: true }, { ctrlKey: true, altKey: true }).preventDefault).toHaveBeenCalled();
    press("m", undefined, { ctrlKey: true, altKey: true, repeat: true });
    press("m", undefined, { altKey: true });
    expect(d.modes).toHaveBeenCalledTimes(1);
  });
  it("are ignored while a session screen covers the desktop", () => {
    const { d, press } = setup();
    (d.enabled as ReturnType<typeof vi.fn>).mockReturnValue(false);
    press("n", undefined, { ctrlKey: true, altKey: true });
    expect(d.notify).not.toHaveBeenCalled();
  });
});
