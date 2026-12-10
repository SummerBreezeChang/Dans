import { useEffect, useRef, useState } from 'react';
import { practiceStep } from '@/lib/practice.functions';
import { cast } from '@/lib/practice/cast';
import type { Action, Line } from '@/lib/practice/engine.server';

type Result = Awaited<ReturnType<typeof practiceStep>>;
type Who = (typeof cast)[number]['id'];
const saved = 'dans-practice-v1';

const quick: Record<'maya' | 'summer' | 'helper', string[]> = {
  maya: ['same', 'change', 'no help', 'I need dinner Thursday'],
  summer: ['add', 'skip', 'week', 'Nancy is away'],
  helper: ['yes', 'yes 2', 'no', "I'm away this week", 'week'],
};
const stateWord: Record<string, string> = { open: 'Needs someone', asked: 'Asked', yes: 'Said yes', skipped: 'Skipped' };
const stateTone: Record<string, string> = { open: 'bg-[var(--peach)]', asked: 'bg-[var(--peach-soft)]', yes: 'bg-[var(--mint)]', skipped: 'bg-[var(--canvas)]' };

/** Every person in a made-up circle, side by side. The real logic runs, and nothing is sent. */
export function PracticeScreen() {
  const [result, setResult] = useState<Result>();
  const [lines, setLines] = useState<Line[]>([]);
  const [here, setHere] = useState<Who>('maya');
  const [unread, setUnread] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const state = useRef<string | null>(null);
  const waiting = useRef(false);

  const run = async (action: Action) => {
    if (waiting.current) return;
    waiting.current = true;
    setBusy(true); setFailed(false);
    try {
      const r = await practiceStep({ data: { state: state.current, action } });
      state.current = r.state;
      const all = action.type === 'start' ? r.lines : [...lines, ...r.lines];
      setResult(r); setLines(all);
      setUnread(u => action.type === 'start' ? [] : [...new Set([...u, ...r.lines.filter(l => !l.mine).map(l => l.who)])]);
      try { sessionStorage.setItem(saved, JSON.stringify({ result: r, lines: all })); } catch { /* It stays until the page closes. */ }
    } catch { setFailed(true); }
    waiting.current = false;
    setBusy(false);
  };

  useEffect(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(saved) ?? 'null') as { result: Result; lines: Line[] } | null;
      if (kept) { state.current = kept.result.state; setResult(kept.result); setLines(kept.lines); return; }
    } catch { /* Start fresh. */ }
    void run({ type: 'start' });
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = (who: Who) => { setHere(who); setUnread(u => u.filter(x => x !== who)); };

  return (
    <div className="min-h-dvh bg-[var(--canvas)] px-4 py-6 text-[var(--ink)]">
      <header className="mx-auto flex max-w-[1200px] flex-col gap-3">
        <span className="c-eyebrow">Practice · Nov 16 to 22</span>
        <h1 className="c-title c-title-big text-balance">Play every person</h1>
        <p className="c-body text-pretty">A made-up care team. No texts are sent, and nothing here changes your real week.</p>
        <div className="flex flex-wrap gap-2">
          <button className="c-btn c-btn-main" disabled={busy} onClick={() => void run({ type: 'monday' })}>1. Send Monday texts</button>
          <button className="c-btn c-btn-main" disabled={busy} onClick={() => void run({ type: 'tuesday' })}>2. Match the week</button>
          <button className="c-link min-h-11 px-2" disabled={busy} onClick={() => { setHere('maya'); void run({ type: 'start' }); }}>Start over</button>
        </div>
        <p className="c-muted text-pretty">Send the Monday texts, answer on a few phones, then match the week.</p>
        {failed && <p className="c-body" role="alert">That didn't work. Try again.</p>}
      </header>

      <nav className="mx-auto mt-6 flex max-w-[1200px] flex-wrap gap-2 lg:hidden" aria-label="Whose phone">
        {cast.map(p => (
          <button key={p.id} aria-pressed={here === p.id} onClick={() => pick(p.id)} className={`min-h-11 rounded-full px-4 text-[15px] font-semibold ${here === p.id ? 'bg-[var(--ink)] text-white' : unread.includes(p.id) ? 'bg-[var(--mint)]' : 'bg-[var(--surface)]'}`}>
            {p.name}{unread.includes(p.id) && here !== p.id ? ' · new' : ''}
          </button>
        ))}
      </nav>

      <div className="mx-auto mt-4 flex max-w-[1200px] gap-4 lg:mt-8 lg:overflow-x-auto lg:pb-4">
        {cast.map(p => (
          <div key={p.id} className={`${here === p.id ? 'flex' : 'hidden'} w-full lg:flex lg:w-[300px] lg:shrink-0`}>
            <Phone person={p} lines={lines.filter(l => l.who === p.id)} result={result} busy={busy} run={run} />
          </div>
        ))}
      </div>

      <section className="mx-auto mt-8 max-w-[1200px]">
        <h2 className="text-[20px] font-semibold">The week</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {result?.jobs.map(j => (
            <li key={j.id} className="flex flex-col gap-2 rounded-2xl bg-[var(--surface)] p-4">
              <strong className="text-pretty">{j.what}</strong>
              <span className="c-muted">{j.when}</span>
              <span className={`self-start rounded-full px-3 py-1 text-[13px] font-semibold ${stateTone[j.state]}`}>{stateWord[j.state]}{j.who && j.state !== 'skipped' ? ` · ${j.who}` : ''}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Phone({ person, lines, result, busy, run }: { person: (typeof cast)[number]; lines: Line[]; result: Result | undefined; busy: boolean; run: (a: Action) => Promise<void> }) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const thread = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = thread.current; if (el) el.scrollTop = el.scrollHeight; }, [lines.length, open]);
  const say = (text: string) => { if (text.trim()) void run({ type: 'text', who: person.id, text: text.trim() }); };
  const kind = person.id === 'maya' ? 'maya' : person.id === 'summer' ? 'summer' : 'helper';

  return (
    <article className="flex h-[560px] w-full flex-col overflow-hidden rounded-3xl bg-[var(--surface)]" aria-label={`${person.name}'s phone`}>
      <div className="flex items-baseline justify-between gap-2 px-4 py-3">
        <strong className="text-[17px]">{person.name}</strong>
        <span className="c-muted">{person.role}</span>
      </div>
      <div ref={thread} className="mx-2 flex flex-1 flex-col gap-2 overflow-y-auto rounded-2xl bg-[var(--canvas)] p-3">
        {!lines.length && <p className="c-muted m-auto text-center">No texts yet.</p>}
        {lines.map((l, i) => l.card ? (
          <div key={i} className="flex w-[85%] shrink-0 flex-col overflow-hidden rounded-2xl bg-[var(--surface)]">
            <span className="bg-[var(--peach)] py-4 text-center font-[family-name:var(--font-display)] text-[24px] font-semibold">Dans</span>
            {l.card === 'checkin' ? (
              <>
                <button className="min-h-11 px-3 text-left font-semibold underline" disabled={busy} onClick={() => void run({ type: 'checkin', who: person.id, answer: 'same' })}>Same as last week</button>
                <button className="min-h-11 px-3 text-left font-semibold underline" disabled={busy} onClick={() => void run({ type: 'checkin', who: person.id, answer: 'none' })}>I can't help this week</button>
              </>
            ) : (
              <button className="min-h-11 px-3 text-left font-semibold underline" onClick={() => setOpen(true)}>Change your week</button>
            )}
          </div>
        ) : (
          <p key={i} className={`max-w-[85%] shrink-0 whitespace-pre-line break-words rounded-2xl px-3 py-2 text-[14px] leading-snug text-pretty [font-family:var(--font-sans),'Apple_Color_Emoji'] ${l.mine ? 'self-end bg-[var(--mint)]' : 'self-start bg-[var(--surface)]'}`}>{l.text?.replace(/\s*https?:\/\/\S+/g, '')}</p>
        ))}
        {open && result && <ChangeWeek week={result.maya} busy={busy} save={(answer, skipped) => { setOpen(false); void run({ type: 'mayaWeek', answer, skipped }); }} close={() => setOpen(false)} />}
      </div>
      <div className="flex flex-col gap-2 p-2">
        <div className="flex min-h-[80px] flex-wrap content-start gap-2">
          {quick[kind].map(q => <button key={q} disabled={busy} onClick={() => say(q)} className="min-h-9 shrink-0 rounded-full bg-[var(--canvas)] px-3 text-[13px] font-semibold">{q}</button>)}
        </div>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); say(draft); setDraft(''); }}>
          <input value={draft} onChange={e => setDraft(e.target.value)} maxLength={200} aria-label={`Text from ${person.name}`} placeholder="Text Dans" className="h-11 min-w-0 flex-1 rounded-full bg-[var(--canvas)] px-4 text-[16px]" />
          <button className="min-h-11 rounded-full bg-[var(--ink)] px-4 text-[14px] font-semibold text-white" disabled={busy}>Send</button>
        </form>
      </div>
    </article>
  );
}

function ChangeWeek({ week, busy, save, close }: { week: Result['maya']; busy: boolean; save: (answer: 'changed' | 'none', skipped: string[]) => void; close: () => void }) {
  const [off, setOff] = useState(() => week.items.filter(i => !i.on).map(i => i.id));
  return (
    <div className="flex shrink-0 flex-col gap-2 rounded-2xl bg-[var(--surface)] p-3">
      <strong>Change this week</strong>
      {week.items.map(i => {
        const skipped = off.includes(i.id);
        return (
          <button key={i.id} aria-pressed={!skipped} onClick={() => setOff(o => skipped ? o.filter(x => x !== i.id) : [...o, i.id])} className="flex flex-col items-start rounded-xl bg-[var(--canvas)] px-3 py-2 text-left text-[14px]">
            <span className={skipped ? 'line-through opacity-60' : 'font-semibold'}>{i.what}</span>
            <span className="c-muted">{skipped ? 'Skipped' : i.when}</span>
          </button>
        );
      })}
      <button className="c-btn c-btn-main c-btn-full" disabled={busy} onClick={() => save('changed', off)}>Save my week</button>
      <button className="c-link" disabled={busy} onClick={() => save('none', off)}>No help this week</button>
      <button className="c-link" onClick={close}>Close</button>
    </div>
  );
}
