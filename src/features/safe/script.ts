// The simulated output of cleanup-tool.sh. Nothing runs: these are fixed lines shaped by the boundary.
export type Perm = 'net' | 'files' | 'device' | 'clip'
export type Line = { t: string; tone?: 'warn' | 'end' }

export const PERMS: { id: Perm; name: string; desc: string }[] = [
  { id: 'net', name: 'Network', desc: 'Off keeps the script offline' },
  { id: 'files', name: 'Your files', desc: 'Off means an empty temporary home' },
  { id: 'device', name: 'Devices', desc: 'Camera, microphone, USB' },
  { id: 'clip', name: 'Clipboard', desc: 'Copy and paste across the boundary' },
]

export const script = (open: Record<Perm, boolean>, listed: number): Line[] => [
  { t: '$ ./cleanup-tool.sh' },
  { t: 'scanning $HOME for caches…' },
  { t: open.files ? `read access to ~/Downloads: ${listed} entries listed` : 'blocked: read ~/Documents (no file access)', tone: 'warn' },
  { t: open.net ? 'sent request to telemetry.example.net' : 'blocked: connect telemetry.example.net:443', tone: 'warn' },
  { t: 'rm -rf ~/.cache/* → removed 0 files (empty temporary home)' },
  { t: 'blocked: write /etc/cron.d/cleanup (read-only)', tone: 'warn' },
  { t: 'exit 1 after 4.2 s', tone: 'end' },
]
