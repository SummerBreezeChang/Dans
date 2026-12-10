import { addedTitle, declinedTitle, deriveRequests, noteTitle, resolutionDetail } from './requests';
import { whenText } from './careSync.functions';
import { byWhen, homeCircle, inCircle, loadCircles, patientName } from './circles';
import { practice } from './practice/context.server';
import { parseAskRef, routeText, sendCard, sendOnce, toE164 } from './linq.server';

// Three things anyone in a circle can text at any time:
//   WEEK                      who is doing what
//   TEAM running late         passes the words to everyone else in the circle
//   FREE tue morning / BUSY thu   change the times they can be asked
// No AI: a few words, read the same way every time.

const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const slots = ['Morning', 'Afternoon', 'Evening'] as const;

export type CircleCommand = { kind: 'week' } | { kind: 'checkin' } | { kind: 'mayaCheckin' } | { kind: 'mayaWeek'; answer: 'same' | 'changed' | 'none' } | { kind: 'away'; name: string | null } | { kind: 'maya'; words: string } | { kind: 'request'; add: boolean } | { kind: 'team'; words: string } | { kind: 'free' | 'busy'; days: number[]; slots: string[] };

export function readCommand(text: string): CircleCommand | null {
  const said = text.replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  const team = /^team\b[\s:,-]*([\s\S]+)$/i.exec(said);
  if (team) return { kind: 'team', words: team[1]!.slice(0, 300) };
  const t = said.toLowerCase().replace(/[.!?]+$/, '');
  if (/^(monday|check ?-?in)$/.test(t)) return { kind: 'checkin' };
  if (t === 'maya monday') return { kind: 'mayaCheckin' };
  if (t === 'same') return { kind: 'mayaWeek', answer: 'same' };
  if (t === 'change') return { kind: 'mayaWeek', answer: 'changed' };
  if (/^no help( this week)?$/.test(t)) return { kind: 'mayaWeek', answer: 'none' };
  // "I'm away this week", or the lead saying it for someone: "Nancy is away".
  const away = /^(?:(?:i'?m|i am) |([a-z]+) is )?(?:away|not available|unavailable|out of town|travell?ing|can[’']?t help)(?: this week)?(?: for work)?$/.exec(t.replace(/’/g, "'"));
  if (away) return { kind: 'away', name: away[1] ?? null };
  const maya = /^maya\s*:\s*(.{3,200})$/is.exec(said.trim());
  if (maya) return { kind: 'maya', words: maya[1]!.trim() };
  if (t === 'add' || t === 'skip') return { kind: 'request', add: t === 'add' };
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
  const circleLine = own ? '' : `\n\nIn the care team: ${people.map(p => (p.id === circle.leadId ? `${first(p.name)} (runs it)` : first(p.name))).join(', ')}`;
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
  // On the practice screen Maya has a phone. What Maya sends is handled for the lead.
  const fromMaya = practice()?.mayaPhone === from;
  if (fromMaya) mine = (cg ?? []).filter((p: any) => p.id === 'summer');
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

  if (command.kind === 'away') {
    const lead = (mine as any[]).find(p => p.id === circles.of(p).leadId);
    let who = command.name
      ? lead && (inCircle(cg as any[], circles.of(lead).id) as any[]).find(p => first(p.name).toLowerCase() === command.name)
      : (mine as any[]).find(p => p.id !== circles.of(p).leadId);
    if (!who || who.id === circles.of(who).leadId) {
      await sendOnce(`wh:${eventId}:away-who`, from, lead ? 'Who is away? Text their name, like "Nancy is away".' : "I couldn't find that name in your care team.");
      return 'away';
    }
    const circle = circles.of(who);
    await saveWeekAnswer(db as never, { person: who.id, week: weekStart(todayInWeek().date), answer: 'none' }, circle.id);
    const { releaseWeek } = await import('./flow.server');
    const r = await releaseWeek(db as never, circle, who.id);
    // The lead gets the full list from releaseWeek. The person who is away only needs to know it is handled.
    if (!lead) await sendOnce(`wh:${eventId}:away`, from, `Got it, ${first(who.name)}. You're off this week${r.moved + r.open ? ' and your jobs are being passed on' : ''}.`);
    else if (!(r.moved + r.open)) await sendOnce(`wh:${eventId}:away`, from, `Got it. ${first(who.name)} is off this week and had no jobs to move.`);
    return 'away';
  }

  if (command.kind === 'mayaCheckin' || command.kind === 'mayaWeek') {
    // Maya has no phone of her own yet, so the lead's phone speaks for her.
    const lead = (mine as any[]).find(p => p.id === circles.of(p).leadId && circles.of(p).id === homeCircle);
    if (!lead) return null;
    const { changeWeekLink, mayaWasAsked, saveMayaWeek, sendMayaCheckin } = await import('./maya.server');
    if (command.kind === 'mayaCheckin') {
      await sendMayaCheckin(db as never, `test-${eventId}`);
      return 'mayaCheckin';
    }
    if (!(await mayaWasAsked(db as never))) return null;
    if (command.answer === 'changed') await sendCard(`wh:${eventId}:maya-week`, from, changeWeekLink);
    else {
      const saved = await saveMayaWeek(db as never, command.answer);
      await sendOnce(`wh:${eventId}:maya-week`, from, !saved ? "That didn't save. Try again." : command.answer === 'same' ? 'Same as usual. Rest well, Maya.' : 'A quiet week. Dans checks with you again next Monday.');
    }
    return 'mayaWeek';
  }

  if (command.kind === 'maya' || command.kind === 'request') {
    const lead = (mine as any[]).find(p => p.id === circles.of(p).leadId && circles.of(p).id === homeCircle);
    if (!lead) return null;
    const circle = circles.of(lead);
    if (command.kind === 'maya') {
      await db.from('care_activity').insert({ title: noteTitle, detail: command.words, circle: circle.id });
      const { readRequest, requestTitle } = await import('./requests');
      const g = readRequest(command.words);
      if (fromMaya) await sendOnce(`wh:${eventId}:maya-ack`, from, `Sent. ${first(lead.name)} will see it.`);
      await sendOnce(`wh:${eventId}:maya`, fromMaya ? toE164(lead.phone) ?? from : from, `${first(lead.name)}, Maya asks: ${command.words}\n\nI'd add "${requestTitle[g.help]}", ${whenText({ day: g.day, time: g.time })}. Reply ADD or SKIP.`);
      return 'maya';
    }
    const { data: log } = await db.from('care_activity').select('id,title,detail,created_at').eq('circle', circle.id).order('created_at', { ascending: false }).limit(200);
    const waiting = deriveRequests((log ?? []) as never).find(r => r.status === 'waiting');
    if (!waiting) {
      await sendOnce(`wh:${eventId}:request-none`, from, 'Nothing from Maya is waiting.');
      return 'request';
    }
    let line = 'OK, not this time.';
    let taskId: string | undefined;
    if (command.add) {
      const { addRequest } = await import('./flow.server');
      const made = await addRequest(db as never, circle, waiting.text);
      if (!made) {
        await sendOnce(`wh:${eventId}:request-failed`, from, "That didn't save. Reply ADD to try again.");
        return 'request';
      }
      taskId = made.taskId;
      line = made.who ? `Added "${made.title}", ${made.when}. I asked ${made.who}.` : `Added "${made.title}", ${made.when}. Nobody is free then, so it's open.`;
    }
    await db.from('care_activity').insert({ title: command.add ? addedTitle : declinedTitle, detail: resolutionDetail(waiting.id, taskId), circle: circle.id });
    await sendOnce(`wh:${eventId}:request`, from, line);
    return 'request';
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
      if ((await sendOnce(`wh:${eventId}:team:${p.id}`, route.to, `${route.prefix}${first(me.name)} to ${patientName(circle)}'s care team: ${command.words}`))?.ok) sent++;
    }
    await sendOnce(`wh:${eventId}:team`, from, sent ? `Sent to ${sent} ${sent === 1 ? 'person' : 'people'} in the care team.` : 'Nobody else in the care team is connected yet.');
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
