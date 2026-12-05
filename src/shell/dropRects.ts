import { MAX_FRAME } from './engine'
import { SPACE_IDS, type SpaceId } from './fixtures'
import type { Rect } from './types'

const W = 236
const H = 64
const GAP = 12

export type DropId = SpaceId | 'ai'

// Desktop coordinates: a centred row, 118 px above the bottom (Desktop.dc.html line 183). Drawn and hit-tested from here.
export function dropRects(current: SpaceId): (Rect & { id: DropId })[] {
  const ids: DropId[] = [...SPACE_IDS.filter((id) => id !== current), 'ai']
  const left = (MAX_FRAME.w - ids.length * W - (ids.length - 1) * GAP) / 2
  return ids.map((id, i) => ({ id, x: left + i * (W + GAP), y: MAX_FRAME.h - 118 - H, w: W, h: H }))
}

export const dropTargetAt = (current: SpaceId, px: number, py: number): DropId | null =>
  dropRects(current).find((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h)?.id ?? null
