import { createHash } from 'node:crypto';
import { practice } from './practice/context.server';
import { byWhen, loadCircles, patientName } from './circles';
import { listAnswerLine, listQuestion } from './jobList';

export function toE164(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (raw.trim().startsWith('+')) return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

/**
 * Where a text for this person should go.
 * Someone with a phone saved is texted there, directly. That is how a teammate joins the test.
 * Everyone else goes to the one SMS_SANDBOX_TO phone, tagged with who it was meant for,
 * so a whole circle can be tested from a single number. With neither, nobody is texted.
 */
export function routeText(phone: string | null | undefined, name: string, sandbox: string | undefined = process.env['SMS_SANDBOX_TO'], circle?: string) {
  const own = toE164(phone);
  if (own) return { to: own, prefix: '' };
  const test = toE164(sandbox);
  return test ? { to: test, prefix: circle ? `[${circle} \u00b7 ${name.split(' ')[0]}] ` : `[To ${name.split(' ')[0]}] ` } : null;
}

/** Deterministic UUID so retries of the same logical message never double-send. */
export function keyToUuid(key: string) {
  const h = createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function sendLinq(to: string, message: string, idempotencyKey: string): Promise<{ ok: boolean; status?: number }> {
  const sealed = practice();
  if (sealed) { sealed.sent.push({ to, text: message }); return { ok: true }; }
  const apiToken = process.env['LINQ_API_TOKEN'];
  const from = toE164(process.env['LINQ_FROM_NUMBER']);
  const recipient = toE164(to);
  if (!apiToken || !from || !recipient) return { ok: false };
  try {
    const res = await fetch('https://api.linqapp.com/api/partner/v3/chats', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [recipient], message: { parts: [{ type: 'text', value: message }], idempotency_key: idempotencyKey } }),
      signal: AbortSignal.timeout(15000),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false };
  }
}

/** Sends at most once per logical key, recorded in the SMS log. */
export async function sendOnce(key: string, to: string, message: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { error } = await supabaseAdmin.from('care_sms_log').insert({ key, recipient: to });
  if (error) return { ok: false, duplicate: true };
  const result = await sendLinq(to, message, keyToUuid(key));
  await supabaseAdmin.from('care_sms_log').update({ ok: result.ok }).eq('key', key);
  return result;
}

const api = 'https://api.linqapp.com/api/partner/v3';

async function post(path: string, body: unknown): Promise<{ ok: boolean; status?: number; json: any }> {
  const sealed = practice();
  if (sealed) {
    const b = body as { to?: string[]; message?: { parts?: { type: string; value: string }[] } };
    const part = b.message?.parts?.[0];
    if (b.to?.[0] && part) sealed.sent.push(part.type === 'link' ? { to: b.to[0], link: part.value } : { to: b.to[0], text: part.value });
    return { ok: true, json: { message_id: `practice-${sealed.sent.length}-${Math.random().toString(36).slice(2)}` } };
  }
  const apiToken = process.env['LINQ_API_TOKEN'];
  if (!apiToken) return { ok: false, json: null };
  try {
    const res = await fetch(api + path, { method: 'POST', headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) };
  } catch {
    return { ok: false, json: null };
  }
}

/** Reads one option's text from a poll, so a vote can be understood. */
export async function pollOptionText(messageId: string, optionId: string): Promise<string | null> {
  if (practice()) return null;
  const apiToken = process.env['LINQ_API_TOKEN'];
  if (!apiToken) return null;
  try {
    const res = await fetch(`${api}/messages/${messageId}/poll`, { headers: { Authorization: `Bearer ${apiToken}` }, signal: AbortSignal.timeout(15000) });
    const j: any = await res.json();
    return (j?.poll?.options ?? []).find((o: any) => o.option_id === optionId)?.text ?? null;
  } catch {
    return null;
  }
}

/** What an ask was about, stored beside the text log so an answer can find its task. */
export type AskKind = 'helper' | 'lead' | 'checkin';
export const askRef = (taskId: string, personId: string, to: string, kind: AskKind = 'helper') => `${kind === 'helper' ? '' : `${kind}:`}${taskId}|${personId}|${to}`;
/** personId is who the ask is about: the helper being asked, or for a lead ask, the helper Dans suggests. */
export function parseAskRef(ref: string) {
  const kind: AskKind = ref.startsWith('lead:') ? 'lead' : ref.startsWith('checkin:') ? 'checkin' : 'helper';
  const [taskId, personId, to] = ref.replace(/^(lead|checkin):/, '').split('|');
  return taskId && personId && to ? { taskId, personId, to, kind } : null;
}

/**
 * Sends an ask as one message: the question, a blank line, then how to answer (thumb or one word).
 * Summer chose this over tappable poll choices on 2026-11-16: polls show a blank box on older iPhones
 * and let helpers add their own choices. At most once per key. Remembers which task the message was about.
 */
export async function sendAsk(key: string, to: string, question: string, typedAnswers: string, taskId: string, personId: string, kind: AskKind = 'helper') {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const from = practice() ? '+14155550199' : toE164(process.env['LINQ_FROM_NUMBER']);
  const recipient = toE164(to);
  if (!from || !recipient) return { ok: false };
  const { error } = await supabaseAdmin.from('care_sms_log').insert({ key, recipient });
  if (error) return { ok: false, duplicate: true };

  // More than one job waiting on this person: ask about all of them in one numbered list.
  let ids = taskId;
  if (kind === 'helper' && !key.startsWith('remind:')) {
    const { data } = await supabaseAdmin.from('care_tasks').select('id,title,day,time,circle').eq('owner', personId).eq('status', 'assigned').eq('published', true);
    const waiting = [...(data ?? [])].sort(byWhen);
    if (waiting.length > 1 && waiting.some(t => t.id === taskId)) {
      const { data: who } = await supabaseAdmin.from('care_caregivers').select('name').eq('id', personId).maybeSingle();
      const circle = (await loadCircles(supabaseAdmin)).of(waiting[0] as { circle?: string });
      const tag = /^\[[^\]]*\]\s*/.exec(question)?.[0] ?? '';
      question = tag + listQuestion(who?.name ?? personId, waiting, patientName(circle));
      typedAnswers = listAnswerLine;
      ids = waiting.map(t => t.id).join(',');
    }
  }

  const first = await post('/chats', { from, to: [recipient], message: { parts: [{ type: 'text', value: `${question}\n\n${typedAnswers}` }], idempotency_key: keyToUuid(key) } });
  await supabaseAdmin.from('care_sms_log').update({ ok: first.ok }).eq('key', key);
  if (!first.ok) return { ok: false, ...(first.status ? { status: first.status } : {}) };

  const questionId: string | undefined = first.json?.chat?.message?.id ?? first.json?.message?.id ?? first.json?.message_id;
  const ref = askRef(ids, personId, recipient, kind);
  const rows = [{ key: `ask:${questionId ?? key}`, recipient: ref, ok: true }];
  await supabaseAdmin.from('care_sms_log').upsert(rows, { onConflict: 'key' });
  return { ok: true };
}

/** A link on its own, which iMessage draws as a card with the page's picture. At most once per key. */
export async function sendCard(key: string, to: string, url: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const from = practice() ? '+14155550199' : toE164(process.env['LINQ_FROM_NUMBER']);
  const recipient = toE164(to);
  if (!from || !recipient) return { ok: false };
  const { error } = await supabaseAdmin.from('care_sms_log').insert({ key, recipient });
  if (error) return { ok: false, duplicate: true };
  const sent = await post('/chats', { from, to: [recipient], message: { parts: [{ type: 'link', value: url }], idempotency_key: keyToUuid(key) } });
  await supabaseAdmin.from('care_sms_log').update({ ok: sent.ok }).eq('key', key);
  return { ok: sent.ok };
}

/** The reactions on a message right now, from people other than us. null if Linq cannot be reached. */
export async function currentReactions(messageId: string): Promise<string[] | null> {
  if (practice()) return null;
  const apiToken = process.env['LINQ_API_TOKEN'];
  if (!apiToken) return null;
  try {
    const res = await fetch(`${api}/messages/${messageId}`, { headers: { Authorization: `Bearer ${apiToken}` }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const j: any = await res.json();
    const parts: any[] = j?.parts ?? j?.message?.parts ?? [];
    return parts.flatMap(p => p?.reactions ?? []).filter((r: any) => r && !r.is_me).map((r: any) => String(r.type ?? r.reaction_type));
  } catch {
    return null;
  }
}
