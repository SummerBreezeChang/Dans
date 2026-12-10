import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { homeCircle } from './circles';
import { isDated, thisMonday } from './dates';

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const getCareSync = createServerFn({ method: 'GET' }).handler(async () => {
    const { guard } = await import('./auth.server');
    await guard('owner');
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const [t, a, s, p] = await Promise.all([
    db.from('care_tasks').select('id,title,category,day,slot,time,published,owner,status,declined_by,updated_at').eq('circle', homeCircle),
    db.from('care_activity').select('id,title,detail,created_at').eq('circle', homeCircle).order('created_at', { ascending: false }).limit(20),
    db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle(),
    // Times change by text, so the screen reads them from here, not from this phone's copy.
    db.from('care_caregivers').select('id,availability').eq('circle', homeCircle),
  ]);
  const { freeThisWeek } = await import('./checkin.server');
  const free = await freeThisWeek(db as never, p.data ?? []);
  const people = (p.data ?? []).map(x => ({ id: x.id, availability: free.get(x.id) ?? x.availability }));
  const { skippedThisWeek } = await import('./maya.server');
  const skipped = await skippedThisWeek(db as never);
  return { skipped, tasks: t.data ?? [], activity: a.data ?? [], liveSms: s.data?.live_sms ?? true, people };
});

export const setLiveSms = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ live: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const { guard } = await import('./auth.server');
    await guard('owner');
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    await db.from('care_settings').update({ live_sms: data.live }).eq('id', 1);
    return { liveSms: data.live };
  });

type When = { day: number; time: string; id?: string };

/** One text per person, task and event. A move is keyed by its new time, so each new time texts once. */
export function smsKey(taskId: string, personId: string, event: 'assigned' | 'reassigned' | 'moved', when: When, today = new Date().toISOString().slice(0, 10)) {
  return event === 'moved' ? `app:${taskId}:${personId}:moved:${when.day}-${when.time}` : `app:${taskId}:${personId}:${today}`;
}

const shortDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** "Thu, Nov 19 at 12:30 PM". The sample week starts Monday, Nov 16. A circle of your own uses this week's dates. */
export const whenText = (when: When) => isDated(when.id)
  ? `${new Date(Date.parse(`${thisMonday()}T12:00:00Z`) + when.day * 86400000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })} at ${when.time}`
  : when.day === 7 ? `Mon, Nov 23 at ${when.time}` : `${shortDays[when.day] ?? ''}, Nov ${16 + when.day} at ${when.time}`;

/** How to answer any ask: one tap, or one word. */
export const answerLine = '\u{1F44D} reply YES / \u{1F44E} reply PASS';

/** Turns a task title into what follows "can you". Rides and pickups name Maya, not the reason. */
export function askPhrase(title: string, patient = 'Maya') {
  if (/^ride to /i.test(title)) return patient === 'Maya' ? 'drive Maya to her appointment' : `drive ${patient} to an appointment`;
  if (/^pick up prescriptions/i.test(title)) return `pick up ${patient}'s prescriptions`;
  return title.charAt(0).toLowerCase() + title.slice(1);
}

/**
 * The text a caregiver receives. One question, a blank line, then the two answers.
 * Wording agreed with Summer on 2026-11-16 after testing on a phone.
 */
export function careText(event: 'assigned' | 'reassigned' | 'moved', name: string, title: string, when: When) {
  return `${careQuestion(event, name, title, when)}\n\n${answerLine}`;
}

/** Who leads the circle. Passes come to her before anyone else is asked. */
export const leadId = 'summer';

/** A typed yes that could belong to more than one circle. Dans asks instead of guessing. */
export const whichCircleText = 'I have questions from more than one care team. Thumbs up the one you mean, or reply to that message.';

/** What the lead hears when a helper passes: who passed, and who Dans would ask next. */
export function leadText(lead: string, passed: string, title: string, when: When, next: string | undefined, patient?: string) {
  const said = `${lead.split(' ')[0]}, ${passed.split(' ')[0]} can't ${askPhrase(title, patient)} ${whenText(when)}.`;
  return next ? `${said} ${next.split(' ')[0]} is free then. Ask ${next.split(' ')[0]}?` : `${said} Nobody else is free then. Can you take it?`;
}

/** What the lead hears when Dans has already asked the next person, or nobody is free. */
export function passedText(lead: string, passed: string, title: string, when: When, next: string | undefined, patient?: string) {
  const said = `${lead.split(' ')[0]}, ${passed.split(' ')[0]} can't ${askPhrase(title, patient)} ${whenText(when)}.`;
  return next ? `${said} I asked ${next.split(' ')[0]}.` : `${said} Nobody else is free then. Can you take it?`;
}

/** The morning-of reminder. Wording from Summer, 2026-11-16. */
export function reminderText(name: string, title: string, time: string, patient?: string) {
  return `${name.split(' ')[0]}, today at ${time} you will ${askPhrase(title, patient)}. Are you still able to do it?`;
}

/** The question on its own. On iMessage two choices to tap follow it, so the answer line is not needed. */
export function careQuestion(event: 'assigned' | 'reassigned' | 'moved', name: string, title: string, when: When, patient?: string) {
  const first = name.split(' ')[0];
  return event === 'moved'
    ? `${first}, plans changed. Can you still ${askPhrase(title, patient)} ${whenText(when)}?`
    : `${first}, can you ${askPhrase(title, patient)} ${whenText(when)}?`;
}

const changeSchema = z.object({
  changes: z.array(z.object({
    id: z.string().regex(/^(task-\d{1,4}|wellness-(sleep|cardio))$/),
    owner: z.string().max(80).nullable(),
    status: z.enum(['unclaimed', 'assigned', 'accepted', 'done']),
    event: z.enum(['assigned', 'reassigned', 'moved']),
    day: z.number().int().min(0).max(7).optional(),
    slot: z.enum(['Morning', 'Afternoon', 'Evening']).optional(),
    time: z.string().max(20).optional(),
  })).max(30),
});

/** Persists owner changes; texts the new owner only when Live SMS is on and they have a mapped number. */
export const syncAssignments = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => changeSchema.parse(d))
  .handler(async ({ data }) => {
    const { guard } = await import('./auth.server');
    await guard('owner');
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const { sendAsk, routeText } = await import('./linq.server');
    const [{ data: settings }, { data: people }, { data: tasks }] = await Promise.all([
      db.from('care_settings').select('live_sms').eq('id', 1).maybeSingle(),
      db.from('care_caregivers').select('id,name,phone').eq('circle', homeCircle),
      db.from('care_tasks').select('id,title,day,time').eq('circle', homeCircle),
    ]);
    let sent = 0;
    const asks: { c: (typeof data.changes)[number]; title: string; when: When }[] = [];
    for (const c of data.changes) {
      const task = tasks?.find(t => t.id === c.id);
      if (!task) continue;
      const when = { day: c.day ?? task.day, time: c.time ?? task.time };
      await db.from('care_tasks').update({ owner: c.owner, status: c.status, ...(c.day !== undefined ? { day: c.day } : {}), ...(c.slot ? { slot: c.slot } : {}), ...(c.time ? { time: c.time } : {}), updated_at: new Date().toISOString() }).eq('id', c.id);
      asks.push({ c, title: task.title, when });
    }
    // Every change is saved first, so someone given several jobs gets them as one list.
    const told = new Set<string>();
    for (const { c, title, when } of asks) {
      const person = people?.find(p => p.id === c.owner);
      const route = person ? routeText(person.phone, person.name) : null;
      // Someone who has already said yes is not asked again.
      if (!settings?.live_sms || !person || !route || (c.status === 'accepted' && c.event !== 'moved')) continue;
      if (c.event !== 'moved' && told.has(person.id)) continue;
      if (c.event !== 'moved') told.add(person.id);
      const r = await sendAsk(smsKey(c.id, person.id, c.event, when), route.to, route.prefix + careQuestion(c.event, person.name, title, when), answerLine, c.id, person.id);
      if (r.ok) sent++;
    }
    return { sent };
  });

const weekRow = z.object({
  id: z.string().regex(/^task-\d{1,4}$/),
  title: z.string().max(80),
  category: z.string().max(80),
  day: z.number().int().min(0).max(7),
  slot: z.enum(['Morning', 'Afternoon', 'Evening']),
  time: z.string().max(20),
  published: z.boolean(),
  owner: z.string().max(80).nullable(),
  status: z.enum(['unclaimed', 'assigned', 'accepted', 'done']),
});

/** Writes the demo checklist rows. Existing task ids are updated. New ones are inserted. */
export const saveWeek = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ tasks: z.array(weekRow).max(24) }).parse(d))
  .handler(async ({ data }) => {
    const { guard } = await import('./auth.server');
    await guard('owner');
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    for (const t of data.tasks) {
      const row = { id: t.id, title: t.title, category: t.category, day: t.day, slot: t.slot, time: t.time, published: t.published, owner: t.owner, status: t.status, declined_by: [], updated_at: new Date().toISOString() };
      const { data: existing } = await db.from('care_tasks').select('id').eq('id', t.id).maybeSingle();
      const { error } = existing
        ? await db.from('care_tasks').update(row).eq('id', t.id)
        : await db.from('care_tasks').insert(row);
      if (error) return { ok: false };
    }
    return { ok: true };
  });
