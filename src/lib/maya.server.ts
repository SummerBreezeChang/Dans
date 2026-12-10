// Maya's Monday question: same help as usual, a change for this week only, or no help at all.
// A job she leaves out is unpublished, so nobody is asked or reminded. It comes back the next Monday.

import { askPhrase, whenText } from './careSync.functions';
import { weekRange, weekStart } from './checkin';
import { homeCircle, inCircle, loadCircles } from './circles';
import { sendCard, routeText, sendOnce } from './linq.server';
import { todayInWeek } from './reminders.server';
import { byWhen } from './circles';
import { practice } from './practice/context.server';
import { forMaya } from './week';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Next Monday'];
type Db = { from: (t: string) => any };
export const mayaTitle = 'Maya week answer';
export const mayaSentTitle = 'Maya check-in sent';
export type MayaAnswer = 'same' | 'changed' | 'none';
export const changeWeekLink = 'https://dans-support.vercel.app/change-week';

const first = (name: string) => name.split(' ')[0] ?? name;
const thisWeek = (now = new Date()) => weekStart(todayInWeek(now).date);

export const mayaQuestion = (week: string) => `Good morning, Maya. This is for ${weekRange(week)}. Same help as usual?`;
export const mayaAnswerLine = 'Just reply same, change or no help.';

/** Every answer Maya has given, newest first. */
async function answers(db: Db) {
  const { data } = await db.from('care_activity').select('detail,created_at').eq('title', mayaTitle).eq('circle', homeCircle).order('created_at', { ascending: false }).limit(50);
  return (data ?? []).flatMap((r: any) => { try { return [JSON.parse(r.detail) as { week: string; answer: MayaAnswer; skipped: string[] }]; } catch { return []; } });
}

export async function skippedThisWeek(db: Db, now = new Date()) {
  const latest = (await answers(db)).find((a: any) => a.week === thisWeek(now));
  return latest?.skipped ?? [];
}

/** The help Maya receives. The lead's own prep is not hers to change. */
async function mayaJobs(db: Db, leadId: string, hidden: string[]) {
  const { data } = await db.from('care_tasks').select('*');
  return (inCircle(data as any[], homeCircle) as any[])
    .filter(t => /^task-\d+$/.test(t.id) && t.status !== 'done' && (t.published || hidden.includes(t.id)) && (t.owner !== leadId || forMaya(t.title) !== t.title))
    .sort(byWhen);
}

export async function mayaWeek(db: Db, now = new Date()) {
  const circle = (await loadCircles(db)).of({ circle: homeCircle });
  const skipped = await skippedThisWeek(db, now);
  const jobs = await mayaJobs(db, circle.leadId, skipped);
  return {
    week: weekRange(thisWeek(now)),
    answered: (await answers(db)).find((a: any) => a.week === thisWeek(now))?.answer ?? null,
    items: jobs.map(t => ({ id: t.id as string, what: forMaya(t.title) === 'Check in with Maya' ? 'Someone checking in' : forMaya(t.title), when: `${weekdays[t.day] ?? ''} at ${t.time}`, on: !skipped.includes(t.id) })),
  };
}

/** Saves her answer, takes the skipped jobs off the week, and tells the people who had them. */
export async function saveMayaWeek(db: Db, answer: MayaAnswer, skip: string[] = [], now = new Date()) {
  const circle = (await loadCircles(db)).of({ circle: homeCircle });
  const before = await skippedThisWeek(db, now);
  const jobs = await mayaJobs(db, circle.leadId, before);
  const skipped = answer === 'none' ? jobs.map(t => t.id) : answer === 'changed' ? jobs.filter(t => skip.includes(t.id)).map(t => t.id) : [];
  const { error } = await db.from('care_activity').insert({ title: mayaTitle, detail: JSON.stringify({ week: thisWeek(now), answer, skipped }), circle: homeCircle });
  if (error) return null;
  const off = jobs.filter(t => skipped.includes(t.id) && !before.includes(t.id));
  const on = jobs.filter(t => before.includes(t.id) && !skipped.includes(t.id));
  for (const t of off) await db.from('care_tasks').update({ published: false }).eq('id', t.id);
  for (const t of on) await db.from('care_tasks').update({ published: true }).eq('id', t.id);

  const [{ data: cg }, { data: settings }] = await Promise.all([db.from('care_caregivers').select('*'), db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle()]);
  if (settings?.live_sms) {
    const people = inCircle(cg as any[], homeCircle) as any[];
    const stamp = Date.now();
    for (const p of people.filter(x => x.id !== circle.leadId)) {
      const line = (list: any[]) => list.filter(t => t.owner === p.id).map(t => `${askPhrase(t.title)} ${whenText({ day: t.day, time: t.time })}`);
      const route = routeText(p.phone, p.name);
      const stop = line(off), back = line(on);
      if (!route || !(stop.length || back.length)) continue;
      const said = [stop.length ? `no need to ${stop.join(', or to ')}` : '', back.length ? `can you still ${back.join(', and ')}?` : ''].filter(Boolean).join('. Also, ');
      await sendOnce(`maya-change:${p.id}:${stamp}`, route.to, `${route.prefix}${first(p.name)}, plans changed: ${said}`);
    }
    const lead = people.find(x => x.id === circle.leadId);
    const route = lead ? routeText(lead.phone, lead.name) : null;
    if (lead && route && answer !== 'same') {
      const what = answer === 'none' ? 'wants a quiet week. Nobody will be asked to come' : off.length ? `is skipping: ${off.map(t => `${forMaya(t.title).toLowerCase()} ${whenText({ day: t.day, time: t.time })}`).join(', ')}` : 'kept the week as it is';
      await sendOnce(`maya-lead:${stamp}`, route.to, `${route.prefix}${first(lead.name)}, Maya ${what}.`);
    }
  }
  return { skipped };
}

/** Jobs left out in an earlier week go back on, so each Monday starts from the usual week. */
export async function restoreSkipped(db: Db, now = new Date()) {
  const week = thisWeek(now);
  const old = (await answers(db)).filter((a: any) => a.week !== week).flatMap((a: any) => a.skipped);
  const keep = await skippedThisWeek(db, now);
  for (const id of new Set<string>(old)) if (!keep.includes(id)) await db.from('care_tasks').update({ published: true }).eq('id', id);
}

/** The Monday text to Maya. With no phone of her own it goes to the test phone. */
export async function sendMayaCheckin(db: Db, key: string, now = new Date()) {
  const week = thisWeek(now);
  const route = routeText(practice()?.mayaPhone, 'Maya');
  if (!route) return false;
  const r = await sendOnce(`maya-checkin:${key}`, route.to, `${route.prefix}${mayaQuestion(week)}\n\n${mayaAnswerLine}`);
  if (!r.ok) return false;
  await sendCard(`maya-checkin-card:${key}`, route.to, changeWeekLink);
  await db.from('care_activity').insert({ title: mayaSentTitle, detail: week, circle: homeCircle });
  return true;
}

export async function mayaWasAsked(db: Db, now = new Date()) {
  const { data } = await db.from('care_activity').select('id').eq('title', mayaSentTitle).eq('detail', thisWeek(now)).eq('circle', homeCircle).limit(1);
  return !!data?.length;
}
