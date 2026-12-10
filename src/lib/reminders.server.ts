import { answerLine, reminderText } from './careSync.functions';
import { routeText, sendAsk } from './linq.server';
import { loadCircles, patientName } from './circles';
import { isDated, thisMonday } from './dates';
import { practice } from './practice/context.server';

/** The week Dans knows starts Monday, Nov 16, 2026. Returns today's place in it (0 = Monday) and the hour, Pacific time. */
export function todayInWeek(now = new Date()) {
  // Practice always plays the sample week, so every date in its texts agrees.
  if (practice()) now = new Date('2026-11-16T16:00:00Z');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(p => [p.type, p.value]));
  const date = `${parts['year']}-${parts['month']}-${parts['day']}`;
  const day = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse('2026-11-16T00:00:00Z')) / 86400000);
  return { date, day, hour: Number(parts['hour']) };
}

/**
 * The morning-of reminder. One text per task happening today, to whoever has it, asking if they can still do it.
 * Safe to call more than once: each task is reminded at most once a day, and never before 7 AM Pacific.
 */
export async function sendReminders(now = new Date()) {
  const { date, day, hour } = todayInWeek(now);
  if (hour < 7) return { sent: 0, reason: 'before 7 AM' };
  // The sample circle runs on its sample week. Every other circle runs on the real one.
  const weekday = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${thisMonday(now)}T00:00:00Z`)) / 86400000);
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const [{ data: settings }, { data: people }, { data: tasks }] = await Promise.all([
    db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle(),
    db.from('care_caregivers').select('id,name,phone,circle'),
    db.from('care_tasks').select('id,title,day,time,owner,status,published'),
  ]);
  if (!settings?.live_sms) return { sent: 0, reason: 'texting is off' };
  const circles = await loadCircles(db);
  let sent = 0;
  for (const t of (tasks ?? []).filter(x => x.day === (isDated(x.id) ? weekday : day))) {
    if (!t.published || !t.owner || (t.status !== 'assigned' && t.status !== 'accepted')) continue;
    const person = people?.find(p => p.id === t.owner);
    const route = person ? routeText(person.phone, person.name, undefined, circles.label(circles.of(person as any))) : null;
    if (!person || !route) continue;
    const r = await sendAsk(`remind:${t.id}:${person.id}:${date}`, route.to, route.prefix + reminderText(person.name, t.title, t.time, patientName(circles.of(person))), answerLine, t.id, person.id);
    if (r.ok) sent++;
  }
  return { sent };
}
