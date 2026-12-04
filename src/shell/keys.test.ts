import { describe, expect, it, vi } from "vitest";
import { attachDesktopKeys, type KeyDispatch } from "./keys";

// Node environment: a tiny fake root and fake events stand in for the DOM.
type Fake = { inside: boolean; editable: boolean };
const target = ({ inside, editable }: Fake) => ({
  inside,
  closest: (sel: string) => (editable && /input|textarea/.test(sel) ? {} : null),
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
  it("ignores Ctrl K and every other key, without preventDefault", () => {
    const { d, press } = setup({ menu: true });
    const e = press("k", undefined, { ctrlKey: true });
    expect(e.preventDefault).not.toHaveBeenCalled();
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
