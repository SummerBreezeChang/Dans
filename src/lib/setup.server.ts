import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { helpKinds } from './join.functions';
import { answerLine, careQuestion } from './careSync.functions';
import { byWhen, homeCircle, inCircle, loadCircles, patientName } from './circles';
import { routeText, sendAsk, sendOnce, toE164 } from './linq.server';
import { fits } from './weekPlan';
import type { CareTask, Caregiver, Category, Help, Slot } from './assignmentEngine';
import { needKinds, type NeedKind } from './setup';
import { datesOf, type Visit } from './visits';
import { visitName } from './visits';
import { fillWeek, jobMoved, visitOfJob, visitsOf, visitTitle } from './visits.server';
import { todayInWeek } from './reminders.server';
import { thisMonday } from './dates';

// Starting a new circle from the phone. No phone number is ever typed in: each person texts
// Dans once, and that message is where their number comes from.

export { helpKinds };
const maxCircles = 20;
const maxNeeds = 20;

/** The setup page works only for people given this code. Unset means the page is closed. */
const secret = () => process.env['SETUP_CODE'] ?? '';
export const setupOpen = () => secret().length >= 6;

const sign = (what: string) => createHmac('sha256', secret()).update(what).digest('hex').slice(0, 16);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** 'lead' runs the circle. 'yes' only lets the patient say yes. */
export const allowed = (what: 'lead' | 'yes', circle: string, key: string) => setupOpen() && same(key, sign(`${what}:${circle}`));

const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(97 + randomInt(26))).join('');
const first = (name: string) => name.split(' ')[0] ?? name;
const sharedTitle = (patient: string) => `${patient} shared the week`;

export function connectLink(personId: string, name: string) {
  const to = toE164(process.env['LINQ_FROM_NUMBER']);
  if (!to || !setupOpen()) return null;
  const body = `Hi Dans, it's ${first(name)}. (code ${personId}-${sign(`phone:${personId}`)})`;
  return `sms:${to}?&body=${encodeURIComponent(body)}`;
}

/** A text carrying a connect code saves that phone for that person. Returns their id, or null if this is any other text. */
export async function connectPhone(from: string, text: string, eventId: string): Promise<string | null> {
  const found = /\(code ([a-z]{2,20})-([0-9a-f]{16})\)/.exec(text);
  if (!found || !setupOpen()) return null;
  const [, id, code] = found as unknown as [string, string, string];
  if (!same(code, sign(`phone:${id}`))) return null;
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const { data: person } = await db.from('care_caregivers').select('id,name,circle').eq('id', id).maybeSingle();
  if (!person || (person.circle ?? homeCircle) === homeCircle) return null;
  const { error } = await db.from('care_caregivers').update({ phone: from }).eq('id', id);
  if (error) return null;
  const circle = (await loadCircles(db)).of(person as any);
  const when = id === circle.leadId ? 'when something needs you' : `when ${circle.patient} needs something`;
  await sendOnce(`wh:${eventId}:connected`, from, `Thanks, ${first(person.name)}. You're connected. I'll text you ${when}.`);
  return id;
}

export async function createCircle(input: { code: string; patient: string; lead: string; helpers: string[] }) {
  if (!setupOpen() || !same(input.code, secret())) return { ok: false as const, reason: 'code' as const };
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const { all } = await loadCircles(db);
  if (all.length >= maxCircles) return { ok: false as const, reason: 'full' as const };
  const circle = letters(8);
  const lead = letters(14);
  const person = (id: string, name: string) => ({ id, name, phone: null, cap: 3, availability: [] as string[], circle });
  const made = await db.from('care_circles').insert({ id: circle, patient: input.patient, lead_id: lead });
  if (made.error) return { ok: false as const, reason: 'save' as const };
  const { error } = await db.from('care_caregivers').insert([person(lead, input.lead), ...input.helpers.map(h => person(letters(14), h))]);
  if (error) return { ok: false as const, reason: 'save' as const };
  return { ok: true as const, circle, key: sign(`lead:${circle}`) };
}

async function rowsFor(circle: string) {
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const circles = await loadCircles(db);
  const found = circles.all.find(c => c.id === circle && c.id !== homeCircle);
  if (!found) return null;
  const [{ data: cg }, { data: tasks }, { data: log }] = await Promise.all([
    db.from('care_caregivers').select('*').eq('circle', circle),
    db.from('care_tasks').select('*').eq('circle', circle),
    db.from('care_activity').select('title').eq('circle', circle),
  ]);
  return { db, circles, circle: found, people: inCircle(cg, circle) as any[], tasks: inCircle(tasks, circle) as any[], titles: new Set((log ?? []).map((a: any) => String(a.title))) };
}

export async function circleView(circle: string) {
  const r = await rowsFor(circle);
  if (!r) return null;
  const lead = r.people.find(p => p.id === r.circle.leadId);
  const name = (id: string | null) => r.people.find(p => p.id === id)?.name ?? null;
  const { askable, freeThisWeek } = await import('./checkin.server');
  const free = await freeThisWeek(r.db as never, r.people as never);
  const today = todayInWeek().date;
  const visits = (await visitsOf(r.db as never, circle)).map(v => ({ ...v, next: datesOf(v).find(d => d >= today) ?? null }));
  const able = await askable(r.db as never, circle, r.people);
  const jobs: CareTask[] = r.tasks.map(t => ({ id: t.id, title: t.title, category: t.category as Category, day: t.day, slot: t.slot as Slot, time: t.time, duration: 0, status: t.status, approved: true, published: t.published, notes: '', ...(t.owner ? { owner: t.owner } : {}), declinedBy: t.declined_by ?? [] }));
  return {
    visits,
    leadId: r.circle.leadId,
    week: thisMonday(),
    patient: r.circle.patient,
    shared: r.titles.has(sharedTitle(r.circle.patient)),
    yesKey: sign(`yes:${circle}`),
    lead: { name: lead?.name ?? 'You', connected: !!lead?.phone, textDans: lead ? connectLink(lead.id, lead.name) : null },
    helpers: r.people.filter(p => p.id !== r.circle.leadId).map(p => ({ id: p.id as string, name: p.name as string, joined: p.availability.length > 0, connected: !!p.phone })),
    people: r.people.map(p => ({ id: p.id as string, name: p.name as string, free: free.get(p.id) ?? [] })),
    needs: r.tasks.sort(byWhen).map(t => ({ category: t.category as string, visit: visitOfJob(t.id, visits) ? visitName(visitOfJob(t.id, visits)!) : null, visitId: visitOfJob(t.id, visits)?.id ?? null, options: t.owner ? [] : fits(jobs.find(j => j.id === t.id)!, jobs, able, r.circle.leadId).map(p => p.id), id: t.id as string, title: t.title as string, day: t.day as number, slot: t.slot as Slot, time: t.time as string, who: name(t.owner), owner: (t.owner ?? null) as string | null, status: t.status as string })),
  };
}

export async function shareWeek(circle: string) {
  const r = await rowsFor(circle);
  if (!r) return { ok: false };
  if (r.titles.has(sharedTitle(r.circle.patient))) return { ok: true };
  const { error } = await r.db.from('care_activity').insert({ title: sharedTitle(r.circle.patient), detail: 'Said yes on the setup page.', circle });
  return { ok: !error };
}

const maxPeople = 7;

/** Someone who joins after the circle was made. */
export async function addHelper(circle: string, name: string) {
  const r = await rowsFor(circle);
  if (!r || r.people.length >= maxPeople) return { ok: false };
  const { error } = await r.db.from('care_caregivers').insert({ id: letters(14), name, phone: null, cap: 3, availability: [], circle });
  return { ok: !error };
}

/** Changes a name, or takes someone out. Their jobs go back to needing someone. The lead stays. */
export async function editHelper(circle: string, person: string, name: string | null) {
  const r = await rowsFor(circle);
  if (!r || person === r.circle.leadId || !r.people.some(p => p.id === person)) return { ok: false };
  if (name) {
    const { error } = await r.db.from('care_caregivers').update({ name }).eq('id', person).eq('circle', circle);
    return { ok: !error };
  }
  const freed = await r.db.from('care_tasks').update({ owner: null, status: 'unclaimed' }).eq('owner', person).eq('circle', circle);
  if (freed.error) return { ok: false };
  const { error } = await r.db.from('care_caregivers').delete().eq('id', person).eq('circle', circle);
  return { ok: !error };
}

export async function patientOf(circle: string) {
  const r = await rowsFor(circle);
  return r ? { patient: r.circle.patient, lead: first(r.people.find(p => p.id === r.circle.leadId)?.name ?? 'Your family'), shared: r.titles.has(sharedTitle(r.circle.patient)) } : null;
}

const times: Record<Slot, string> = { Morning: '10:00 AM', Afternoon: '2:00 PM', Evening: '6:00 PM' };

/** Adds something that is needed and asks the free helper with the least to do. */
export async function addNeed(circle: string, kind: NeedKind, day: number, slot: Slot) {
  const r = await rowsFor(circle);
  if (!r) return { ok: false as const };
  const typed = r.tasks.map(t => Number(/-task-(\d{1,3})$/.exec(t.id)?.[1] ?? 0));
  if (typed.filter(Boolean).length >= maxNeeds) return { ok: false as const };
  const need = needKinds[kind];
  const task: CareTask = { id: `${circle}-task-${Math.max(0, ...typed) + 1}`, title: need.title, category: need.category as Category, day, slot, time: times[slot], duration: 0, status: 'unclaimed', approved: true, published: true, notes: '' };
  const people: Caregiver[] = r.people.map(p => ({ id: p.id, name: p.name, initials: '', role: 'Secondary Caregiver', visibility: 'Task-only', cap: p.cap, availability: p.availability, ...(p.phone ? { contact: p.phone } : {}), ...(p.helps ? { helps: p.helps as Help[] } : {}) }));
  const current: CareTask[] = r.tasks.map(t => ({ ...task, id: t.id, day: t.day, slot: t.slot, owner: t.owner ?? undefined, status: t.status }));
  const who = fits(task, current, people, r.circle.leadId)[0];
  const { error } = await r.db.from('care_tasks').insert({ id: task.id, title: task.title, category: task.category, day, slot, time: task.time, owner: who?.id ?? null, status: who ? 'assigned' : 'unclaimed', declined_by: [], published: true, circle });
  if (error) return { ok: false as const };
  if (!who) return { ok: true as const, asked: null, sent: false };
  return { ok: true as const, asked: who.name, sent: await ask(r, task, who, `need:${task.id}:${who.id}`) };
}

/** Texts one person the question about one job, if texting is on. */
async function ask(r: NonNullable<Awaited<ReturnType<typeof rowsFor>>>, task: { id: string; title: string; day: number; time: string }, who: { id: string; name: string; contact?: string | null }, key: string) {
  const { data: settings } = await r.db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle();
  const route = settings?.live_sms ? routeText(who.contact, who.name, undefined, r.circles.label(r.circle)) : null;
  if (!route) return false;
  const sent = await sendAsk(key, route.to, route.prefix + careQuestion('assigned', who.name, task.title, { day: task.day, time: task.time, id: task.id }, patientName(r.circle)), answerLine, task.id, who.id);
  return !!sent?.ok;
}

/** The lead chooses who does a job. Anyone else is texted and asked. The lead picking themself just takes it. */
export async function assignNeed(circle: string, taskId: string, personId: string) {
  const r = await rowsFor(circle);
  const task = r?.tasks.find(t => t.id === taskId);
  const who = r?.people.find(p => p.id === personId);
  if (!r || !task || !who || task.status === 'done') return { ok: false as const };
  if (task.owner === who.id) return { ok: true as const, asked: null, sent: false };
  const self = who.id === r.circle.leadId;
  const { error } = await r.db.from('care_tasks').update({ owner: who.id, status: self ? 'accepted' : 'assigned' }).eq('id', task.id).eq('circle', circle);
  if (error) return { ok: false as const };
  if (self) return { ok: true as const, asked: null, sent: false };
  return { ok: true as const, asked: who.name as string, sent: await ask(r, task, { id: who.id, name: who.name, contact: who.phone }, `need:${task.id}:${who.id}:${Date.now()}`) };
}

const maxVisits = 12;

/** Adds a visit to the plan. If it falls this week, the jobs around it are made and asked about now. */
export async function addVisit(circle: string, visit: Visit) {
  const r = await rowsFor(circle);
  if (!r) return { ok: false as const };
  const before = new Set((await visitsOf(r.db as never, circle)).map(v => v.id));
  if (before.size >= maxVisits) return { ok: false as const };
  const { error } = await r.db.from('care_activity').insert({ title: visitTitle, detail: JSON.stringify(visit), circle });
  if (error) return { ok: false as const };
  const id = (await visitsOf(r.db as never, circle)).find(v => !before.has(v.id))?.id ?? '';
  const made = await fillWeek(r.db as never, circle);
  return { ok: true as const, id, jobs: made.length, ...(await askOpen(circle)) };
}

/** Changes a visit. A job keeps its person unless its time changed, and then it is asked about again. */
export async function editVisit(circle: string, id: string, visit: Visit) {
  const r = await rowsFor(circle);
  if (!r || !(await visitsOf(r.db as never, circle)).some(v => v.id === id)) return { ok: false as const };
  const { error } = await r.db.from('care_activity').update({ detail: JSON.stringify(visit) }).eq('id', id).eq('circle', circle);
  if (error) return { ok: false as const };
  for (const task of r.tasks) if (jobMoved(task, id, visit, patientName(r.circle))) await r.db.from('care_tasks').delete().eq('id', task.id).eq('circle', circle);
  const made = await fillWeek(r.db as never, circle);
  return { ok: true as const, id, jobs: made.length, ...(await askOpen(circle)) };
}

/** Takes a visit off the plan, along with this week's jobs for it. */
export async function removeVisit(circle: string, id: string) {
  const r = await rowsFor(circle);
  if (!r || !(await visitsOf(r.db as never, circle)).some(v => v.id === id)) return { ok: false as const };
  const { error } = await r.db.from('care_activity').delete().eq('id', id).eq('circle', circle);
  if (error) return { ok: false as const };
  await fillWeek(r.db as never, circle);
  return { ok: true as const };
}

/** Asks whoever is free about every job that has nobody. One text a person. */
export async function askOpen(circle: string) {
  const r = await rowsFor(circle);
  if (!r) return { asked: [] as string[], open: 0, sent: false };
  const { askable } = await import('./checkin.server');
  const people = await askable(r.db as never, circle, r.people);
  const tasks: CareTask[] = r.tasks.map(t => ({ id: t.id, title: t.title, category: t.category as Category, day: t.day, slot: t.slot as Slot, time: t.time, duration: 0, status: t.status, approved: true, published: t.published, notes: '', owner: t.owner ?? undefined, declinedBy: t.declined_by ?? [] }));
  const asks = new Map<string, [Caregiver, CareTask]>();
  let open = 0;
  const today = Math.round((Date.parse(`${todayInWeek().date}T00:00:00Z`) - Date.parse(`${thisMonday()}T00:00:00Z`)) / 86400000);
  for (const task of tasks.filter(t => t.published && !t.owner && t.status !== 'done' && t.day >= today).sort(byWhen)) {
    const who = fits(task, tasks, people, r.circle.leadId)[0];
    if (!who) { open++; continue; }
    Object.assign(task, { owner: who.id, status: 'assigned' });
    await r.db.from('care_tasks').update({ owner: who.id, status: 'assigned' }).eq('id', task.id);
    if (!asks.has(who.id)) asks.set(who.id, [who, task]);
  }
  let sent = false;
  for (const [who, task] of asks.values()) sent = (await ask(r, task, who, `plan:${task.id}:${who.id}`)) || sent;
  return { asked: [...asks.values()].map(([who]) => who.name), open, sent };
}
