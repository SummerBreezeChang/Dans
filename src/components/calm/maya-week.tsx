import { useEffect, useState } from 'react';
import { getMayaChange, saveMayaChange } from '@/lib/maya.functions';

type Week = Awaited<ReturnType<typeof getMayaChange>>;

/** Maya leaves out what she does not need this week, or asks for a quiet week. */
export function MayaWeekChange() {
  const [week, setWeek] = useState<Week>();
  const [off, setOff] = useState<string[]>([]);
  const [done, setDone] = useState<'changed' | 'none'>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { getMayaChange().then(w => { setWeek(w); setOff(w.items.filter(i => !i.on).map(i => i.id)); }).catch(() => setFailed(true)); }, []);

  const send = async (answer: 'changed' | 'none') => {
    setBusy(true); setFailed(false);
    try {
      const r = await saveMayaChange({ data: { answer, skipped: off } });
      if (r.ok) setDone(answer); else setFailed(true);
    } catch { setFailed(true); }
    setBusy(false);
  };

  if (!week) return <div className="c-join"><p className="c-body" role="status">{failed ? "That didn't load. Try again." : 'Opening your week.'}</p></div>;

  if (done) return (
    <div className="c-join">
      <div className="c-join-top">
        <span className="c-eyebrow">{week.week}</span>
        <h1 className="c-title c-title-big">{done === 'none' ? 'A quiet week.' : 'Your week is set.'}</h1>
        <p className="c-body text-pretty">{done === 'none' ? 'Nobody will be asked to come. Dans checks with you again next Monday.' : 'The people who need to know have been told. Next week goes back to usual.'}</p>
      </div>
      <div className="c-join-end"><button className="c-link c-center" onClick={() => setDone(undefined)}>Change it again</button></div>
    </div>
  );

  return (
    <div className="c-join">
      <div className="c-join-top">
        <span className="c-eyebrow">{week.week}</span>
        <h1 className="c-title c-title-big">Change this week</h1>
        <p className="c-body text-pretty">Tap to leave one out. Next week goes back to usual.</p>
        <ul className="c-people">
          {week.items.map(i => {
            const skipped = off.includes(i.id);
            return (
              <li key={i.id}>
                <button type="button" className="c-person c-tap !flex-col !items-start !gap-1 text-left" aria-pressed={!skipped} onClick={() => setOff(o => skipped ? o.filter(x => x !== i.id) : [...o, i.id])}>
                  <strong className={skipped ? 'line-through opacity-60' : ''}>{i.what}</strong>
                  <span className="c-muted">{skipped ? 'Skipped' : i.when}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {failed && <p className="c-body" role="alert">That didn't save. Try again.</p>}
      </div>
      <div className="c-join-end">
        <button className="c-btn c-btn-main c-btn-full" disabled={busy} onClick={() => void send('changed')}>Save my week</button>
        <button className="c-link c-center" disabled={busy} onClick={() => void send('none')}>No help this week</button>
      </div>
    </div>
  );
}
