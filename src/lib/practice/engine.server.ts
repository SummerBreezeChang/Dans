// One step on the practice screen: take the practice data, do what a person did, return what changed.

import { inPractice, type Practice, type Sent } from './context.server';
import { memoryDb, type Tables } from './memory';
import { cast, mayaPhone, startTables } from './cast';
import { forMaya, minutes } from '../week';

export type State = { tables: Tables; n: number };
export type Action =
  | { type: 'start' }
  | { type: 'monday' }
  | { type: 'tuesday' }
  | { type: 'text'; who: string; text: string }
  | { type: 'checkin'; who: string; answer: 'same' | 'none' }
  | { type: 'mayaWeek'; answer: 'changed' | 'none'; skipped: string[] };
export type Line = { who: string; mine: boolean; text?: string; card?: 'checkin' | 'week' };

const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const whoHas = (phone: string) => cast.find(p => p.phone === phone)?.id;

export async function step(state: State | null, action: Action) {
  const fresh = !state || action.type === 'start';
  const s: State = fresh ? { tables: startTables(), n: 0 } : state;
  s.n += 1;
  let tick = 0;
  const base = Date.now() - 1000;
  const stamp = () => new Date(base + tick++).toISOString();
  const db = memoryDb(s.tables, stamp);
  const sent: Sent[] = [];
  const box: Practice = { db, sent, mayaPhone };
  const lines: Line[] = [];
  const id = `practice-${s.n}`;

  const view = await inPractice(box, async () => {
    const now = new Date();
    if (action.type === 'monday') {
      const { sendCheckins } = await import('../checkin.server');
      await sendCheckins(now);
    } else if (action.type === 'tuesday') {
      const { matchThisWeek } = await import('../checkin.server');
      await matchThisWeek(now);
    } else if (action.type === 'text') {
      const person = cast.find(p => p.id === action.who);
      if (person) {
        lines.push({ who: person.id, mine: true, text: action.text });
        // Anything Maya writes that is not one of the three answers is a request.
        const plain = /^(same|change|no help( this week)?)[.!]?$/i.test(action.text.trim());
        const text = person.id === 'maya' && !plain ? `Maya: ${action.text}` : action.text;
        const { handlePayload } = await import('../linqWebhook.server');
        await handlePayload({ event_type: 'message.received', data: { direction: 'inbound', sender_handle: { handle: person.phone }, parts: [{ type: 'text', value: text }] } }, id);
      }
    } else if (action.type === 'checkin') {
      const { saveWeekAnswer } = await import('../checkin.server');
      const { releaseWeek } = await import('../flow.server');
      const { weekStart } = await import('../checkin');
      const { todayInWeek } = await import('../reminders.server');
      const { loadCircles } = await import('../circles');
      await saveWeekAnswer(db as never, { person: action.who, week: weekStart(todayInWeek(now).date), answer: action.answer });
      if (action.answer === 'none') await releaseWeek(db as never, (await loadCircles(db)).of({ circle: 'a' }), action.who);
      lines.push({ who: action.who, mine: true, text: action.answer === 'same' ? 'Same as last week' : "I can't help this week" });
    } else if (action.type === 'mayaWeek') {
      const { saveMayaWeek } = await import('../maya.server');
      await saveMayaWeek(db as never, action.answer, action.skipped, now);
      lines.push({ who: 'maya', mine: true, text: action.answer === 'none' ? 'No help this week' : 'Saved my week' });
    }
    const { mayaWeek } = await import('../maya.server');
    return { maya: await mayaWeek(db as never, now) };
  });

  for (const m of sent) {
    const who = whoHas(m.to);
    if (!who) continue;
    if (m.link) lines.push({ who, mine: false, card: m.link.includes('/change-week') ? 'week' : 'checkin' });
    else if (m.text) lines.push({ who, mine: false, text: m.text });
  }
  const name = (owner: string | null) => cast.find(p => p.id === owner)?.name;
  const jobs = [...(s.tables['care_tasks'] ?? [])]
    .sort((a, b) => a['day'] - b['day'] || minutes(a['time']) - minutes(b['time']))
    .map(t => ({ id: t['id'] as string, what: t['title'] as string, forMaya: forMaya(t['title']), when: `${days[t['day'] % 7]} ${t['time']}`, who: name(t['owner']) ?? null, state: !t['published'] ? 'skipped' : t['status'] === 'accepted' ? 'yes' : t['owner'] ? 'asked' : 'open' }));
  return { state: s, lines, jobs, maya: view.maya };
}
