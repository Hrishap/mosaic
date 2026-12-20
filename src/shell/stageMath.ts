export const STAGE_W = 1440
export const STAGE_H = 900
export const MIN_DESKTOP_W = 900

export const fitScale = (vw: number, vh: number) => Math.min(vw / STAGE_W, vh / STAGE_H)

// Wider-than-16:10 windows get a wider stage (more wallpaper and desk) instead of side bars.
export const stageWidth = (vw: number, scale: number) => Math.max(STAGE_W, Math.round(vw / scale))

export const centerOffset = (vw: number, vh: number, scale: number, w = STAGE_W) => ({
  left: (vw - w * scale) / 2,
  top: (vh - STAGE_H * scale) / 2,
})
