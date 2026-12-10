// Visits are kept as entries in the activity log. This week's visits become this week's jobs,
// so next week's chemotherapy is not asked about until its week begins.

import { weekStart } from './checkin';
import { loadCircles, homeCircle, inCircle } from './circles';
import { todayInWeek } from './reminders.server';
import { datesOf, jobsFor, type SavedVisit, type Visit } from './visits';

type Db = { from: (t: string) => any };
export const visitTitle = 'Visit plan';

export async function visitsOf(db: Db, circle: string): Promise<SavedVisit[]> {
  const { data } = await db.from('care_activity').select('id,detail').eq('title', visitTitle).eq('circle', circle);
  return (data ?? []).flatMap((r: any) => { try { return [{ ...(JSON.parse(r.detail) as Visit), id: String(r.id) }]; } catch { return []; } })
    .sort((a: SavedVisit, b: SavedVisit) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

/** Job ids made from the plan: 9, the month and day, then which visit and which kind of help. */
const planned = /-task-9\d{9}$/;
/** Four digits that stand for one visit. */
const mark = (id: string) => String([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 10000, 7)).padStart(4, '0');
const kinds = ['there', 'sit', 'home', 'pickup', 'meal'];

/** The visit a job was made for, for the lead only. Helpers never see it. */
export const visitOfJob = (id: string, visits: SavedVisit[]) => (planned.test(id) ? visits.find(v => mark(v.id) === id.slice(-5, -1)) ?? null : null);

/** True when a job belongs to this visit but the visit now puts it at another time. */
export const jobMoved = (task: { id: string; time: string }, visitId: string, visit: Visit, patient: string) => {
  if (!planned.test(task.id) || task.id.slice(-5, -1) !== mark(visitId)) return false;
  const now = jobsFor(visit, patient).find(j => j.kind === kinds[Number(task.id.slice(-1))]);
  return !!now && now.time !== task.time;
};

/**
 * Writes this week's jobs from the plan and clears the ones left from earlier weeks.
 * Safe to run again and again: a job that is already there is left as it is. Returns the new ids.
 */
export async function fillWeek(db: Db, circle: string, now = new Date()): Promise<string[]> {
  const today = todayInWeek(now).date;
  const monday = weekStart(today);
  const found = (await loadCircles(db)).all.find(c => c.id === circle);
  if (!found || circle === homeCircle) return [];
  const [visits, { data: rows }] = await Promise.all([visitsOf(db, circle), db.from('care_tasks').select('*')]);
  const mine = inCircle(rows as any[], circle) as any[];
  const wanted = new Map<string, Record<string, unknown>>();
  visits.forEach(v => {
    for (const date of datesOf(v)) {
      const day = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86400000);
      if (day < 0 || day > 6 || date < today) continue;
      for (const job of jobsFor(v, found.patient)) {
        // The visit's own date and time are part of the id, so editing the plan never reuses a stale job.
        const id = `${circle}-task-9${date.slice(5, 7)}${date.slice(8, 10)}${mark(v.id)}${kinds.indexOf(job.kind)}`;
        const slot = /AM/.test(job.time) ? 'Morning' : /^(12|[1-4]):/.test(job.time) ? 'Afternoon' : 'Evening';
        wanted.set(id, { id, title: job.title, category: job.category, day, slot, time: job.time, circle });
      }
    }
  });
  for (const old of mine) if (planned.test(old.id) && !wanted.has(old.id)) await db.from('care_tasks').delete().eq('id', old.id);
  const made: string[] = [];
  for (const [id, job] of wanted) {
    if (mine.some(t => t.id === id)) continue;
    const { error } = await db.from('care_tasks').insert({ ...job, owner: null, status: 'unclaimed', declined_by: [], published: true });
    if (!error) made.push(id);
  }
  return made;
}
