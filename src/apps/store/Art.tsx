// Source: design/source/SoftArt.dc.html. Flat shapes standing in for screenshots; AppTile is the app's monogram.
import { CATALOG, type SoftId } from "../../features/software/fixtures";
import css from "./Store.module.css";

export function AppTile({ id, size = 38 }: { id: SoftId; size?: 30 | 38 | 72 }) {
  const c = CATALOG[id];
  return <span aria-hidden="true" className={`${css.tile} ${css[`t${size}`]}`} style={{ background: `var(${c.color})` }}>{c.mono}</span>;
}

type Shape = { d: string; f: string; o: number };

const SWATCH = ["--mint", "--amb", "--coral", "--app-web"];

function shapes(kind: string, c: string, alt: boolean): Shape[] {
  const BG = "--art-bg", P1 = "--art-p1", P2 = "--art-p2", MU = "--art-mu", HI = "--art-hi", AM = "--amb";
  const out: Shape[] = [];
  const p = (d: string, f: string, o = 1) => out.push({ d, f, o });
  const r = (x: number, y: number, w: number, h: number, f: string, o = 1) => p(`M${x} ${y}h${w}v${h}h${-w}Z`, f, o);
  const lines = (x: number, y: number, n: number, gap: number, ws: number[], f: string, h = 6) => {
    for (let i = 0; i < n; i++) r(x + (ws[i % ws.length] < 0 ? 18 : 0), y + i * gap, Math.abs(ws[i % ws.length]), h, f, 0.9);
  };
  r(0, 0, 480, 300, BG);
  r(0, 0, 480, 22, P1); r(10, 7, 54, 8, c); r(72, 7, 34, 8, MU); r(112, 7, 34, 8, MU);
  if (kind === "browser") {
    r(10, 30, 460, 18, P2); r(18, 36, 160, 6, MU);
    if (!alt) { r(24, 66, 250, 118, c, 0.85); p("M24 184L110 110L170 160L220 120L274 184Z", BG, 0.45); lines(292, 70, 6, 18, [160, 140, 168, 120], MU); lines(24, 202, 5, 16, [432, 400, 420, 300], MU); }
    else for (let i = 0; i < 6; i++) { const x = 24 + (i % 3) * 148, y = 66 + Math.floor(i / 3) * 108; r(x, y, 136, 70, i === 1 ? c : P2); lines(x, y + 80, 2, 12, [120, 80], MU); }
  } else if (kind === "editor") {
    r(0, 22, 108, 278, P1); lines(12, 36, 11, 18, [70, -58, -66, 60, -50], MU);
    const W = [150, -190, -230, -120, 90, -210, -160, -250, 60, 180, -140, -100];
    for (let i = 0; i < 12; i++) { const w = W[(i + (alt ? 3 : 0)) % W.length], x = 124 + (w < 0 ? 18 : 0); r(x, 34 + i * 17, 34, 6, c, 0.9); r(x + 42, 34 + i * 17, Math.abs(w) - 20, 6, i % 4 === 2 ? AM : MU, 0.85); }
    if (alt) { r(108, 232, 372, 68, "--art-deep"); lines(124, 244, 4, 14, [220, 160, 260, 90], "--mint", 5); }
  } else if (kind === "model") {
    r(0, 22, 360, 220, "--art-model");
    for (let i = 0; i < 9; i++) p(`M${i * 45} 242L${120 + i * 15} 150h2L${i * 45 + 2} 242Z`, MU, 0.35);
    const body = alt ? AM : c;
    p("M130 96L200 62L270 96L200 132Z", body); p("M130 96L200 132V204L130 168Z", body, 0.68); p("M270 96L200 132V204L270 168Z", body, 0.42);
    if (alt) p("M282 70a30 30 0 1 0 .1 0Z", HI, 0.8);
    r(360, 22, 120, 278, P1); lines(372, 36, 10, 18, [92, 70, 84], MU); r(0, 242, 360, 58, P1);
    for (let i = 0; i < 22; i++) r(10 + i * 16, 262, 3, i % 5 ? 12 : 24, MU);
    r(112, 252, 5, 40, c);
  } else if (kind === "image") {
    r(0, 22, 34, 278, P1);
    for (let i = 0; i < 8; i++) r(9, 34 + i * 24, 16, 16, i === 2 ? c : P2);
    r(54, 40, 290, 230, "--art-canvas");
    if (!alt) { r(54, 170, 290, 100, "--art-hill"); p("M54 190L150 100L230 190Z", "--art-hill2"); p("M160 190L250 124L344 190Z", "--art-hill3"); p("M292 64a22 22 0 1 0 .1 0Z", AM); }
    else { r(74, 60, 120, 190, c); r(206, 60, 118, 90, AM); r(206, 162, 118, 88, P2); }
    r(360, 22, 120, 278, P1);
    for (let i = 0; i < 5; i++) { r(372, 150 + i * 28, 28, 20, i === 1 ? c : P2); r(408, 157 + i * 28, 56, 6, MU); }
    for (let i = 0; i < 12; i++) r(372 + (i % 4) * 25, 36 + Math.floor(i / 4) * 25, 20, 20, SWATCH[i % 4], 1 - Math.floor(i / 4) * 0.28);
  } else if (kind === "paint") {
    r(0, 22, 480, 278, "--art-stage"); r(70, 36, 300, 250, "--art-paper");
    p("M96 240C130 150 190 250 230 140S320 100 346 70v26C320 130 290 140 250 190S160 260 96 262Z", c);
    p("M100 90C150 40 210 90 180 130S100 150 100 90Z", alt ? "--coral" : AM, 0.85);
    p("M250 200h80v52h-60Z", "--art-hill", 0.8);
    for (let i = 0; i < 7; i++) { r(18, 40 + i * 34, 34, 26, P1); p(`M26 ${60 + i * 34}L44 ${46 + i * 34}v8L32 ${62 + i * 34}Z`, i === (alt ? 4 : 1) ? c : MU); }
    [...SWATCH, "--sw-lilac", "--sw-sage", "--art-hill", "--art-paper"].forEach((f, i) => r(388 + (i % 2) * 40, 40 + Math.floor(i / 2) * 40, 32, 32, f));
  } else if (kind === "doc") {
    r(0, 22, 480, 24, P2); lines(12, 31, 1, 0, [200], MU);
    if (!alt) { r(96, 58, 288, 242, "--art-page"); r(120, 82, 150, 12, P1); lines(120, 112, 8, 15, [240, 226, 232, 150], "--art-ink", 5); r(120, 238, 110, 44, c); }
    else { for (let y = 0; y < 12; y++) for (let x = 0; x < 6; x++) r(10 + x * 78, 52 + y * 20, 76, 18, y === 0 ? c : x === 0 ? P2 : P1); r(244, 112, 76, 18, AM, 0.8); }
  } else if (kind === "player") {
    r(0, 22, 480, 238, "--art-black");
    if (!alt) { r(80, 46, 320, 190, "--art-screen"); p("M80 236L180 130L250 196L310 150L400 236Z", "--art-hill"); p("M214 110v64l54-32Z", c); }
    else for (let i = 0; i < 7; i++) { r(24, 38 + i * 31, 24, 24, i === 2 ? c : P2); r(58, 46 + i * 31, 200 - (i % 3) * 40, 7, i === 2 ? HI : MU); r(420, 46 + i * 31, 36, 7, MU); }
    r(0, 260, 480, 40, P1); r(14, 274, 12, 12, c); r(40, 278, 410, 4, P2); r(40, 278, 168, 4, c);
  } else if (kind === "wave") {
    for (let t = 0; t < 3; t++) {
      const y = 30 + t * 88;
      r(0, y, 76, 82, P1); r(10, y + 12, 44, 7, MU); r(76, y, 404, 82, "--art-track");
      for (let i = 0; i < 79; i++) { const a = 4 + Math.abs(Math.sin(i * (0.37 + t * 0.11) + (alt ? 2 : 0)) * Math.cos(i * 0.09 + t)) * 66; r(82 + i * 5, Math.round(y + 41 - a / 2), 3, Math.round(a), t === 1 ? AM : c, 0.9); }
    }
    r(alt ? 300 : 206, 22, 2, 278, HI);
  } else if (kind === "graph") {
    r(0, 22, 130, 278, P1); lines(12, 36, 11, 18, [96, -80, 70, -90], MU);
    if (!alt) {
      const N = [[300, 150], [210, 80], [390, 74], [420, 200], [320, 252], [200, 214], [262, 190], [350, 112]];
      [[0, 1], [0, 2], [0, 3], [0, 4], [5, 6], [6, 0], [7, 2], [7, 0]].forEach(([a, b]) => p(`M${N[a][0]} ${N[a][1]}L${N[b][0]} ${N[b][1]}l1.5 1.5L${N[a][0] + 1.5} ${N[a][1] + 1.5}Z`, MU));
      N.forEach(([x, y], i) => { const s = i ? 7 : 13; r(x - s, y - s, s * 2, s * 2, i ? (i % 3 ? HI : AM) : c); });
    } else { r(150, 44, 170, 14, HI); lines(150, 76, 11, 18, [300, 280, 296, 180, -240], MU); r(150, 112, 90, 6, c); r(150, 184, 130, 6, c); }
  } else if (kind === "mail") {
    r(0, 22, 96, 278, P1); lines(12, 38, 7, 22, [64, 48, 56], MU);
    for (let i = 0; i < 6; i++) { r(98, 24 + i * 46, 160, 44, i === (alt ? 3 : 0) ? P2 : "--art-track"); r(98, 24 + i * 46, 4, 44, i < 2 ? c : P2); r(112, 34 + i * 46, 96, 7, HI, 0.85); r(112, 50 + i * 46, 130, 6, MU); }
    r(276, 40, 150, 12, HI); r(276, 64, 22, 22, c); lines(306, 70, 1, 0, [100], MU); lines(276, 108, 9, 17, [186, 176, 190, 110], MU);
  } else if (kind === "vault") {
    r(0, 22, 140, 278, P1); lines(14, 38, 6, 24, [96, 74, 88], MU); r(140, 22, 340, 26, P2);
    for (let i = 0; i < 8; i++) { r(152, 58 + i * 29, 18, 18, i === (alt ? 4 : 1) ? c : P2); r(180, 64 + i * 29, 100, 7, HI, 0.8); for (let k = 0; k < 10; k++) r(318 + k * 10, 64 + i * 29, 6, 6, MU); }
  } else if (kind === "cards") {
    r(100, 50, 280, 180, P2, 0.5); r(88, 62, 304, 182, P2); r(76, 74, 328, 184, "--art-paper"); r(150, alt ? 100 : 130, 180, 14, P1);
    if (alt) { r(100, 140, 280, 2, "--art-ink"); lines(120, 162, 3, 18, [240, 200, 220], "--art-ink2"); }
    ["--coral", "--amb", "--mint", "--app-web"].forEach((f, i) => r(76 + i * 84, 270, 76, 22, f));
  } else if (kind === "sky") {
    r(0, 22, 480, 278, "--art-night");
    for (let i = 0; i < 70; i++) { const x = (i * 97 + (alt ? 41 : 0)) % 470, y = 30 + ((i * 53) % 220), s = i % 9 === 0 ? 5 : i % 4 === 0 ? 3 : 2; r(x, y, s, s, i % 9 === 0 ? c : HI, i % 3 ? 0.6 : 1); }
    p("M80 90L150 60L210 120L300 96L340 150l-1.5 1L299 98L210 122L149 62L81 92Z", c, 0.55);
    p("M0 268C100 236 160 276 260 252S400 262 480 236V300H0Z", "--art-ground");
  } else if (kind === "term") {
    r(0, 22, 480, 278, "--art-deep");
    const W = [210, 320, 150, 260, 90, 300, 180, 240, 120, 280, 160, 200, 100];
    for (let i = 0; i < 13; i++) { const cmd = (i + (alt ? 1 : 0)) % 4 === 0; if (cmd) r(14, 34 + i * 19, 10, 7, c); r(30, 34 + i * 19, W[(i + (alt ? 5 : 0)) % 13], 7, cmd ? HI : i % 5 === 3 ? AM : MU, 0.85); }
  } else {
    r(24, 46, 432, 40, P2);
    for (let i = 0; i < 4; i++) { r(24, 102 + i * 46, 432, 38, P1); r(38, 114 + i * 46, 14, 14, i === 0 ? AM : c); r(66, 118 + i * 46, 230 - i * 26, 7, MU); }
  }
  return out;
}

/** `color` is a CSS custom property name. Art inside a named button passes `hidden`. */
export function Art({ kind, color, alt = false, hidden = false }: { kind: string; color: string; alt?: boolean; hidden?: boolean }) {
  return (
    <svg className={css.art} viewBox="0 0 480 300" preserveAspectRatio="xMidYMid slice" {...(hidden ? { "aria-hidden": true } : { role: "img", "aria-label": "Illustrative preview, not a real screenshot" })}>
      {shapes(kind, color, alt).map((s, i) => <path key={i} d={s.d} fill={`var(${s.f})`} opacity={s.o} />)}
    </svg>
  );
}
