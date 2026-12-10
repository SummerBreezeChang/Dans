import { useEffect, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCare } from '@/lib/careStore';
import { byTime, doesWhat, numberWord, firstName, shortTitle, shortWhen, visitsFor, dayHeading, weekPossessive, weekTitle } from '@/lib/week';
import { fits, nextOpen } from '@/lib/weekPlan';
import { LineRow } from './parts';
import { Handover, Requests } from './requests';
import { WhoList } from './who';

// Home asks one question: who is next for the soonest open task.

const ME = 'summer';

/** Has this phone already been through setup? Read straight from the saved copy so a refresh does not bounce anyone. */
function hasSetUp() {
  try { return JSON.parse(localStorage.getItem('firstcare-demo-v2') ?? 'null')?.named === true; } catch { return true; }
}

export function Home() {
  const { state, askPerson, takeTask, liveSms } = useCare();
  const [changing, setChanging] = useState<string>();
  const navigate = useNavigate();
  // The front door: a phone that has not been through setup starts there, not on a sample week.
  useEffect(() => { if (!hasSetUp()) void navigate({ to: '/start', replace: true }); }, [navigate]);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string>();
  const tasks = state.tasks.filter(t => t.published);
  const ask = nextOpen(state.tasks);
  const options = ask ? fits(ask, state.tasks, state.people) : [];
  const who = options.find(p => p.id === picked) ?? options[0];
  const open = tasks.filter(t => !t.owner && t.status !== 'done');
  const covered = tasks.length - open.length;
  const visits = visitsFor(state.rescheduled);

  if (!state.confirmed) return (
    <>
      <header className="c-head">
        <h1 className="c-title c-title-big">Bring in {weekPossessive(state.owner, state.patientName)} visits.</h1>
        <p className="c-body">Dans builds the checklist from the visits you keep. Nobody is texted yet.</p>
      </header>
      <Link to="/visits" className="c-btn c-btn-main c-btn-full">Review the week</Link>
    </>
  );

  const headline = open.length ? `${numberWord(covered)} of ${numberWord(tasks.length).toLowerCase()} are covered. ${numberWord(open.length)} ${open.length === 1 ? 'needs' : 'need'} someone.` : 'The week is covered.';
  const row = (t: typeof tasks[number]) => (
    <div key={t.id}>
      <button type="button" className="c-tap" aria-expanded={changing === t.id} disabled={t.status === 'done'} onClick={() => setChanging(changing === t.id ? undefined : t.id)}>
        <LineRow task={t} people={state.people} me={ME} title={shortTitle(t)} {...(t.appointment ? {} : { sub: shortWhen(t) })} />
      </button>
      {changing === t.id && (
        <WhoList
          job={t.title}
          choices={state.people.map(p => ({ id: p.id, name: p.id === ME ? 'You' : firstName(p), free: p.availability.includes(`${t.day}-${t.slot}`), current: t.owner === p.id }))}
          onPick={id => { askPerson(t.id, id); setChanging(undefined); }}
          note={liveSms ? 'Dans texts them to ask.' : 'Texting is off, so nothing is sent.'}
        />
      )}
    </div>
  );

  return (
    <>
      <header className="c-head c-head-tight">
        <p className="c-eyebrow">{weekTitle(state.owner, state.patientName)} · Nov 16 to 22</p>
        <h1 className="c-title c-title-big">{headline}</h1>
      </header>

      <Handover />
      <Requests title={state.owner === 'patient' ? 'You asked' : `${state.patientName ?? 'Maya'} asked`} />

      {ask && (
        <section className="c-ask" aria-label="Needs someone">
          <div className="c-ask-top"><span className="c-eyebrow">Needs someone</span><span className="c-eyebrow">1 of {open.length}</span></div>
          <h2 className="c-ask-title">{ask.title}</h2>
          <p className="c-ask-body">
            {shortWhen(ask)}.{' '}
            {who ? <button type="button" className="c-link" onClick={() => setPicking(v => !v)}>{firstName(who)} is free then</button> : 'Nobody is free then.'}
            {who ? ` and ${doesWhat(ask)}.` : ''}
          </p>
          {picking && (
            <div className="c-fills" role="listbox" aria-label="People who can do this">
              {options.map(p => (
                <button type="button" key={p.id} className="c-fill c-fill-mint" onClick={() => { setPicked(p.id); setPicking(false); }}>
                  <strong>{firstName(p)}</strong>
                  <small>Free then</small>
                </button>
              ))}
            </div>
          )}
          <div className="c-ask-actions">
            {who && <button type="button" className="c-btn c-btn-main" onClick={() => askPerson(ask.id, who.id)}>Ask {firstName(who)}</button>}
            <button type="button" className={who ? 'c-btn c-btn-white' : 'c-btn c-btn-main'} onClick={() => takeTask(ask.id)}>I'll take it</button>
          </div>
        </section>
      )}

      <section className="c-lines">
        {visits.map(v => {
          const mine = tasks.filter(t => t.appointment === v.id).sort(byTime);
          if (!mine.length) return null;
          return (
            <div key={v.id}>
              <Link to="/visits/$id" params={{ id: v.id }} className="c-day-head">
                <span>{dayHeading(v.day)} · {v.short}</span>
                <small>{v.time}</small>
              </Link>
              {mine.map(row)}
            </div>
          );
        })}
      </section>
      <Link to="/summary" className="c-link">See the whole week</Link>
    </>
  );
}
