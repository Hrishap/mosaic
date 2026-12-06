// Data for the session screens. Profile accents are the person's choice of identity colour, kept as data.
export const ACCENTS: [string, string][] = [['#9CC3D4', 'Sky'], ['#C7BDE2', 'Lilac'], ['#E0A090', 'Clay'], ['#D3C7A5', 'Sand'], ['#A9CF9E', 'Moss']]
export const SHAPES: [import('./engine').Profile['shape'], string][] = [['cut', 'Cut corner'], ['step', 'Stepped'], ['slant', 'Slanted']]
export const FOLDERS: [string, string][] = [['~/Projects', 'Code and project files'], ['~/Documents', 'Documents and PDFs'], ['~/Notes', 'Text notes'], ['~/Downloads', 'Recently downloaded files'], ['~/Pictures/Screenshots', 'Text inside screenshots'], ['~/.ssh', 'Keys. Protected and never indexed']]
export const IDEAS: { name: string; desc: string; more: string; d: string }[] = [
  { name: 'Workspaces that remember your tasks', desc: 'Return to a project with its windows and notes in place.', more: 'Snapshots save layout and context. Anything unavailable is named when you restore.', d: 'M2 3H14V12H2ZM16 3H22V17H16ZM2 14H8V21H2ZM10 14H14V19H22V21H10Z' },
  { name: 'AI that helps you operate your computer', desc: 'It shows a plan and waits before changing anything.', more: 'Plans list what will be read and changed. Models cannot grant themselves permission.', d: 'M3 3H21V9H9V21H3ZM12 12H21V21H12Z' },
  { name: 'A desktop you control', desc: 'Arrange windows your way. Undo supported actions.', more: 'Action History marks clearly what can and cannot be undone.', d: 'M2 3H13V21H2ZM15 3H22V11H15ZM15 13H22V21H15Z' },
  { name: 'Local-first privacy', desc: 'Nothing is indexed until you choose it.', more: 'No screen recording. Cloud sharing needs your consent.', d: 'M3 3H9V6H6V9H3ZM15 3H21V9H18V6H15ZM3 15H6V18H9V21H3ZM18 15H21V21H15V18H18ZM9 9H15V15H9Z' },
]
export const AI_MODES: { id: 'local' | 'cloud' | 'off'; name: string; desc: string; leaves: string }[] = [
  { id: 'local', name: 'Local-first AI', desc: 'A model on this computer answers. You are asked before anything changes.', leaves: 'Leaves this computer: nothing from MOSAIC AI. Needs a local model to be installed later.' },
  { id: 'cloud', name: 'Cloud AI with approval', desc: 'A provider you choose answers. MOSAIC shows what will be sent and waits for you, every time.', leaves: 'Leaves this computer: only what you approve. Sent data cannot be recalled.' },
  { id: 'off', name: 'AI disabled', desc: 'No AI requests. Search, workspaces and applications keep working.', leaves: 'Leaves this computer: nothing from MOSAIC AI.' },
]
export const PROVIDERS = {
  local: [['ollama', 'Ollama', 'Runs models on this computer', 'Not installed'], ['llamacpp', 'llama.cpp', 'Runs models on this computer', 'Not installed'], ['later', 'Decide later', 'No runtime chosen', 'Not set up']],
  cloud: [['anthropic', 'Claude', 'by Anthropic', 'Not connected'], ['openai', 'OpenAI', 'by OpenAI', 'Not connected'], ['google', 'Gemini', 'by Google', 'Not connected']],
} as const
export const PROVIDER_NAME: Record<string, string> = { ollama: 'Ollama', llamacpp: 'llama.cpp', later: 'decide later', anthropic: 'Claude (Anthropic)', openai: 'OpenAI', google: 'Gemini (Google)' }
export const AI_NAME = { local: 'Local-first AI', cloud: 'Cloud AI with approval', off: 'AI disabled' }
export const WALL_NAME = { space: 'follows the space', dev: 'teal blocks', study: 'ochre blocks', reel: 'clay blocks' }
export const KEY_NAME = { us: 'English (US)', in: 'English (India)', uk: 'English (UK)', dvorak: 'Dvorak' }
export const PREVIEW_NAME = { hidden: 'Hidden', names: 'App names only', full: 'Full preview' }
// The accounts on the sign-in screen besides the person's own.
export const OTHERS = [
  { id: 'studio', name: 'Studio', hint: 'Needs attention', accent: '#D3C7A5', shape: 'step' as const, sub: 'studio · home on USB drive “ASSETS”' },
  { id: 'guest', name: 'Guest', hint: 'Temporary session', accent: '#8EA1AD', shape: 'slant' as const, sub: 'nothing is kept' },
]
