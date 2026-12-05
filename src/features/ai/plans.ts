// Source: design/source/LayerCommand.dc.html plans(). Scripted: no model writes these.
import { pathOf, type FilesState } from '../../apps/files/filesEngine'

export type TaskId = 'prepare' | 'organize' | 'fixtest'
export type Step = { id: string; kind: 'read' | 'change'; title: string; detail: string; reversible: boolean }
export type Plan = { task: TaskId; query: string; title: string; note: string; steps: Step[] }

export const DESTINATIONS: Record<string, string> = { f4: 'design', f5: 'docs', f6: 'finance', f7: 'meetings' }
export const moveDetail = (fs: FilesState, id: string) => `~/Downloads → ${pathOf(fs, DESTINATIONS[id])}/`
const COUNT = ['one', 'two', 'three', 'four']

const read = (id: string, title: string, detail: string): Step => ({ id, kind: 'read', title, detail, reversible: false })
const change = (id: string, title: string, detail: string, reversible: boolean): Step => ({ id, kind: 'change', title, detail, reversible })
const runTests = (id: string) => change(id, 'Run the project tests', 'npm test · runs project code. Cannot be undone.', false)

// Null when there is nothing left to do.
export function planFor(task: TaskId, fs: FilesState, fixed: boolean): Plan | null {
  if (task === 'prepare')
    return {
      task,
      query: 'Prepare my DevPulse workspace',
      title: 'Get DevPulse ready for the 15:00 review',
      note: `Found: DevPulse snapshot from 14:12, two related files, a ${fixed ? '' : 'failing '}test script.`,
      steps: [
        read('snapshot', 'Read the workspace snapshot and today’s note', '~/Notes/standup-2026-11-27.md'),
        read('open', 'Open pulse.ts and pulse.test.ts', '~/Projects/devpulse/src/api · tests'),
        change('layout', 'Apply the Build layout', 'Editor left, browser and terminal stacked right. Reversible.', true),
        runTests('tests'),
      ],
    }
  if (task === 'organize') {
    const steps = Object.keys(DESTINATIONS)
      .filter((id) => fs.nodes[id]?.parent === 'downloads')
      .map((id) => change(id, `Move ${fs.nodes[id].name}`, moveDetail(fs, id), true))
    if (!steps.length) return null
    return {
      task,
      query: 'Organize my Downloads folder',
      title: steps.length === 1 ? 'Move one file to where its kind already lives' : `Move ${COUNT[steps.length - 1]} files to where their kind already lives`,
      note: 'cleanup-tool.sh and the Node archive stay where they are.',
      steps,
    }
  }
  if (fixed) return null
  return {
    task,
    query: 'Fix the failing pulse test',
    title: 'Update the test to the v2 path',
    note: 'Only pulse.test.ts changes. pulse.ts already calls /v2.',
    steps: [
      read('read', 'Read pulse.test.ts and pulse.ts', '~/Projects/devpulse · tests/pulse.test.ts · src/api/pulse.ts'),
      change('edit', 'Edit line 18 of pulse.test.ts', "'/v1/repos/r1/pulse' → '/v2/repos/r1/pulse' · reversible", true),
      runTests('tests'),
    ],
  }
}
