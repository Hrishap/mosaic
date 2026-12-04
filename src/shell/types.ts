export type AppId = 'code' | 'web' | 'term' | 'files' | 'notes' | 'pdf' | 'ledger'

export type Rect = { x: number; y: number; w: number; h: number }

export type Win = Rect & {
  app: AppId
  z: number
  min: boolean
  max: boolean
  group: string | null
}
