import { describe, expect, it } from 'vitest'
import { centerOffset, fitScale, stageWidth } from './stageMath'

describe('stage geometry', () => {
  it('fits by the tighter axis, both ways', () => {
    expect(fitScale(1440, 900)).toBe(1)
    expect(fitScale(720, 900)).toBe(0.5)
    expect(fitScale(2880, 1800)).toBe(2)
    expect(fitScale(2000, 900)).toBe(1)
    expect(fitScale(1440, 450)).toBe(0.5)
  })
  it('centres the scaled stage', () => {
    expect(centerOffset(1440, 900, 1)).toEqual({ left: 0, top: 0 })
    expect(centerOffset(2000, 900, 1)).toEqual({ left: 280, top: 0 })
    expect(centerOffset(1440, 1000, 1)).toEqual({ left: 0, top: 50 })
    expect(centerOffset(720, 450, 0.5)).toEqual({ left: 0, top: 0 })
  })
})

describe('stageWidth', () => {
  it('widens the stage on wide windows and never shrinks below the design width', () => {
    expect(stageWidth(1920, fitScale(1920, 1080))).toBe(1600)
    expect(stageWidth(1440, 1)).toBe(1440)
    expect(stageWidth(1000, fitScale(1000, 700))).toBe(1440)
  })
})
