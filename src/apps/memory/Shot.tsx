// Source: design/source/MemShot.dc.html. Drawn sample screenshots; no image file is read.
import type { ReactNode } from "react";
import css from "./Memory.module.css";

export function Shot({ kind }: { kind: string }) {
  const svg = (label: string, body: ReactNode) => (
    <svg className={css.shot} width="100%" height="100%" viewBox="0 0 520 320" role="img" aria-label={`Screenshot: ${label}`}>{body}</svg>
  );
  if (kind === "login2")
    return svg("earlier sign in screen, one centred column with two buttons", <>
      <path className={css.cPaper} d="M10 10H510V310H10Z" />
      <path className={css.cPage} d="M140 88H380V120H140ZM140 134H380V166H140Z" />
      <path className={css.cDark} d="M140 188H380V222H140ZM140 234H380V268H140ZM143 237V265H377V237Z" fillRule="evenodd" />
      <g className={css.cLabel} fontSize="12"><text x="152" y="109">Email</text><text x="152" y="155">Password</text></g>
      <g textAnchor="middle" fontSize="13" fontWeight="600">
        <text className={css.cDark} x="260" y="64" fontSize="25">Sign in</text>
        <text className={css.cPage} x="260" y="210">Sign in</text>
        <text className={css.cDark} x="260" y="256">Sign in with key</text>
      </g>
    </>);
  if (kind === "dash")
    return svg("dashboard with a wide chart and side panels", <>
      <path className={css.cDark} d="M10 10H510V310H10Z" />
      <path className={css.cStage} d="M30 66H340V290H30Z" />
      <path className={css.cPanel} d="M356 66H490V170H356ZM356 186H490V290H356Z" />
      <path className={css.cMint} d="M48 250L100 210L150 226L205 160L260 178L322 108V274H48Z" opacity=".8" />
      <g className={css.cPage}><text x="30" y="46" fontSize="17" fontWeight="700">Overview</text><text x="48" y="90" fontSize="12">Throughput</text><text x="372" y="92" fontSize="12">Errors</text></g>
    </>);
  if (kind === "lag")
    return svg("chart of replica lag for follower 2", <>
      <path className={css.cPage} d="M10 10H510V310H10Z" />
      <text className={css.cDark} x="32" y="50" fontSize="17" fontWeight="700">Replica lag (ms) · follower-2</text>
      <path className={css.cDark} d="M32 272H488V276H32Z" />
      <path className={css.cBar} d="M50 272V240H86V272ZM106 272V226H142V272ZM162 272V190H198V272ZM218 272V104H254V272ZM274 272V150H310V272ZM330 272V214H366V272ZM386 272V236H422V272ZM442 272V248H478V272Z" />
    </>);
  return svg("sign in to DevPulse, brand panel beside the form", <>
    <path className={css.cPage} d="M10 10H510V310H10Z" />
    <path className={css.cDark} d="M10 10H180V310H10Z" />
    <path className={css.cMint} d="M34 44H60V62H34ZM64 44H72V76H64ZM34 66H60V76H34ZM212 218H478V256H212Z" />
    <text className={css.cDark} x="212" y="76" fontSize="23" fontWeight="700">Sign in to DevPulse</text>
    <path className={css.cPaper} d="M212 104H478V138H212ZM212 158H478V192H212Z" />
    <g className={css.cLabel} fontSize="12"><text x="224" y="126">Work email</text><text x="224" y="180">Password</text></g>
    <text className={css.cDark} x="345" y="242" textAnchor="middle" fontSize="14" fontWeight="600">Continue</text>
  </>);
}
