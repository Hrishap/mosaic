import type { ComponentType } from 'react'
import CodeApp from '../apps/code/App'
import FilesApp from "../apps/files/App";
import BrowserApp from "../apps/browser/App"
import NotesApp from '../apps/notes/App'
import TerminalApp from '../apps/terminal/App'
import type { AppId } from './types'

// Source: design/source/Desktop.dc.html apps(). `color` is a CSS custom property name, never hex.
export const APPS: Record<
  AppId,
  { name: string; color: string; glyph: string; title: string; w: number; h: number }
> = {
  code: { name: 'Code', color: '--mint', glyph: 'M7 12L12 17L7 22V18L8.500 17L7 16ZM14 20H24V23H14Z', title: 'devpulse — pulse.ts', w: 756, h: 604 },
  web: { name: 'Browser', color: '--fn', glyph: 'M6 10H26V14H6ZM6 17H15V25H6ZM18 17H26V25H18Z', title: 'localhost:5173', w: 760, h: 520 },
  term: { name: 'Terminal', color: '--app-term', glyph: 'M6 11L13 17L6 23V19L8.500 17L6 15ZM15 21H25V24H15Z', title: '~/Projects/devpulse', w: 520, h: 350 },
  files: { name: 'Files', color: '--app-files', glyph: 'M6 11H14L17 14H26V24H6Z', title: 'Home', w: 760, h: 500 },
  notes: { name: 'Notes', color: '--app-notes', glyph: 'M8 10H24V13H8ZM8 16H24V19H8ZM8 22H18V25H8Z', title: 'standup-2026-11-27.md', w: 560, h: 520 },
  pdf: { name: 'Reader', color: '--coral', glyph: 'M9 9H19L24 14V25H9ZM12 16V18H21V16ZM12 20V22H21V20Z', title: 'pulse-v2-design.pdf', w: 700, h: 760 },
}

// Window content per app. Apps not built yet fall back to the placeholder; each app run adds one line here.
export const APP_BODY: Partial<Record<AppId, ComponentType>> = {
  code: CodeApp,
  web: BrowserApp,
  files: FilesApp,
  notes: NotesApp,
  term: TerminalApp,
};

export function AppBody({ app }: { app: AppId }) {
  const Body = APP_BODY[app];
  if (Body) return <Body />;
  return <p style={{ padding: "var(--space-5)", color: "var(--tx)" }}>{APPS[app].name} content arrives in a later task. Simulated prototype.</p>;
}
