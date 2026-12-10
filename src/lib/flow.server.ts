// Two things that change a week after it is set: a helper goes away, and the patient asks for something new.
// In both, Dans picks the next free person from this week's times and asks them by text.

import { answerLine, careQuestion, whenText } from './careSync.functions';
import { inCircle, patientName, type Circle } from './circles';
import { askable, freeThisWeek, peopleFromRows, tasksFromRows } from './checkin.server';
import { loadPrefs } from './notify.functions';
import { readRequest, requestCategory, requestTitle } from './requests';
import { fits } from './weekPlan';
import { routeText, sendAsk, sendOnce } from './linq.server';
import type { CareTask, Caregiver, Slot } from './assignmentEngine';

type Db = { from: (t: string) => any };
const first = (name: string) => name.split(' ')[0] ?? name;

async function load(db: Db, circle: Circle) {
  const [{ data: cg }, { data: rows }, { data: settings }] = await Promise.all([
    db.from('care_caregivers').select('*'),
    db.from('care_tasks').select('*'),
    db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle(),
  ]);
  const mine = inCircle(cg as any[], circle.id) as any[];
  const free = await freeThisWeek(db, mine);
  const people = peopleFromRows(mine).map(p => ({ ...p, availability: free.get(p.id) ?? [] }));
  const open = await askable(db, circle.id, mine);
  return { people, askable: open, tasks: tasksFromRows(inCircle(rows as any[], circle.id)), live: !!settings?.live_sms };
}

async function askPerson(circle: Circle, who: Caregiver, task: CareTask, key: string, live: boolean) {
  const route = live ? routeText(who.contact, who.name) : null;
  if (!route) return false;
  const r = await sendAsk(key, route.to, route.prefix + careQuestion('assigned', who.name, task.title, { day: task.day, time: task.time, id: task.id }, patientName(circle)), answerLine, task.id, who.id);
  return !!r.ok;
}

async function tellLead(people: Caregiver[], circle: Circle, key: string, text: string, live: boolean) {
  const lead = people.find(p => p.id === circle.leadId);
  const route = live && lead ? routeText(lead.contact, lead.name) : null;
  if (route && lead) await sendOnce(key, route.to, `${route.prefix}${first(lead.name)}, ${text}`);
}

/** Someone is away this week. Their jobs move to whoever is free, and the lead hears it in one text. */
export async function releaseWeek(db: Db, circle: Circle, personId: string) {
  const { people, askable: helpers, tasks, live } = await load(db, circle);
  const away = people.find(p => p.id === personId);
  if (!away || personId === circle.leadId) return { moved: 0, open: 0 };
  const theirs = tasks.filter(t => t.owner === personId && t.status !== 'done' && t.published);
  if (!theirs.length) return { moved: 0, open: 0 };
  // With "check with me first" on, nobody else is asked until the lead says so.
  const auto = (await loadPrefs(db as never, circle.id)).pass === 'auto';
  const others = helpers.filter(p => p.id !== personId);
  const asks = new Map<string, [Caregiver, CareTask]>();
  const lines: string[] = [];
  let moved = 0, open = 0;
  for (const task of theirs) {
    const declined = [...(task.declinedBy ?? []), personId];
    Object.assign(task, { owner: undefined, status: 'unclaimed', declinedBy: declined });
    const next = auto ? fits(task, tasks, others, circle.leadId)[0] : undefined;
    await db.from('care_tasks').update({ owner: next?.id ?? null, status: next ? 'assigned' : 'unclaimed', declined_by: declined, updated_at: new Date().toISOString() }).eq('id', task.id);
    const when = whenText({ day: task.day, time: task.time, id: task.id });
    if (next) {
      task.owner = next.id; task.status = 'assigned'; moved++;
      lines.push(`${task.title} (${when}): asked ${first(next.name)}`);
      if (!asks.has(next.id)) asks.set(next.id, [next, task]);
    } else { open++; lines.push(`${task.title} (${when}): needs someone`); }
  }
  for (const [who, task] of asks.values()) await askPerson(circle, who, task, `away:${task.id}:${who.id}:${Date.now()}`, live);
  await db.from('care_activity').insert({ title: `${first(away.name)} is away this week`, detail: lines.join('. '), circle: circle.id });
  await tellLead(people, circle, `away-lead:${personId}:${Date.now()}`, `${first(away.name)} is away this week.\n\n${lines.join('\n')}`, live);
  return { moved, open };
}

/** The lead said yes to a request: it joins the week and the best free person is asked. */
export async function addRequest(db: Db, circle: Circle, text: string) {
  const { askable: people, tasks, live } = await load(db, circle);
  const g = readRequest(text);
  const hour = /PM/.test(g.time) ? (Number.parseInt(g.time) % 12) + 12 : Number.parseInt(g.time) % 12;
  const slot: Slot = hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
  const task: CareTask = { id: `task-${1000 + (Date.now() % 9000)}`, title: requestTitle[g.help], category: requestCategory[g.help], day: g.day, slot, time: g.time, duration: 30, status: 'unclaimed', approved: true, published: true, notes: '' };
  const who = fits(task, tasks, people, circle.leadId)[0];
  const { error } = await db.from('care_tasks').insert({ id: task.id, title: task.title, category: task.category, day: task.day, slot, time: task.time, published: true, owner: who?.id ?? null, status: who ? 'assigned' : 'unclaimed', circle: circle.id });
  if (error) return null;
  const sent = who ? await askPerson(circle, who, task, `request:${task.id}:${who.id}`, live) : false;
  return { taskId: task.id, title: task.title, when: whenText({ day: task.day, time: task.time, id: task.id }), who: who ? first(who.name) : null, sent };
}
