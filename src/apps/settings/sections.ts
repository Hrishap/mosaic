export type SettingsSection = 'appearance' | 'windows' | 'memory' | 'ai' | 'modes' | 'devices' | 'software' | 'notify' | 'session'

// Source: design/source/AppSettings.dc.html, in its order. hint: the category list; title and lede: the page.
export const SECTIONS: { id: SettingsSection; name: string; hint: string; title: string; lede: string }[] = [
  { id: 'appearance', name: 'Appearance', hint: 'Theme, wallpaper', title: 'Appearance', lede: 'Changes apply to the whole desktop immediately.' },
  { id: 'windows', name: 'Windows', hint: 'Snapping, layouts', title: 'Windows', lede: 'How windows move, snap and come back.' },
  { id: 'memory', name: 'Memory and index', hint: 'What search may read', title: 'Memory and index', lede: 'MOSAIC reads only what you grant. The index stays on this computer.' },
  { id: 'ai', name: 'AI and permissions', hint: 'Models, approvals', title: 'AI and permissions', lede: 'The model proposes. Changes happen only after you approve them.' },
  { id: 'modes', name: 'Modes', hint: 'What changes and when', title: 'Modes', lede: 'A mode is a visible list of changes. Nothing else changes.' },
  { id: 'devices', name: 'Network and devices', hint: 'Wi-Fi, Device Bridge', title: 'Network and devices', lede: 'Device Bridge sends only what you choose, one item at a time.' },
  { id: 'software', name: 'Software', hint: 'Sources, permissions', title: 'Software', lede: 'Applications are managed in Software Center. Package operations in this prototype are simulated.' },
  { id: 'notify', name: 'Notifications', hint: 'Banners, focus, lock screen', title: 'Notifications', lede: 'Managed in one place and shared with Notification Center and Quick Settings.' },
  { id: 'session', name: 'Users and startup', hint: 'Lock, sign out, reset', title: 'Users and startup', lede: 'Sign-in here is a demonstration, not operating system security.' },
]
