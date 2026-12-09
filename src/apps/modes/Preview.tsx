import type { CSSProperties } from 'react'
import { APPS } from '../../shell/apps'
import type { AppId } from '../../shell/types'
import type { Pv } from '../../features/modes/preview'
import css from './Preview.module.css'

const pct = (n: number) => `${n.toFixed(2)}%`
const colorOf = (app: string) => (Object.hasOwn(APPS, app) ? APPS[app as AppId].color : '--app-settings')

// A drawing, not a form: the label says what it shows. `mini` drops the names (switcher thumbnails).
export function Preview({ pv, mini = false }: { pv: Pv; mini?: boolean }) {
  return (
    <div role="img" aria-label={pv.label} className={css.pv}>
      <div className={css.rail}>
        <span className={css.logo} />
        {pv.tray.map((a, i) => <span key={`${a}${i}`} className={css.dot} style={{ background: `var(${colorOf(a)})` }} />)}
      </div>
      <div className={css.field}>
        {pv.wins.map((w, i) => (
          <div key={i} className={css.win} style={{ left: pct(w.x), top: pct(w.y), width: pct(w.w), height: pct(w.h), zIndex: w.z }}>
            {!mini && <div className={css.tab} data-ok={w.ok} data-top={w.top}>{w.name}</div>}
            <div className={css.body} data-ok={w.ok} style={w.ok ? ({ '--edge': `var(${colorOf(w.app)})` } as CSSProperties) : undefined}>
              {w.bars.map((b, j) => <span key={j} className={css.bar} data-c={b.c} style={{ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) }} />)}
            </div>
          </div>
        ))}
      </div>
      {pv.empty && !mini && <div className={css.none}>No windows are arranged</div>}
      {pv.flags && !mini && <div className={css.flags}>{pv.flags}</div>}
    </div>
  )
}
