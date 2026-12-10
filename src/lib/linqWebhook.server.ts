import { answerLine, askPhrase, careQuestion, leadText, passedText, whenText, whichCircleText } from './careSync.functions';
import { inCircle, loadCircles, patientName } from './circles';
import { readNumbers } from './jobList';
import { loadPrefs } from './notify.functions';
import { changeText } from './checkin';
import { askable, checkinLink, saveWeekAnswer } from './checkin.server';
import { recordAnswer, viaFor } from './answers.server';
import { readChoice, readReply, readThumb, type Answer } from './answers';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CareTask, Caregiver, Category, Help, Slot } from './assignmentEngine';
import { pickReplacement, upcomingTask } from './smartReassign';
import { currentReactions, parseAskRef, pollOptionText, routeText, sendAsk, sendOnce, toE164 } from './linq.server';

/** Standard Webhooks verification (webhook-id / webhook-timestamp / webhook-signature). */
export function verifySignature(secret: string, id: string, ts: string, body: string, header: string) {
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = secret.startsWith('whsec_') ? Buffer.from(secret.slice(6), 'base64') : Buffer.from(secret);
  const expected = Buffer.from(createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64'));
  return header.split(' ').some(part => {
    const sig = Buffer.from(part.split(',')[1] ?? '');
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  });
}

/** What came in: who answered, which message it points at (a tap or a thumb), and what they said. */
export async function readEvent(payload: any, optionText: (messageId: string, optionId: string) => Promise<string | null> = pollOptionText): Promise<{ from: string | null; messageId: string | null; answer: Answer | null; note: string; reaction?: string }> {
  const d = payload?.data ?? {};
  const type: string = payload?.event_type ?? '';
  const handle = (v: unknown) => toE164(typeof v === 'string' ? v : null);
  if (type === 'poll.vote.added') {
    const text = d.message_id && d.option_id ? await optionText(d.message_id, d.option_id) : null;
    return { from: handle(d.sender_handle?.handle), messageId: d.message_id ?? null, answer: readChoice(text), note: text ? `chose "${text.slice(0, 80)}"` : 'tapped a choice' };
  }
  if (type === 'reaction.added' || type === 'poll.reaction.added') {
    if (d.is_from_me) return { from: null, messageId: null, answer: null, note: '' };
    return { from: handle(d.from ?? d.from_handle?.handle), messageId: d.message_id ?? null, answer: readThumb(d.reaction_type), note: `reacted ${d.reaction_type ?? ''}`.trim(), reaction: String(d.reaction_type ?? '') };
  }
  if (type === 'message.received' && d.direction !== 'outbound') {
    const parts: any[] = d.parts ?? d.message?.parts ?? [];
    const text = String(parts.filter(p => p?.type === 'text').map(p => p.value).join(' ') || d.text || '').slice(0, 2000);
    const replied = d.reply_to?.message_id ?? d.reply_to?.id ?? (typeof d.reply_to === 'string' ? d.reply_to : null) ?? d.message?.reply_to?.message_id ?? null;
    return { from: handle(d.sender_handle?.handle ?? d.from), messageId: replied, answer: readReply(text), note: `wrote "${text.slice(0, 120)}"` };
  }
  return { from: null, messageId: null, answer: null, note: '' };
}

export async function handleLinqWebhook(request: Request): Promise<Response> {
  const secret = process.env['WEBHOOK_SIGNING_SECRET'] ?? process.env['LINQ_WEBHOOK_SECRET'];
  if (!secret) return Response.json({ error: 'Webhook is not configured' }, { status: 503 });
  const body = await request.text();
  if (body.length > 100000) return Response.json({ error: 'Too large' }, { status: 413 });
  const id = request.headers.get('webhook-id') ?? '';
  const ts = request.headers.get('webhook-timestamp') ?? '';
  const sig = request.headers.get('webhook-signature') ?? '';
  if (!id || !ts || !sig || !verifySignature(secret, id, ts, body, sig)) return Response.json({ error: 'Invalid signature' }, { status: 401 });

  let payload: any;
  try { payload = JSON.parse(body); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
  return handlePayload(payload, id);
}

/** Everything that happens once a message is known to be genuine. The practice screen starts here. */
export async function handlePayload(payload: any, id: string, only?: { taskId: string; personId: string }): Promise<Response> {
  const { from, messageId, answer, note, reaction } = await readEvent(payload);
  if (!from) return Response.json({ ignored: true });
  // Someone connecting their phone from the setup page. They text first, so their number is never typed in.
  if (!only && payload.event_type === 'message.received') {
    const { connectPhone } = await import('./setup.server');
    const connected = await connectPhone(from, note, id);
    if (connected) return Response.json({ connected });
    // WEEK, FREE and BUSY work any time, outside of an ask.
    const { circleText } = await import('./circleText.server');
    const said = String((payload.data?.parts ?? payload.data?.message?.parts ?? []).filter((p: any) => p?.type === 'text').map((p: any) => p.value).join(' ') || payload.data?.text || '');
    const handled = await circleText(from, said.slice(0, 200), id);
    if (handled) return Response.json({ command: handled });
  }
  // A thumb that was changed to another thumb: only the one on the message now counts.
  if (!only && reaction !== undefined && messageId) {
    const now = await currentReactions(messageId);
    if (now && !now.includes(reaction)) return Response.json({ ignored: true, replaced: true });
  }

  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const [{ data: cg }, { data: rows }] = await Promise.all([db.from('care_caregivers').select('*'), db.from('care_tasks').select('*')]);
  const circles = await loadCircles(db);
  const everyone: Caregiver[] = (cg ?? []).map(c => ({ id: c.id, name: c.name, initials: '', role: 'Secondary Caregiver', visibility: 'Task-only', cap: c.cap, availability: c.availability, ...(c.phone ? { contact: c.phone } : {}), ...(c.helps ? { helps: c.helps as Help[] } : {}) }));
  const everyTask: CareTask[] = (rows ?? []).map(t => ({ id: t.id, title: t.title, category: t.category as Category, day: t.day, slot: t.slot as Slot, time: t.time, duration: 0, owner: t.owner ?? undefined, status: t.status as CareTask['status'], approved: true, published: t.published, notes: '', declinedBy: t.declined_by }));

  // Which ask is this an answer to? A tap or a thumb points at its message. A typed reply answers the latest ask sent to that phone.
  const byMessage = messageId ? (await db.from('care_sms_log').select('recipient').eq('key', `ask:${messageId}`).limit(1)).data : null;
  const typed = payload.event_type === 'message.received';
  const { data: asked } = byMessage?.length || !typed
    ? { data: byMessage }
    : await db.from('care_sms_log').select('recipient').like('key', 'ask:%').like('recipient', `%|${from}`).order('created_at', { ascending: false }).limit(1);
  const ref = only ? { ...only, to: from, kind: 'helper' as const } : asked?.[0] ? parseAskRef(asked[0].recipient) : null;
  // A typed word with nothing to point at, from a phone that holds more than one circle, could mean either.
  if (!only && typed && !messageId && answer && circles.all.length > 1) {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { data: recent } = await db.from('care_sms_log').select('recipient').like('key', 'ask:%').like('recipient', `%|${from}`).gte('created_at', since);
    const open = new Set((recent ?? []).map(r => parseAskRef(r.recipient)?.personId).filter(Boolean).map(p => circles.of(cg?.find(c => c.id === p)).id));
    if (open.size > 1) {
      await sendOnce(`wh:${id}:which`, from, whichCircleText);
      return Response.json({ ignored: true, unclear: true });
    }
  }
  let person = ref ? everyone.find(p => p.id === ref.personId) : undefined;
  let task = ref ? everyTask.find(t => t.id === ref.taskId) : undefined;
  if (!ref && typed && !messageId) {
    person = everyone.find(p => toE164(p.contact) === from);
    task = person ? upcomingTask(person.id, everyTask) : undefined;
  }
  // From here on, only the circle this person belongs to.
  const circle = circles.of(cg?.find(c => c.id === person?.id));
  const people = everyone.filter(p => inCircle(cg, circle.id).some(c => c.id === p.id));
  const tasks = everyTask.filter(t => inCircle(rows, circle.id).some(r => r.id === t.id));
  const leadId = circle.leadId;
  const label = circles.label(circle);
  const reach = (p: Caregiver) => routeText(p.contact, p.name, undefined, label);
  const log = (title: string, detail: string) => db.from('care_activity').insert({ title, detail, circle: circle.id });
  // The Monday check-in. Yes keeps last week's answers for this week. Change sends the page.
  if (ref?.kind === 'checkin' && person) {
    const name = person.name.split(' ')[0] ?? person.name;
    if (answer === 'yes') {
      await saveWeekAnswer(db, { person: person.id, week: ref.taskId, answer: 'same' }, circle.id);
      await sendOnce(`wh:${id}:checkin`, from, `Thank you, ${name}. Same as last week.`);
      return Response.json({ checkin: 'same' });
    }
    if (answer === 'pass') {
      await sendOnce(`wh:${id}:checkin`, from, changeText(person.name, checkinLink(person.id)));
      return Response.json({ checkin: 'change' });
    }
    return Response.json({ ignored: true });
  }
  if (!person) return Response.json({ ignored: true });
  const lead = people.find(p => p.id === leadId);
  const isReaction = payload.event_type === 'reaction.added' || payload.event_type === 'poll.reaction.added';
  const via = viaFor(payload.event_type);

  // An answer to a numbered list: all of it, or the numbers given. Each job is then handled on its own.
  const ids = ref?.kind === 'helper' ? ref.taskId.split(',') : [];
  const said = typed ? String((payload.data?.parts ?? []).map((p: any) => p?.value ?? '').join(' ')) : '';
  const numbers = !only && ids.length ? readNumbers(said) : [];
  if (!only && answer && (ids.length > 1 || numbers.length)) {
    const name = person.name.split(' ')[0] ?? person.name;
    const wrong = numbers.filter(n => n < 1 || n > ids.length);
    if (wrong.length) {
      await sendOnce(`wh:${id}:range`, from, `There's no ${wrong[0]} on your list. It goes from 1 to ${ids.length}.`);
      return Response.json({ changed: false });
    }
    const theirs = (t: CareTask | undefined) => !!t && t.owner === person!.id && t.status !== 'done';
    const picked = (numbers.length ? numbers.map(n => ids[n - 1]!) : ids)
      .map(i => tasks.find(t => t.id === i))
      .filter((t): t is CareTask => theirs(t) && (numbers.length > 0 || t!.status === 'assigned'));
    if (!picked.length) {
      await sendOnce(`wh:${id}:none`, from, `Thanks, ${name}. You have nothing waiting on you right now.`);
      return Response.json({ changed: false });
    }
    for (const t of picked) await handlePayload(payload, `${id}:${t.id}`, { taskId: t.id, personId: person.id });
    const waiting = ids.flatMap((i, n) => {
      const t = tasks.find(x => x.id === i);
      return theirs(t) && t!.status === 'assigned' && !picked.includes(t!) ? [n + 1] : [];
    });
    const one = picked.length === 1 ? `${askPhrase(picked[0]!.title, patientName(circle))}, ${whenText({ day: picked[0]!.day, time: picked[0]!.time, id: picked[0]!.id })}` : '';
    const done = answer === 'yes'
      ? `Thank you, ${name}. ${one ? `Yours: ${one}.` : `All ${picked.length} are yours.`}`
      : `No problem, ${name}. ${one ? `I've taken this off you: ${one}.` : `I've taken those ${picked.length} off you.`}`;
    await sendOnce(`wh:${id}:list`, from, `${done}${waiting.length ? ` Still waiting on ${waiting.join(' and ')}.` : ''}`);
    return Response.json({ changed: true, tasks: picked.map(t => t.id) });
  }

  // The lead answering Dans's suggestion: "Nancy is free then. Ask Nancy?"
  if (ref?.kind === 'lead') {
    const who = person.name.split(' ')[0];
    if (!task || !answer) {
      if (task && !isReaction) {
        await log('Reply about an open task', `${lead?.name.split(' ')[0] ?? 'The lead'} ${note} about "${task.title}". Dans did not change anything.`);
        await recordAnswer(db, { personId: leadId, taskId: task.id, answer: 'other', via, note });
      }
      return Response.json({ ignored: true });
    }
    await recordAnswer(db, { personId: leadId, taskId: task.id, answer, via, note: person.id === leadId ? 'take it' : `asked about ${person.id}` });
    if (task.owner || task.status === 'done') return Response.json({ changed: false });
    if (answer === 'pass') {
      await sendOnce(`wh:${id}:leadpass`, from, `OK. It's open in Dans for you to pick someone.`);
      return Response.json({ changed: false });
    }
    if (person.id === leadId) {
      await db.from('care_tasks').update({ owner: person.id, status: 'accepted', updated_at: new Date().toISOString() }).eq('id', task.id);
      await log(`${who} took it`, `${person.name} took "${task.title}" (${whenText({ day: task.day, time: task.time, id: task.id })}) because nobody else was free.`);
      await sendOnce(`wh:${id}:leadtook`, from, `Thank you, ${who}. It's yours.`);
      return Response.json({ changed: true, task: task.id, to: person.id });
    }
    await db.from('care_tasks').update({ owner: person.id, status: 'assigned', updated_at: new Date().toISOString() }).eq('id', task.id);
    await log(`Asked ${who}`, `${lead?.name.split(' ')[0] ?? 'The lead'} said yes. Dans asked ${person.name} about "${task.title}" (${whenText({ day: task.day, time: task.time, id: task.id })}).`);
    const route = reach(person);
    if (route) await sendAsk(`wh:${id}:new`, route.to, route.prefix + careQuestion('reassigned', person.name, task.title, { day: task.day, time: task.time, id: task.id }, patientName(circle)), answerLine, task.id, person.id);
    await sendOnce(`wh:${id}:leadyes`, from, `Done. I asked ${who}.`);
    return Response.json({ changed: true, task: task.id, to: person.id });
  }

  const first = person.name.split(' ')[0];
  if (!answer) {
    // Not a yes or a pass (a question, another reaction, a choice they added). Leave it for the lead to read.
    if (!isReaction) {
      await log(`${first} replied by text`, `${person.name} ${note}${task ? ` about "${task.title}"` : ''}. Dans did not change anything.`);
      await recordAnswer(db, { personId: person.id, taskId: task?.id, answer: 'other', via, note });
    }
    return Response.json({ ignored: true, noted: true });
  }
  if (!task || task.owner !== person.id || task.status === 'done') {
    await recordAnswer(db, { personId: person.id, taskId: task?.id, answer, via, note: 'task was no longer theirs' });
    if (!messageId) await sendOnce(`wh:${id}:none`, from, `Thanks, ${first}. You have nothing waiting on you right now.`);
    return Response.json({ changed: false });
  }
  await recordAnswer(db, { personId: person.id, taskId: task.id, answer, via });
  const at = { day: task.day, time: task.time, id: task.id };
  const when = whenText(at);

  if (answer === 'yes') {
    const already = task.status === 'accepted';
    if (!already) {
      await db.from('care_tasks').update({ status: 'accepted', updated_at: new Date().toISOString() }).eq('id', task.id);
      await log(`${first} said yes`, `${person.name} took "${task.title}" (${when}).`);
    }
    if (!only) await sendOnce(`wh:${id}:yes`, from, already ? `Thank you, ${first}.` : `Thank you, ${first}. It's yours.`);
    return Response.json({ changed: !already, task: task.id, status: 'accepted' });
  }

  // A pass. Dans finds the next free person (never the lead). By default it asks them straight away.
  // With "Check with me first" on, the task opens and the lead is asked before anyone else is.
  const prefs = await loadPrefs(db, circle.id);
  const open = await askable(db, circle.id, inCircle(cg, circle.id));
  const next = pickReplacement(task, person.id, open.filter(p => p.id !== leadId), tasks);
  const declined = [...(task.declinedBy ?? []), person.id];
  const leadRoute = lead ? reach(lead) : null;
  const nextRoute = next ? reach(next) : null;

  if (prefs.pass === 'auto' && next) {
    await db.from('care_tasks').update({ owner: next.id, status: 'assigned', declined_by: declined, updated_at: new Date().toISOString() }).eq('id', task.id);
    await log(`${first} passed, asked ${next.name.split(' ')[0]}`, `${person.name} passed on "${task.title}" (${when}). Dans asked ${next.name}.`);
    if (!only) await sendOnce(`wh:${id}:orig`, from, `No problem, ${first}. I'll ask someone else.`);
    if (nextRoute) await sendAsk(`wh:${id}:new`, nextRoute.to, nextRoute.prefix + careQuestion('reassigned', next.name, task.title, at, patientName(circle)), answerLine, task.id, next.id);
    if (prefs.passed && lead && leadRoute) await sendOnce(`wh:${id}:lead`, leadRoute.to, leadRoute.prefix + passedText(lead.name, person.name, task.title, at, next.name, patientName(circle)));
    return Response.json({ changed: true, task: task.id, asked: next.id });
  }

  await db.from('care_tasks').update({ owner: null, status: 'unclaimed', declined_by: declined, updated_at: new Date().toISOString() }).eq('id', task.id);
  await log(`${first} passed`, `${person.name} passed on "${task.title}" (${when}).${next ? ` ${next.name} is free then.` : ' Nobody else is free then.'}`);
  if (!only) await sendOnce(`wh:${id}:orig`, from, `No problem, ${first}. I'll let ${lead?.name.split(' ')[0] ?? 'the family'} know.`);
  if (lead && leadRoute && (next || prefs.nobody)) {
    const text = leadRoute.prefix + leadText(lead.name, person.name, task.title, at, next?.name, patientName(circle));
    if (next) await sendAsk(`wh:${id}:lead`, leadRoute.to, text, answerLine, task.id, next.id, 'lead');
    else await sendAsk(`wh:${id}:lead`, leadRoute.to, text, answerLine, task.id, leadId, 'lead');
  }
  return Response.json({ changed: true, task: task.id, suggested: next?.id ?? null });
}
