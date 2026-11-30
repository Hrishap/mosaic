import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BADGE_STATUSES, Badge, Button, CutCorner, Gate, Tab } from "./index";
import styles from "./Button.module.css";

describe("ui primitives", () => {
  it("Button is type=button, size 40 by default", () => {
    const html = renderToStaticMarkup(<Button>Go</Button>);
    expect(html).toContain('type="button"');
    expect(html).toContain(styles.s40);
    expect(renderToStaticMarkup(<Button size={32}>x</Button>)).toContain(styles.s32);
    expect(renderToStaticMarkup(<Button size={46}>x</Button>)).toContain(styles.s46);
  });
  it("Badge renders exactly the status word", () => {
    for (const s of BADGE_STATUSES) {
      expect(renderToStaticMarkup(<Badge status={s} />)).toMatch(new RegExp(`>${s}</span>$`));
    }
  });
  it("Tab is a selected tab when active", () => {
    const html = renderToStaticMarkup(<Tab label="Notes" active onSelect={() => {}} />);
    expect(html).toContain('role="tab"');
    expect(html).toContain('aria-selected="true"');
    expect(renderToStaticMarkup(<Tab label="n" active={false} onSelect={() => {}} />)).toContain('aria-selected="false"');
  });
  it("Gate is a separator with default label", () => {
    const html = renderToStaticMarkup(<Gate />);
    expect(html).toContain('role="separator"');
    expect(html).toContain("Your approval");
  });
  it("CutCorner renders the element it is given", () => {
    expect(renderToStaticMarkup(<CutCorner size="m" as="section">x</CutCorner>)).toMatch(/^<section/);
  });
  it("css has no hex colours and no non-zero radius", () => {
    const dir = __dirname;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".css"))) {
      const css = readFileSync(join(dir, f), "utf8");
      expect(css, f).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
      for (const m of css.matchAll(/border-radius\s*:\s*([^;]+);/g)) expect(m[1].trim(), f).toBe("0");
    }
  });
});
