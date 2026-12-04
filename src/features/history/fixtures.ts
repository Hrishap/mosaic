import type { Entry } from './engine'

// Source: Desktop.dc.html seed entries (~308-313). Sample content: none carries undo data.
export const seedEntries = (): Entry[] => [
  { id: 'AH-0424', time: '14:12', cat: 'Workspace', title: 'Saved snapshot “Current”', detail: 'DevPulse · 4 windows', before: 'Snapshot from 11:40', after: 'Snapshot from 14:12', can: true, why: 'Undo brings back the 11:40 snapshot. No files change.', undone: false },
  { id: 'AH-0423', time: '13:55', cat: 'AI', title: 'Ran project test script', detail: '46 passed, 2 failed', before: 'Tests not run', after: 'Report written to coverage/', can: false, why: 'A script that has run cannot be taken back. MOSAIC cannot know every effect it had.', undone: false },
  { id: 'AH-0421', time: '13:48', cat: 'File', title: 'Renamed standup note', detail: '~/Notes', before: '~/Notes/untitled.md', after: '~/Notes/standup-2026-11-27.md', can: true, why: 'Undo restores the old name while the file is unchanged.', undone: false },
  { id: 'AH-0417', time: '11:05', cat: 'AI', title: 'Sent selected text to cloud model', detail: '412 words from auth-sketch.md', before: 'Text stayed on this computer', after: 'Provider received 412 words', can: false, why: 'Data that has left this computer cannot be recalled.', undone: false },
  { id: 'AH-0412', time: '09:56', cat: 'Workspace', title: 'Restored DevPulse, 1 item missing', detail: 'USB drive “ASSETS” was not connected', before: 'Empty desktop', after: '6 of 7 items restored', can: true, why: 'Undo closes the restored windows. Files are not touched.', undone: false },
]
