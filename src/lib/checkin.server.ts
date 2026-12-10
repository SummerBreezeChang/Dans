import { careQuestion, smsKey } from './careSync.functions';
import { homeCircle, inCircle, loadCircles, patientName } from './circles';
import { answerLine } from './careSync.functions';
import { applyAnswers, changeText, checkinAnswerLine, checkinQuestion, checkinTitle, parseEntry, sentTitle, weekStart, type Presets, type WeekAnswer } from './checkin';
import { matchWeek } from './weekPlan';
import { routeText, sendAsk, sendCard } from './linq.server';
import { todayInWeek } from './reminders.server';
import type { CareTask, Caregiver, Category, Help, Slot } from './assignmentEngine';

type Db = { from: (t: string) => any };

export const siteUrl = () => process.env['DANS_URL'] ?? 'https://dans-support.vercel.app';
export const checkinLink = (id: string) => `${siteUrl()}/checkin/${id}`;

export const peopleFromRows = (rows: any[] | null): Caregiver[] =>
  (rows ?? []).map(c => ({ id: c.id, name: c.name, initials: '', role: 'Secondary Caregiver', visibility: 'Task-only', cap: c.cap, availability: c.availability, ...(c.phone ? { contact: c.phone } : {}), ...(c.helps ? { helps: c.helps as Help[] } : {}) }));

export const tasksFromRows = (rows: any[] | null): CareTask[] =>
  (rows ?? []).map(t => ({ id: t.id, title: t.title, category: t.category as Category, day: t.day, slot: t.slot as Slot, time: t.time, duration: 0, owner: t.owner ?? undefined, status: t.status as CareTask['status'], approved: true, published: t.published, notes: '', declinedBy: t.declined_by }));

export const presetsOf = (p: Caregiver): Presets => ({ helps: p.helps ?? null, availability: p.availability, cap: p.cap });

/** This week's answers, newest per person. */
export async function weekAnswers(db: Db, week: string) {
  const { data } = await db.from('care_activity').select('detail,created_at').eq('title', checkinTitle).order('created_at', { ascending: false }).limit(300);
  const out = new Map<string, WeekAnswer>();
  for (const r of data ?? []) {
    const a = parseEntry(r.detail);
    if (a && a.week === week && !out.has(a.person)) out.set(a.person, a);
  }
  return out;
}

export async function saveWeekAnswer(db: Db, a: WeekAnswer, circle = homeCircle) {
  const { error } = await db.from('care_activity').insert({ title: checkinTitle, detail: JSON.stringify(a), circle });
  return !error;
}

export async function checkinWentOut(db: Db, week: string, circle = homeCircle) {
  const { data } = await db.from('care_activity').select('id').eq('title', sentTitle).eq('detail', week).eq('circle', circle).limit(1);
  return !!data?.length;
}

const thisWeek = (now: Date) => weekStart(todayInWeek(now).date);

/** The Monday text to every helper. Once per person per week. Nothing is sent when texting is off. */
export async function sendCheckins(now = new Date()) {
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const week = thisWeek(now);
  const [{ data: settings }, { data: cg }] = await Promise.all([db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle(), db.from('care_caregivers').select('*')]);
  if (!settings?.live_sms) return { sent: 0, week, reason: 'texting is off' };
  const circles = await loadCircles(db);
  // Maya is asked first. Anything she skipped last week goes back on.
  const { restoreSkipped, sendMayaCheckin } = await import('./maya.server');
  await restoreSkipped(db as never, now);
  await sendMayaCheckin(db as never, week, now);
  let sent = 0;
  for (const circle of circles.all) {
    let inThis = 0;
    for (const p of peopleFromRows(inCircle(cg, circle.id)).filter(x => x.id !== circle.leadId)) {
      const route = routeText(p.contact, p.name, undefined, circles.label(circle));
      if (!route) continue;
      const r = await sendAsk(`checkin:${week}:${p.id}`, route.to, route.prefix + checkinQuestion(p.name, presetsOf(p), week), checkinAnswerLine, week, p.id, 'checkin');
      if (r.ok) { inThis++; await sendCard(`checkin-card:${week}:${p.id}`, route.to, checkinLink(p.id)); }
    }
    if (inThis) await db.from('care_activity').insert({ title: sentTitle, detail: week, circle: circle.id });
    sent += inThis;
  }
  return { sent, week };
}

/** One person's check-in, sent to the phone that asked for it. For testing: nobody else is texted. */
export async function sendCheckinTo(db: Db, to: string, person: Caregiver, label: string | undefined, prefix: string, key: string) {
  const week = thisWeek(new Date());
  const r = await sendAsk(`checkin-test:${key}`, to, prefix + checkinQuestion(person.name, presetsOf(person), week), checkinAnswerLine, week, person.id, 'checkin');
  if (r.ok) await sendCard(`checkin-test-card:${key}`, to, checkinLink(person.id));
  return r.ok;
}

/** Who Dans may ask for something new: once the check-in has gone out, only the people who answered it. */
export async function askable(db: Db, circle: string, rows: any[], now = new Date()) {
  const week = thisWeek(now);
  const [answers, asked] = await Promise.all([weekAnswers(db, week), checkinWentOut(db, week, circle)]);
  return applyAnswers(peopleFromRows(rows), answers, asked);
}

/** Everyone's free times as they stand this week: a new answer to the check-in wins over their usual week. */
export async function freeThisWeek(db: Db, rows: { id: string; availability: string[] }[], now = new Date()) {
  const answers = await weekAnswers(db, thisWeek(now));
  return new Map(rows.map(p => {
    const a = answers.get(p.id);
    return [p.id, a?.answer === 'none' ? [] : a?.answer === 'changed' && a.presets ? a.presets.availability : p.availability];
  }));
}

/**
 * Matches the whole week from the database, one circle at a time. If a check-in went out this week, only people who answered are used,
 * with this week's answers. Otherwise everyone's usual week is used. Tasks that already have someone are left alone.
 */
export async function matchThisWeek(now = new Date(), only?: string) {
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const week = thisWeek(now);
  const [{ data: settings }, { data: cg }, { data: rows }, answers] = await Promise.all([
    db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle(),
    db.from('care_caregivers').select('*'),
    db.from('care_tasks').select('*'),
    weekAnswers(db, week),
  ]);
  const circles = await loadCircles(db);
  const stamp = new Date().toISOString();
  const all: { id: string; owner: string }[] = [];
  let open = 0, texted = 0, usedAnswers = false;
  for (const circle of circles.all.filter(c => !only || c.id === only)) {
    const askedFor = await checkinWentOut(db, week, circle.id);
    usedAnswers ||= askedFor;
    const people = applyAnswers(peopleFromRows(inCircle(cg, circle.id)), answers, askedFor);
    const tasks = tasksFromRows(inCircle(rows, circle.id));
    const matched = matchWeek(tasks, people, circle.leadId);
    const assigned = matched.filter(t => t.owner && !tasks.find(o => o.id === t.id)?.owner);
    for (const t of assigned) await db.from('care_tasks').update({ owner: t.owner ?? null, status: 'assigned', updated_at: stamp }).eq('id', t.id);
    const left = matched.filter(t => t.published && !t.owner && t.status !== 'done').length;
    if (assigned.length || left) await db.from('care_activity').insert({ title: 'Dans matched the week', detail: `${assigned.length} asked${left ? `, ${left} still need someone` : ''}.`, circle: circle.id });
    all.push(...assigned.map(t => ({ id: t.id, owner: t.owner! })));
    open += left;
    if (!settings?.live_sms) continue;
    // One text a person. With several jobs it arrives as a numbered list.
    for (const t of assigned.filter((x, i) => assigned.findIndex(y => y.owner === x.owner) === i)) {
      const person = (cg ?? []).find((c: any) => c.id === t.owner);
      const route = person ? routeText(person.phone, person.name, undefined, circles.label(circle)) : null;
      if (!person || !route) continue;
      const at = { day: t.day, time: t.time, id: t.id };
      const r = await sendAsk(smsKey(t.id, person.id, 'assigned', at), route.to, route.prefix + careQuestion('assigned', person.name, t.title, at, patientName(circle)), answerLine, t.id, person.id);
      if (r.ok) texted++;
    }
  }
  return { week, assigned: all, open, texted, usedAnswers };
}

export { changeText };

/**
 * Called by the daily run. Monday morning: the check-in goes out. Tuesday morning: the week is matched from the answers.
 * The schedule runs once a day at 7 AM Pacific, so Tuesday's match happens then, not at 9.
 */
export async function runWeeklyCycle(now = new Date()) {
  const { date, hour } = todayInWeek(now);
  if (hour < 7) return { step: 'too early' };
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 1) {
    // This week's visits become jobs before anyone is asked when they are free.
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const { fillWeek } = await import('./visits.server');
    for (const c of (await loadCircles(db)).all) await fillWeek(db as never, c.id, now);
    return { step: 'check-in', ...(await sendCheckins(now)) };
  }
  if (weekday === 2) {
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const circles = await loadCircles(db);
    const went = await Promise.all(circles.all.map(c => checkinWentOut(db, weekStart(date), c.id)));
    if (went.some(Boolean)) return { step: 'match', ...(await matchThisWeek(now)) };
  }
  return { step: 'none today' };
}
