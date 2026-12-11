import { useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import type { CareTask, Category, Slot } from '@/lib/assignmentEngine';
import { doesWhat, numberWord } from '@/lib/week';
import { weekRange } from '@/lib/checkin';
import { clock, dateLabel, jobsFor, repeats, visitName, type SavedVisit } from '@/lib/visits';
import { LineRow, NavIcon } from './parts';
import { WhoList } from './who';

// A care team made on the setup page, shown the way Home and the summary are drawn (Paper, B1 and D1).

export type TeamTab = 'home' | 'summary' | 'visits' | 'team';

export interface TeamNeed { id: string; title: string; category: string; day: number; slot: Slot; time: string; owner: string | null; status: string; visit: string | null; visitId: string | null; options: string[] }
export interface TeamView {
  patient: string; week: string; leadId: string;
  needs: TeamNeed[];
  people: { id: string; name: string; free: string[] }[];
  visits: (SavedVisit & { next: string | null })[];
}

const places = [
  { tab: 'home', label: 'Home', icon: 'Home' },
  { tab: 'visits', label: 'Visits', icon: 'Visits' },
  { tab: 'team', label: 'Team', icon: 'Circle' },
] as const;

export function TeamShell({ circle, keyed, tab, children }: { circle: string; keyed: string; tab: TeamTab; children: ReactNode }) {
  return (
    <div className="c-app">
      <main className="c-page">{children}</main>
      <nav className="c-nav" aria-label="Main">
        {places.map(p => {
          const here = p.tab === tab || (p.tab === 'home' && tab === 'summary');
          return (
            <Link key={p.tab} to="/new" search={{ c: circle, k: keyed, tab: p.tab }} className={here ? 'c-nav-item is-here' : 'c-nav-item'} aria-current={here ? 'page' : undefined}>
              <NavIcon name={p.icon} filled={here} />
              <span>{p.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

const asTask = (n: TeamNeed): CareTask => ({ id: n.id, title: n.title, category: n.category as Category, day: n.day, slot: n.slot, time: n.time, duration: 0, status: n.status as CareTask['status'], approved: true, published: true, notes: '', ...(n.owner ? { owner: n.owner } : {}) });
const minutes = (t: string) => { const [, h = '0', m = '0', half = ''] = /(\d+):(\d+)\s*(AM|PM)/i.exec(t) ?? []; return (Number(h) % 12 + (half.toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(m); };
const byTime = (a: TeamNeed, b: TeamNeed) => a.day - b.day || minutes(a.time) - minutes(b.time);
const dateOf = (week: string, day: number) => dateLabel(new Date(Date.parse(`${week}T12:00:00Z`) + day * 86400000).toISOString().slice(0, 10));
const shortDay = (week: string, day: number) => dateOf(week, day).split(',')[0]!;

function week(view: TeamView) {
  const needs = [...view.needs].sort(byTime);
  const open = needs.filter(n => !n.owner && n.status !== 'done');
  const people = view.people.map(p => ({ id: p.id, name: p.name, initials: '', role: 'Secondary Caregiver' as const, visibility: 'Task-only' as const, cap: 0, availability: p.free }));
  const name = (id: string) => (id === view.leadId ? 'You' : view.people.find(p => p.id === id)?.name ?? 'Someone');
  return { needs, open, people, name };
}

interface Actions { onPick: (task: string, person: string) => void; onAddVisit: () => void; onAskOne: () => void; said: string }

export function TeamHome({ circle, keyed, view, onPick, onAddVisit, onAskOne, said }: { circle: string; keyed: string; view: TeamView } & Actions) {
  const [changing, setChanging] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string>();
  const { needs, open, people, name } = week(view);
  const ask = open[0];
  const options = ask ? ask.options : [];
  const who = options.find(id => id === picked) ?? options[0];
  const covered = needs.length - open.length;

  if (!needs.length) return (
    <>
      <header className="c-head">
        <p className="c-eyebrow">{view.patient}'s week · {weekRange(view.week)}</p>
        <h1 className="c-title c-title-big text-balance">{view.visits.length ? 'Nothing is needed this week.' : `Bring in ${view.patient}'s visits.`}</h1>
        <p className="c-body text-pretty">{view.visits.length ? 'Dans lists the help on the Monday of a visit week.' : 'Dans lists the help around each one.'}</p>
      </header>
      {said && <p className="c-muted text-pretty" role="status">{said}</p>}
      <button type="button" className="c-btn c-btn-main c-btn-full" onClick={onAddVisit}>Add a visit</button>
      <button type="button" className="c-link c-center" onClick={onAskOne}>Ask for one thing</button>
    </>
  );

  const waiting = `${numberWord(open.length)} ${open.length === 1 ? 'needs' : 'need'} someone.`;
  const headline = !open.length ? 'The week is covered.' : !covered ? waiting : `${numberWord(covered)} of ${numberWord(needs.length).toLowerCase()} ${covered === 1 ? 'is' : 'are'} covered. ${waiting}`;
  const days = [...new Set(needs.map(n => n.day))];
  const choose = (task: string, person: string) => { setChanging(undefined); setPicked(undefined); onPick(task, person); };

  return (
    <>
      <header className="c-head c-head-tight">
        <p className="c-eyebrow">{view.patient}'s week · {weekRange(view.week)}</p>
        <h1 className="c-title c-title-big">{headline}</h1>
      </header>
      {said && <p className="c-muted text-pretty" role="status">{said}</p>}
      {ask && (
        <section className="c-ask" aria-label="Needs someone">
          <div className="c-ask-top"><span className="c-eyebrow">Needs someone</span><span className="c-eyebrow">1 of {open.length}</span></div>
          <h2 className="c-ask-title">{ask.title}</h2>
          <p className="c-ask-body">
            {shortDay(view.week, ask.day)} {ask.time}.{' '}
            {who ? <button type="button" className="c-link" onClick={() => setPicking(v => !v)}>{name(who)} is free then</button> : 'Nobody is free then.'}
            {who ? ` and ${doesWhat(asTask(ask))}.` : ''}
          </p>
          {picking && (
            <div className="c-fills" role="listbox" aria-label="People who can do this">
              {options.map(id => (
                <button type="button" key={id} className="c-fill c-fill-mint" onClick={() => { setPicked(id); setPicking(false); }}>
                  <strong>{name(id)}</strong>
                  <small>Free then</small>
                </button>
              ))}
            </div>
          )}
          <div className="c-ask-actions">
            {who && <button type="button" className="c-btn c-btn-main" onClick={() => choose(ask.id, who)}>Ask {name(who)}</button>}
            <button type="button" className={who ? 'c-btn c-btn-white' : 'c-btn c-btn-main'} onClick={() => choose(ask.id, view.leadId)}>I'll take it</button>
          </div>
        </section>
      )}
      <section className="c-lines">
        {days.map(d => {
          const mine = needs.filter(n => n.day === d);
          const visit = [...new Set(mine.map(n => n.visit).filter(Boolean))].join(', ');
          return (
            <div key={d}>
              <div className="c-day-head"><span>{dateOf(view.week, d)}{visit ? ` · ${visit}` : ''}</span></div>
              {mine.map(n => (
                <div key={n.id}>
                  <button type="button" className="c-tap" aria-expanded={changing === n.id} disabled={n.status === 'done'} onClick={() => setChanging(changing === n.id ? undefined : n.id)}>
                    <LineRow task={asTask(n)} people={people} me={view.leadId} sub={n.time} />
                  </button>
                  {changing === n.id && (
                    <WhoList
                      job={n.title}
                      choices={view.people.map(p => ({ id: p.id, name: name(p.id), free: p.free.includes(`${n.day}-${n.slot}`), current: n.owner === p.id }))}
                      onPick={id => choose(n.id, id)}
                      note="Dans texts them to ask."
                    />
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </section>
      <Link to="/new" search={{ c: circle, k: keyed, tab: 'summary' }} className="c-link">See the whole week</Link>
      <button type="button" className="c-link" onClick={onAskOne}>Ask for one thing</button>
    </>
  );
}

export function TeamSummary({ circle, keyed, view }: { circle: string; keyed: string; view: TeamView }) {
  const { needs, open, people, name } = week(view);
  const asked = needs.filter(n => n.owner && n.status === 'assigned');
  const yes = needs.filter(n => n.owner && (n.status === 'accepted' || n.status === 'done'));
  const days = [...new Set(needs.map(n => n.day))];
  const owners = [...new Set(needs.map(n => n.owner).filter((o): o is string => Boolean(o)))];
  const none = view.people.filter(p => !owners.includes(p.id) && p.id !== view.leadId).map(p => p.name);
  const headline = open.length ? `${numberWord(open.length)} ${open.length === 1 ? 'task still needs' : 'tasks still need'} someone.` : 'The week is covered.';
  return (
    <>
      <div className="c-bar"><Link to="/new" search={{ c: circle, k: keyed, tab: 'home' }} className="c-link">Home</Link></div>
      <header className="c-head c-head-tight">
        <p className="c-eyebrow">{view.patient}'s week · {weekRange(view.week)}</p>
        <h1 className="c-title">{headline}</h1>
      </header>
      <div className="c-tiles">
        <div className="c-tilebox c-tilebox-mint"><b>{yes.length}</b>Said yes</div>
        <div className="c-tilebox"><b>{asked.length}</b>Asked</div>
        <div className="c-tilebox c-tilebox-peach"><b>{open.length}</b>Need someone</div>
      </div>
      <section className="c-lines">
        {days.map(d => {
          const day = needs.filter(n => n.day === d);
          return (
            <div key={d}>
              <div className="c-day-head"><span>{dateOf(view.week, d)}</span><small>{day.length} {day.length === 1 ? 'task' : 'tasks'}</small></div>
              {day.map(n => <LineRow key={n.id} task={asTask(n)} people={people} me={view.leadId} sub={`${n.time}${n.visit ? ` · ${n.visit}` : ''}`} />)}
            </div>
          );
        })}
      </section>
      {needs.length > 0 && (
        <section className="c-lines">
          <div className="c-day-head"><span>By person</span><Link to="/new" search={{ c: circle, k: keyed, tab: 'team' }} className="c-link">Open the care team</Link></div>
          {owners.map(id => {
            const mine = needs.filter(n => n.owner === id);
            const y = mine.filter(n => n.status !== 'assigned').length;
            const a = mine.length - y;
            return <div key={id} className="c-line"><span>{name(id)}</span><small className="c-line-sub">{[y ? `${y} yes` : '', a ? `${a} asked` : ''].filter(Boolean).join(', ')}</small></div>;
          })}
          {none.length > 0 && <div className="c-line c-line-end"><span>{none.length > 1 ? `${none.slice(0, -1).join(', ')} and ${none[none.length - 1]}` : none[0]}</span><small className="c-line-sub">Nothing yet</small></div>}
        </section>
      )}
    </>
  );
}

const when = (v: TeamView['visits'][number]) => (v.next ? `${dateLabel(v.next)} at ${clock(v.time)}` : 'Finished');

export function TeamVisits({ circle, keyed, view, onAddVisit, said }: { circle: string; keyed: string; view: TeamView; onAddVisit: () => void; said: string }) {
  return (
    <>
      <header className="c-head c-head-tight">
        <p className="c-eyebrow">Treatment plan</p>
        <h1 className="c-title text-balance">{view.visits.length ? `${view.patient}'s visits` : 'No visits yet.'}</h1>
      </header>
      {said && <p className="c-muted text-pretty" role="status">{said}</p>}
      {view.visits.length > 0 && (
        <ul className="c-people">
          {view.visits.map(v => (
            <li key={v.id}>
              <Link to="/new" search={{ c: circle, k: keyed, tab: 'visits', v: v.id }} className="c-tap c-person">
                <span className="c-stack c-grow"><strong>{visitName(v)}</strong><small className="text-pretty">{when(v)}{v.every ? `. ${repeats[v.every]!.label}` : ''}</small></span>
                <span className="c-link">Open</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="c-btn c-btn-main c-btn-full" onClick={onAddVisit}>Add a visit</button>
    </>
  );
}

/** One visit and the help around it (Paper, B2). */
export function TeamVisit({ circle, keyed, view, id, onPick, onEdit, onRemove, said }: { circle: string; keyed: string; view: TeamView; id: string; onPick: (task: string, person: string) => void; onEdit: () => void; onRemove: () => void; said: string }) {
  const [changing, setChanging] = useState<string>();
  const [sure, setSure] = useState(false);
  const { needs, people, name } = week(view);
  const visit = view.visits.find(v => v.id === id);
  const back = <div className="c-bar"><Link to="/new" search={{ c: circle, k: keyed, tab: 'visits' }} className="c-link">Visits</Link></div>;
  if (!visit) return <>{back}<p className="c-body">That visit is no longer on the plan.</p></>;
  const mine = needs.filter(n => n.visitId === id);
  const covered = mine.filter(n => n.owner).length;
  return (
    <>
      {back}
      <header className="c-head c-head-tight">
        <h1 className="c-title text-balance">{visitName(visit)}</h1>
        <p className="c-body">{when(visit)}</p>
        {visit.every > 0 && <p className="c-muted">{repeats[visit.every]!.label}, {visit.times} visits</p>}
      </header>
      <button type="button" className="c-btn c-btn-line c-btn-full" onClick={onEdit}>Edit this visit</button>
      {said && <p className="c-muted text-pretty" role="status">{said}</p>}
      <section className="c-lines">
        <div className="c-day-head"><span>Checklist</span><small>{mine.length ? `${covered} of ${mine.length} covered` : 'Not asked yet'}</small></div>
        {mine.length ? mine.map(n => (
          <div key={n.id}>
            <button type="button" className="c-tap" aria-expanded={changing === n.id} disabled={n.status === 'done'} onClick={() => setChanging(changing === n.id ? undefined : n.id)}>
              <LineRow task={asTask(n)} people={people} me={view.leadId} sub={`${dateOf(view.week, n.day)} · ${n.time}`} />
            </button>
            {changing === n.id && (
              <WhoList
                job={n.title}
                choices={view.people.map(p => ({ id: p.id, name: name(p.id), free: p.free.includes(`${n.day}-${n.slot}`), current: n.owner === p.id }))}
                onPick={person => { setChanging(undefined); onPick(n.id, person); }}
                note="Dans texts them to ask."
              />
            )}
          </div>
        )) : (
          <>
            {jobsFor(visit, view.patient).map(j => <div key={j.kind} className="c-line"><span>{j.title}</span><small className="c-line-sub">{j.time}</small></div>)}
            {visit.next && <p className="c-muted text-pretty">Dans asks the team on the Monday of that week.</p>}
          </>
        )}
      </section>
      <button type="button" className="c-link" onClick={() => (sure ? onRemove() : setSure(true))}>{sure ? 'Tap again to remove it' : 'Remove this visit'}</button>
    </>
  );
}
