export const STAGE_W = 1440
export const STAGE_H = 900
export const MIN_DESKTOP_W = 900

export const fitScale = (vw: number, vh: number) => Math.min(vw / STAGE_W, vh / STAGE_H)

export const centerOffset = (vw: number, vh: number, scale: number) => ({
  left: (vw - STAGE_W * scale) / 2,
  top: (vh - STAGE_H * scale) / 2,
})
