import { hintFor } from "../../features/modes/engine";
import { useModes } from "../../features/modes/store";
import { Button } from "../../ui/Button";
import css from "./Modes.module.css";

const TRIGGERS: [string, string][] = [["Opening the DevPulse workspace", "Developer"], ["Opening the Thesis workspace", "Study"], ["Opening the Demo reel workspace", "Creator"], ["A calendar meeting about to start", "Meeting"]];

// Source: design/source/ModeSuggest.dc.html. An offer is a small card; nothing is ever applied by itself.
export function Suggest() {
  const m = useModes();
  const now = m.hinted;
  return (
    <div className={css.scroll}>
      <h2 className={css.title}>Suggestions <span className={css.sim}>Simulated</span></h2>
      <p className={css.mu}>MOSAIC can offer a mode. It never switches on its own, and every offer says why it appeared.</p>
      <button type="button" role="switch" aria-checked={m.suggest.on} className={css.toggle} onClick={() => m.setSuggest(!m.suggest.on)}>
        <span className={css.track} data-on={m.suggest.on}><span className={css.knob} /></span>
        <span><span className={css.strong}>Offer mode suggestions: {m.suggest.on ? "On" : "Off"}</span><span className={css.mu}>{m.suggest.on ? "On. Offers appear as a small card you can ignore." : "Off. No mode will be offered."}</span></span>
      </button>
      <div className={css.sugCols}>
        <div>
          <h3 className={css.h3}>What can prompt an offer</h3>
          {TRIGGERS.map(([a, b]) => <div key={a} className={css.trig}><span>{a}</span><span className={css.strong}>{b}</span></div>)}
          <p className={css.mu}>Only these four events are used. Offers wait quietly while Focus is on.</p>
          <Button className={css.gap} onClick={() => m.simMeeting()}>Simulate a meeting starting soon</Button>
        </div>
        <div>
          <h3 className={css.h3}>Waiting now</h3>
          {now ? (
            <div className={css.waiting}><div className={css.strong}>{now.title}</div><p className={css.mu}>{now.why}</p><Button size={32} onClick={() => m.hintPreview()}>Preview {m.list.find((x) => x.id === now.mode)?.name}</Button></div>
          ) : <p className={css.mu}>Nothing is waiting.</p>}
          <h3 className={`${css.h3} ${css.gap}`}>You asked not to be offered</h3>
          {m.suggest.never.map((k) => <div key={k} className={css.never}><span className={css.grow}>{hintFor(k)?.title ?? k}</span><Button size={32} aria-label={`Allow again: ${hintFor(k)?.title ?? k}`} onClick={() => m.restoreHint(k)}>Allow again</Button></div>)}
          {!m.suggest.never.length && <p className={css.mu}>Nothing is blocked.</p>}
        </div>
      </div>
    </div>
  );
}
