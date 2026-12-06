import type { AppId } from './types'

// Windows the AI never sees: no chip, no drop target, no "Ask MOSAIC AI" menu item.
export const AI_BLIND: AppId[] = ['settings', 'safe']

// Source: design/source/Desktop.dc.html apps(). `color` is a CSS custom property name, never hex.
export const APPS: Record<
  AppId,
  { name: string; color: string; glyph: string; title: string; w: number; h: number }
> = {
  code: { name: 'Code', color: '--mint', glyph: 'M7 12L12 17L7 22V18L8.500 17L7 16ZM14 20H24V23H14Z', title: 'devpulse — pulse.ts', w: 756, h: 604 },
  web: { name: 'Browser', color: '--app-web', glyph: 'M6 10H26V14H6ZM6 17H15V25H6ZM18 17H26V25H18Z', title: 'localhost:5173', w: 760, h: 520 },
  term: { name: 'Terminal', color: '--app-term', glyph: 'M6 11L13 17L6 23V19L8.500 17L6 15ZM15 21H25V24H15Z', title: '~/Projects/devpulse', w: 520, h: 350 },
  files: { name: 'Files', color: '--app-files', glyph: 'M6 11H14L17 14H26V24H6Z', title: 'Home', w: 760, h: 500 },
  notes: { name: 'Notes', color: '--app-notes', glyph: 'M8 10H24V13H8ZM8 16H24V19H8ZM8 22H18V25H8Z', title: 'standup-2026-11-27.md', w: 560, h: 520 },
  pdf: { name: 'Reader', color: '--coral', glyph: 'M9 9H19L24 14V25H9ZM12 16V18H21V16ZM12 20V22H21V20Z', title: 'pulse-v2-design.pdf', w: 700, h: 760 },
  ledger: { name: 'History', color: '--app-ledger', glyph: 'M8 8H12V26H8ZM15 10H25V14H15ZM15 20H22V24H15Z', title: 'actions MOSAIC manages', w: 1040, h: 700 },
  settings: { name: 'Settings', color: '--app-settings', glyph: 'M6 11H18V9H22V11H26V14H22V16H18V14H6ZM6 20H10V18H14V20H26V23H14V25H10V23H6Z', title: 'system preferences', w: 940, h: 680 },
  safe: { name: 'Safe Space', color: '--amb', glyph: 'M7 7H13V10H10V13H7ZM19 7H25V13H22V10H19ZM7 19H10V22H13V25H7ZM22 19H25V25H19V22H22ZM13 13H19V19H13Z', title: 'isolated · temporary', w: 1080, h: 740 },
}
