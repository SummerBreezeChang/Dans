import { WhoList } from './who';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { addCircleHelper, addCircleNeed, assignCircleNeed, editCircleHelper, getCircle, getSetupOpen, getShareAsk, sayYes, startCircle } from '@/lib/setup.functions';
import { needKinds, type NeedKind } from '@/lib/setup';

// Starting a new circle on a phone. Drawn in Paper, "9 · Three circles, plan to share". One question per screen.

const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const slots = ['Morning', 'Afternoon', 'Evening'] as const;

async function share(text: string, path: string) {
  const url = `${window.location.origin}${path}`;
  try {
    if (navigator.share) { await navigator.share({ text, url }); return 'Sent'; }
    await navigator.clipboard.writeText(`${text} ${url}`);
    return 'Copied';
  } catch {
    return '';
  }
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="c-join">
      <div className="c-join-top c-join-hero">
        <h1 className="c-title c-title-big text-balance">{title}</h1>
        <p className="c-body text-pretty">{body}</p>
      </div>
    </div>
  );
}

export function NewCircle({ circle, keyed }: { circle?: string | undefined; keyed?: string | undefined }) {
  return circle && keyed ? <CirclePage circle={circle} keyed={keyed} /> : <Start />;
}

function Start() {
  const navigate = useNavigate();
  const [open, setOpen] = useState<boolean | null>(null);
  const [step, setStep] = useState(0);
  const [patient, setPatient] = useState('');
  const [lead, setLead] = useState('');
  const [helpers, setHelpers] = useState(['', '']);
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => { getSetupOpen().then(setOpen).catch(() => setOpen(false)); }, []);
  if (open === null) return <div className="c-join" aria-busy="true" />;
  if (!open) return <Message title="Not open yet" body="New circles can't be started right now." />;

  const names = helpers.map(h => h.trim()).filter(Boolean);
  const finish = async () => {
    setSaving(true); setProblem('');
    try {
      const r = await startCircle({ data: { code: code.trim(), patient: patient.trim(), lead: lead.trim(), helpers: names } });
      if (r.ok) await navigate({ to: '/new', search: { c: r.circle, k: r.key }, replace: true });
      else setProblem(r.reason === 'code' ? 'That code is not right.' : r.reason === 'full' ? 'No more circles can be added.' : "That didn't save. Try again.");
    } catch { setProblem('Check the names and try again. Use letters only.'); }
    setSaving(false);
  };

  const screens = [
    { title: 'Who are you caring for?', body: 'Just a first name.', ready: !!patient.trim(), fields: <label className="c-field">Their first name<input value={patient} maxLength={20} onChange={e => setPatient(e.target.value)} /></label> },
    { title: "What's your name?", body: "You're the one who runs this circle.", ready: !!lead.trim(), fields: <label className="c-field">Your first name<input value={lead} maxLength={20} onChange={e => setLead(e.target.value)} /></label> },
    { title: 'Who wants to help?', body: 'One is enough to start.', ready: names.length > 0, fields: <>{helpers.map((h, i) => <label className="c-field" key={i}>Helper {i + 1}<input value={h} maxLength={20} onChange={e => setHelpers(helpers.map((x, j) => (j === i ? e.target.value : x)))} /></label>)}{helpers.length < 4 && <button type="button" className="c-link" onClick={() => setHelpers([...helpers, ''])}>Add another</button>}</> },
    { title: 'Your setup code', body: 'You got this from the person who runs Dans.', ready: !!code.trim(), fields: <label className="c-field">Code<input value={code} autoCapitalize="none" autoComplete="off" onChange={e => setCode(e.target.value)} /></label> },
  ];
  const at = screens[step]!;
  const last = step === screens.length - 1;

  return (
    <div className="c-join">
      <div className="c-join-top">
        <div className="c-step">
          {step > 0 && <button type="button" className="c-link" onClick={() => setStep(step - 1)}>Back</button>}
          <span className="c-eyebrow">{step + 1} of {screens.length}</span>
        </div>
        <h1 className="c-title c-title-big text-balance">{at.title}</h1>
        <p className="c-body text-pretty">{at.body}</p>
        {at.fields}
        {problem && <p className="c-body text-pretty" role="alert">{problem}</p>}
      </div>
      <div className="c-join-end">
        <button type="button" className="c-btn c-btn-main c-btn-full" disabled={!at.ready || saving} onClick={() => (last ? void finish() : setStep(step + 1))}>{saving ? 'Saving' : last ? 'Start the circle' : 'Continue'}</button>
      </div>
    </div>
  );
}

type View = NonNullable<Awaited<ReturnType<typeof getCircle>>>;

function CirclePage({ circle, keyed }: { circle: string; keyed: string }) {
  const [view, setView] = useState<View | null | undefined>(undefined);
  const [note, setNote] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [nameFailed, setNameFailed] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; sure: boolean } | null>(null);
  const [said, setSaid] = useState('');

  const pull = useCallback(() => getCircle({ data: { circle, key: keyed } }).then(setView).catch(() => setView(v => v ?? null)), [circle, keyed]);
  useEffect(() => {
    void pull();
    const t = setInterval(pull, 5000);
    return () => clearInterval(t);
  }, [pull]);

  if (view === undefined) return <div className="c-join" aria-busy="true" />;
  if (view === null) return <Message title="This link doesn't work" body="Open the one you saved when you started the circle." />;
  const { patient } = view;
  const send = async (id: string, text: string, path: string) => { const r = await share(text, path); if (r) setNote(n => ({ ...n, [id]: r })); };

  if (!view.shared) return (
    <div className="c-join">
      <div className="c-join-top">
        <h1 className="c-title c-title-big text-balance">Ask {patient} first</h1>
        <p className="c-body text-pretty">Send this from your phone. Nobody is invited until there is a yes.</p>
        <div className="c-soft">
          <span className="c-soft-label">What {patient} gets</span>
          <p>{patient}, I'd like to organize help for you. Is that OK?</p>
        </div>
      </div>
      <div className="c-join-end">
        <button type="button" className="c-btn c-btn-main c-btn-full" onClick={() => void send('patient', `${patient}, I'd like to organize help for you. Is that OK?`, `/new?c=${circle}&yes=${view.yesKey}`)}>{note['patient'] ?? `Send ${patient} the question`}</button>
        <button type="button" className="c-link c-center" onClick={async () => { await sayYes({ data: { circle, key: keyed } }); await pull(); }}>{patient} is with me and said yes</button>
      </div>
    </div>
  );

  if (adding) return <AddNeed circle={circle} keyed={keyed} onDone={line => { setSaid(line); setAdding(false); void pull(); }} onBack={() => setAdding(false)} />;

  const ready = view.helpers.some(h => h.joined);
  return (
    <div className="c-join">
      <div className="c-join-top">
        <span className="c-eyebrow">Keep this page's link</span>
        <h1 className="c-title c-title-big text-balance">{patient}'s circle</h1>
        {!view.lead.connected && view.lead.textDans && (
          <div className="c-fill c-fill-peach c-fill-stack">
            <strong>Get passes by text</strong>
            <a className="c-btn c-btn-main c-btn-full" href={view.lead.textDans}>Text Dans once</a>
          </div>
        )}
        <ul className="c-people">
          {view.helpers.map(h => (
            <li key={h.id} className={h.joined && h.connected ? 'c-person is-joined' : 'c-person'}>
              <span className="c-avatar" aria-hidden="true">{h.name.charAt(0)}</span>
              <span className="c-stack c-grow"><strong>{h.name}</strong><small>{view.needs.filter(n => n.owner === h.id).map(n => `${dayNames[n.day]} ${n.title.toLowerCase()}`).join(', ') || (h.connected ? (h.joined ? 'Ready' : 'Connected') : h.joined ? 'Has not texted Dans' : 'Not joined')}</small></span>
              <button type="button" className="c-link" aria-expanded={editing?.id === h.id} onClick={() => setEditing(editing?.id === h.id ? null : { id: h.id, name: h.name, sure: false })}>Edit</button>
              {!(h.joined && h.connected) && <button type="button" className="c-person-end c-pill-btn" onClick={() => void send(h.id, `${h.name}, I'd like your help with ${patient}'s care. Tell me what you can do:`, `/join/${h.id}`)}>{note[h.id] || 'Send link'}</button>}
            </li>
          ))}
        </ul>
        {editing && (
          <form className="c-stack" onSubmit={async e => { e.preventDefault(); setNameFailed(false); try { const r = await editCircleHelper({ data: { circle, key: keyed, person: editing.id, name: editing.name.trim() } }); if (r.ok) { setEditing(null); await pull(); return; } setNameFailed(true); } catch { setNameFailed(true); } }}>
            <label className="c-field">Their name<input value={editing.name} maxLength={20} onChange={e => setEditing({ ...editing, name: e.target.value })} /></label>
            <button type="submit" className="c-btn c-btn-soft c-btn-full" disabled={!editing.name.trim()}>Save name</button>
            <button type="button" className="c-link" onClick={async () => { if (!editing.sure) { setEditing({ ...editing, sure: true }); return; } setNameFailed(false); try { const r = await editCircleHelper({ data: { circle, key: keyed, person: editing.id, name: null } }); if (r.ok) { setEditing(null); await pull(); return; } setNameFailed(true); } catch { setNameFailed(true); } }}>{editing.sure ? 'Tap again to remove them' : 'Remove from circle'}</button>
            {nameFailed && <p className="c-body text-pretty" role="alert">That didn't save. Please try again.</p>}
          </form>
        )}
        {newName === null
          ? <button type="button" className="c-link" onClick={() => setNewName('')}>Add someone</button>
          : (
            <form className="c-stack" onSubmit={async e => { e.preventDefault(); setNameFailed(false); try { const r = await addCircleHelper({ data: { circle, key: keyed, name: newName.trim() } }); if (r.ok) { setNewName(null); await pull(); return; } setNameFailed(true); } catch { setNameFailed(true); } }}>
              <label className="c-field">Their first name<input value={newName} maxLength={20} autoFocus onChange={e => setNewName(e.target.value)} /></label>
              <button type="submit" className="c-btn c-btn-soft c-btn-full" disabled={!newName.trim()}>Add to {patient}'s circle</button>
              {nameFailed && <p className="c-body text-pretty" role="alert">That didn't save. Use letters only, up to six helpers.</p>}
            </form>
          )}
        {view.needs.length > 0 && (
          <section className="c-day">
            <span className="c-eyebrow">Needed this week</span>
            <ul className="c-people">
              {view.needs.map(n => (
                <li key={n.id}>
                  <button type="button" className="c-tap c-person" aria-expanded={changing === n.id} onClick={() => setChanging(changing === n.id ? null : n.id)}>
                    <span className="c-person-when">{dayNames[n.day]}</span>
                    <span className="c-stack c-grow"><strong>{n.title}</strong><small>{n.status === 'accepted' ? `${n.who} said yes` : n.who ? `Waiting for ${n.who}` : 'Nobody free yet'}</small></span>
                    <span className="c-link">Change</span>
                  </button>
                  {changing === n.id && (
                    <WhoList
                      job={n.title}
                      choices={view.people.map(p => ({ id: p.id, name: p.name, free: p.free.includes(`${n.day}-${n.slot}`), current: n.owner === p.id }))}
                      onPick={async person => {
                        setChanging(null); setSaid('');
                        try { const r = await assignCircleNeed({ data: { circle, key: keyed, task: n.id, person } }); setSaid(!r.ok ? "That didn't save. Please try again." : !r.asked ? 'Done.' : r.sent ? `Asked ${r.asked}.` : `Set to ${r.asked}. Nothing was texted.`); await pull(); }
                        catch { setSaid("That didn't save. Please try again."); }
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {said && <p className="c-muted" role="status">{said}</p>}
      </div>
      <div className="c-join-end">
        <button type="button" className="c-btn c-btn-main c-btn-full" disabled={!ready} onClick={() => { setSaid(''); setAdding(true); }}>{ready ? 'Ask for help' : 'Waiting for a helper to join'}</button>
      </div>
    </div>
  );
}

function AddNeed({ circle, keyed, onDone, onBack }: { circle: string; keyed: string; onDone: (line: string) => void; onBack: () => void }) {
  const [kind, setKind] = useState<NeedKind>('ride');
  const [day, setDay] = useState(1);
  const [slot, setSlot] = useState<(typeof slots)[number]>('Morning');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    setSaving(true); setFailed(false);
    try {
      const r = await addCircleNeed({ data: { circle, key: keyed, kind, day, slot } });
      if (r.ok) { onDone(!r.asked ? 'Nobody is free then.' : r.sent ? `I asked ${r.asked} by text.` : `Saved for ${r.asked}. No text went out.`); return; }
      setFailed(true);
    } catch { setFailed(true); }
    setSaving(false);
  };

  const chip = <T,>(value: T, now: T, set: (v: T) => void, label: string) => <button type="button" key={label} className={value === now ? 'c-chip is-on' : 'c-chip'} aria-pressed={value === now} onClick={() => set(value)}>{label}</button>;

  return (
    <div className="c-join">
      <div className="c-join-top">
        <div className="c-step"><button type="button" className="c-link" onClick={onBack}>Back</button></div>
        <h1 className="c-title c-title-big text-balance">What do you need?</h1>
        <div className="c-chips">{(Object.keys(needKinds) as NeedKind[]).map(k => chip(k, kind, setKind, needKinds[k].label))}</div>
        <span className="c-eyebrow">Day</span>
        <div className="c-chips">{dayNames.map((d, i) => chip(i, day, setDay, d))}</div>
        <span className="c-eyebrow">Time</span>
        <div className="c-chips">{slots.map(s => chip(s, slot, setSlot, s))}</div>
        {failed && <p className="c-body text-pretty" role="alert">That didn't save. Try again.</p>}
      </div>
      <div className="c-join-end">
        <button type="button" className="c-btn c-btn-main c-btn-full" disabled={saving} onClick={() => void save()}>{saving ? 'Asking' : 'Ask someone'}</button>
      </div>
    </div>
  );
}

export function ShareAsk({ circle, keyed }: { circle: string; keyed: string }) {
  const [ask, setAsk] = useState<Awaited<ReturnType<typeof getShareAsk>> | undefined>(undefined);
  useEffect(() => { getShareAsk({ data: { circle, key: keyed } }).then(setAsk).catch(() => setAsk(null)); }, [circle, keyed]);

  if (ask === undefined) return <div className="c-join" aria-busy="true" />;
  if (ask === null) return <Message title="This link doesn't work" body="Ask the person who sent it for a new one." />;
  if (ask.shared) return <Message title="Thank you." body={`${ask.lead} can invite people to help now.`} />;
  return (
    <div className="c-join">
      <div className="c-join-top c-join-hero">
        <span className="c-eyebrow">{ask.lead} asked</span>
        <h1 className="c-title c-title-big text-balance">Share your week?</h1>
        <p className="c-body text-pretty">{ask.lead} wants to organize help for you, so you don't have to ask each person. Your helpers will be able to see who is doing what.</p>
      </div>
      <div className="c-join-end">
        <button type="button" className="c-btn c-btn-main c-btn-full" onClick={async () => { const r = await sayYes({ data: { circle, key: keyed } }); if (r.ok) setAsk({ ...ask, shared: true }); }}>Yes, that's OK</button>
        <p className="c-muted">Not now? Just close this page.</p>
      </div>
    </div>
  );
}
