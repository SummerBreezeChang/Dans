import { byWhen, homeCircle, inCircle, loadCircles, patientName } from './circles';
import { parseAskRef, routeText, sendOnce, toE164 } from './linq.server';

// Three things anyone in a circle can text at any time:
//   WEEK                      who is doing what
//   TEAM running late         passes the words to everyone else in the circle
//   FREE tue morning / BUSY thu   change the times they can be asked
// No AI: a few words, read the same way every time.

const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const slots = ['Morning', 'Afternoon', 'Evening'] as const;

export type CircleCommand = { kind: 'week' } | { kind: 'checkin' } | { kind: 'team'; words: string } | { kind: 'free' | 'busy'; days: number[]; slots: string[] };

export function readCommand(text: string): CircleCommand | null {
  const said = text.replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  const team = /^team\b[\s:,-]*([\s\S]+)$/i.exec(said);
  if (team) return { kind: 'team', words: team[1]!.slice(0, 300) };
  const t = said.toLowerCase().replace(/[.!?]+$/, '');
  if (/^(monday|check ?-?in)$/.test(t)) return { kind: 'checkin' };
  if (/^(week|this week|who'?s doing what|who is doing what)$/.test(t)) return { kind: 'week' };
  const m = /^(?:i'?m |i am )?(free|busy)\b(.*)$/.exec(t);
  if (!m) return null;
  const words = m[2]!.split(/[^a-z]+/).filter(Boolean);
  const when = new Set<number>();
  for (const w of words) {
    if (w === 'weekdays') [0, 1, 2, 3, 4].forEach(d => when.add(d));
    else if (w === 'weekend' || w === 'weekends') [5, 6].forEach(d => when.add(d));
    else {
      const d = days.findIndex(name => w.startsWith(name));
      if (d >= 0 && /^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?$/.test(w)) when.add(d);
    }
  }
  if (!when.size) return null;
  const part = slots.filter(s => words.some(w => w.startsWith(s.toLowerCase())));
  return { kind: m[1] as 'free' | 'busy', days: [...when].sort(), slots: part.length ? part : [...slots] };
}

const first = (name: string) => name.split(' ')[0] ?? name;
/** The reason for a visit never goes out by text. */
const plain = (title: string) => (/^ride to /i.test(title) ? 'Ride to appointment' : title);

/** The week as one person may see it. The home circle promised helpers see only their own tasks. */
export function weekText(patient: string, me: any, circle: { id: string; leadId: string }, people: any[], tasks: any[]) {
  const own = circle.id === homeCircle && me.id !== circle.leadId;
  const shown = tasks.filter(t => t.published && t.status !== 'done' && (!own || t.owner === me.id)).sort(byWhen);
  const who = (t: any) => {
    const p = people.find(x => x.id === t.owner);
    if (!p) return 'needs someone';
    return `${p.id === me.id ? 'you' : first(p.name)}${t.status === 'accepted' ? '' : ' (not answered)'}`;
  };
  const lines = shown.map(t => `${dayNames[t.day % 7]} ${t.time}, ${plain(t.title)}: ${who(t)}`);
  const head = own ? `${first(me.name)}, your week with ${patient}` : `${patient}'s week`;
  const circleLine = own ? '' : `\n\nIn the circle: ${people.map(p => (p.id === circle.leadId ? `${first(p.name)} (runs it)` : first(p.name))).join(', ')}`;
  return `${head}\n\n${lines.length ? lines.join('\n') : 'Nothing is on the week yet.'}${circleLine}`;
}

/** Handles WEEK, TEAM, FREE and BUSY. Returns what was done, or null if the text is something else. */
export async function circleText(from: string, text: string, eventId: string): Promise<string | null> {
  const command = readCommand(text);
  if (!command) return null;
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const { saveWeekAnswer, weekAnswers } = await import('./checkin.server');
  const { weekStart } = await import('./checkin');
  const { todayInWeek } = await import('./reminders.server');
  const [{ data: cg }, { data: asks }] = await Promise.all([
    db.from('care_caregivers').select('*'),
    db.from('care_sms_log').select('recipient').like('key', 'ask:%').like('recipient', `%|${from}`).order('created_at', { ascending: false }).limit(50),
  ]);
  // Who is this phone? People who connected it, or, while testing from one phone, people Dans has asked on it.
  let mine = (cg ?? []).filter((p: any) => toE164(p.phone) === from);
  if (!mine.length) {
    const asked = (asks ?? []).map((a: any) => parseAskRef(a.recipient)?.personId);
    mine = (cg ?? []).filter((p: any) => asked.includes(p.id)).sort((a: any, b: any) => asked.indexOf(a.id) - asked.indexOf(b.id));
    if (command.kind !== 'week') mine = mine.slice(0, 1);
  }
  if (!mine.length) return null;
  const circles = await loadCircles(db);
  // One phone can be in several circles. A TEAM message belongs to the one Dans last asked about on it.
  if (command.kind === 'team' && mine.length > 1) {
    const lastAsked = (cg ?? []).find((p: any) => p.id === parseAskRef((asks ?? [])[0]?.recipient ?? '')?.personId);
    mine = [...mine].sort((a: any, b: any) => Number(circles.of(b).id === circles.of(lastAsked ?? {}).id) - Number(circles.of(a).id === circles.of(lastAsked ?? {}).id));
  }

  if (command.kind === 'week') {
    const { data: tasks } = await db.from('care_tasks').select('*');
    const seen = new Set<string>();
    for (const me of mine as any[]) {
      const circle = circles.of(me);
      if (seen.has(circle.id)) continue;
      seen.add(circle.id);
      await sendOnce(`wh:${eventId}:week:${circle.id}`, from, weekText(patientName(circle), me, circle, inCircle(cg as any[], circle.id), inCircle(tasks as any[], circle.id)));
    }
    return 'week';
  }

  if (command.kind === 'checkin') {
    const { peopleFromRows, sendCheckinTo } = await import('./checkin.server');
    let who = (mine as any[]).find(p => p.id !== circles.of(p).leadId);
    // The lead testing from the one test phone sees the text a helper without a phone would get.
    if (!who && toE164(process.env['SMS_SANDBOX_TO']) === from) {
      const circle = circles.of(mine[0] as any);
      who = (inCircle(cg as any[], circle.id) as any[]).find(p => p.id !== circle.leadId && !p.phone);
    }
    if (!who) {
      await sendOnce(`wh:${eventId}:checkin-none`, from, 'The Monday check-in is for helpers.');
      return 'checkin';
    }
    const route = routeText(who.phone, who.name, undefined, circles.label(circles.of(who)));
    await sendCheckinTo(db as never, from, peopleFromRows([who])[0]!, undefined, route && toE164(route.to) === from ? route.prefix : '', eventId);
    return 'checkin';
  }

  if (command.kind === 'team') {
    const me = mine[0] as any;
    const circle = circles.of(me);
    let sent = 0;
    for (const p of inCircle(cg as any[], circle.id) as any[]) {
      if (p.id === me.id) continue;
      const route = routeText(p.phone, p.name, undefined, circles.label(circle));
      // While testing from one phone, people not yet connected arrive there with their name on the front.
      if (!route) continue;
      if ((await sendOnce(`wh:${eventId}:team:${p.id}`, route.to, `${route.prefix}${first(me.name)} to ${patientName(circle)}'s circle: ${command.words}`))?.ok) sent++;
    }
    await sendOnce(`wh:${eventId}:team`, from, sent ? `Sent to ${sent} ${sent === 1 ? 'person' : 'people'} in the circle.` : 'Nobody else in the circle is connected yet.');
    return 'team';
  }

  const keys = command.days.flatMap(d => command.slots.map(s => `${d}-${s}`));
  for (const me of mine as any[]) {
    const now = new Set<string>(me.availability ?? []);
    keys.forEach(k => (command.kind === 'free' ? now.add(k) : now.delete(k)));
    await db.from('care_caregivers').update({ availability: [...now].sort() }).eq('id', me.id);
    // Someone who already changed this week's times means this week too.
    const week = weekStart(todayInWeek().date);
    const answer = (await weekAnswers(db as never, week)).get(me.id);
    if (answer?.answer === 'changed' && answer.presets) {
      const these = new Set<string>(answer.presets.availability);
      keys.forEach(k => (command.kind === 'free' ? these.add(k) : these.delete(k)));
      await saveWeekAnswer(db as never, { ...answer, presets: { ...answer.presets, availability: [...these].sort() } }, circles.of(me).id);
    }
  }
  const named = `${command.days.map(d => dayNames[d]).join(', ')}${command.slots.length < 3 ? ` ${command.slots.join(' and ').toLowerCase()}` : ''}`;
  await sendOnce(`wh:${eventId}:times`, from, `Got it, ${first((mine[0] as any).name)}. You're ${command.kind} ${named}.`);
  return command.kind;
}
