export type AppId = 'code' | 'web' | 'term' | 'files' | 'notes' | 'pdf' | 'ledger' | 'settings' | 'safe'

export type Rect = { x: number; y: number; w: number; h: number }

export type Win = Rect & {
  uid: number // the React key: it travels with the window, so a move never remounts it
  app: AppId
  z: number
  min: boolean
  max: boolean
  group: string | null
}
