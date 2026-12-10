import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleLinqWebhook } from './linqWebhook.server';
import { routeText } from './linq.server';
import { readReply } from './answers';

// Two circles on one test phone. An answer in one must never touch the other.
type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let change: Row | null = null;
  const rows = () => (tables[table] ??= []).filter(r => filters.every(f => f(r)));
  const done = () => {
    const found = rows();
    if (change) found.forEach(r => Object.assign(r, change));
    return { data: found, error: null };
  };
  const q: any = {
    select: () => q,
    eq: (k: string, v: unknown) => (filters.push(r => r[k] === v), q),
    like: (k: string, v: string) => (filters.push(r => new RegExp('^' + v.split('%').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(String(r[k]))), q),
    gte: () => q,
    in: () => q,
    order: () => q,
    limit: () => q,
    maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
    update: (v: Row) => ((change = v), q),
    insert: (v: Row | Row[]) => {
      const list = (tables[table] ??= []);
      if (Array.isArray(v)) return (list.push(...v.map(r => ({ ...r }))), Promise.resolve({ error: null }));
      if (v['key'] && list.some(r => r['key'] === v['key'])) return Promise.resolve({ error: { code: '23505' } });
      list.push({ ...v });
      return Promise.resolve({ error: null });
    },
    upsert: (v: Row[]) => ((tables[table] ??= []).push(...v), Promise.resolve({ error: null })),
    then: (ok: any, no: any) => Promise.resolve(done()).then(ok, no),
  };
  return q;
}
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { from: (t: string) => query(t) } }));

const phone = '+14155550100';
let texts: string[] = [];

beforeEach(() => {
  texts = [];
  const everyTime = [0, 1, 2, 3, 4, 5, 6].flatMap(d => ['Morning', 'Afternoon', 'Evening'].map(s => `${d}-${s}`));
  const person = (id: string, name: string, circle: string) => ({ id, name, circle, phone: null, cap: 7, availability: everyTime, helps: null });
  const task = (id: string, owner: string, circle: string) => ({ id, owner, circle, title: 'Ride to radiation', day: 1, slot: 'Morning', time: '10:00 AM', status: 'assigned', category: 'Rides to & from Appointments', published: true, declined_by: [] });
  tables = {
    care_circles: [{ id: 'a', patient: 'Maya A', lead_id: 'summer' }, { id: 'b', patient: 'Maya B', lead_id: 'bdev' }],
    care_caregivers: [person('summer', 'Summer', 'a'), person('henry', 'Henry', 'a'), person('bdev', 'Dev', 'b'), person('bana', 'Ana', 'b'), person('btom', 'Tom', 'b')],
    care_tasks: [task('task-1', 'henry', 'a'), task('b-task-1', 'bana', 'b')],
    care_activity: [],
    care_answers: [],
    care_sms_log: [
      { key: 'ask:m-a', recipient: `task-1|henry|${phone}` },
      { key: 'ask:m-b', recipient: `b-task-1|bana|${phone}` },
    ],
  };
  vi.stubEnv('LINQ_WEBHOOK_SECRET', 'secret');
  vi.stubEnv('LINQ_API_TOKEN', 'token');
  vi.stubEnv('LINQ_FROM_NUMBER', '+14155550199');
  vi.stubEnv('SMS_SANDBOX_TO', phone);
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: any) => {
    if (init?.body) texts.push(JSON.parse(init.body).message.parts[0].value);
    return new Response(JSON.stringify({ message_id: `sent-${texts.length}`, parts: [] }), { status: 200 });
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function incoming(id: string, data: Row, type = 'message.received') {
  const body = JSON.stringify({ event_type: type, data });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', Buffer.from('secret')).update(`${id}.${ts}.${body}`).digest('base64');
  return new Request('http://x/api/public/linq-webhook', { method: 'POST', body, headers: { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` } });
}
const taskNow = (id: string) => tables['care_tasks']!.find(t => t['id'] === id)!;
const typed = (text: string, replyTo?: string) => ({ sender_handle: { handle: phone }, parts: [{ type: 'text', value: text }], ...(replyTo ? { reply_to: { message_id: replyTo } } : {}) });

describe('circles on one phone', () => {
  it('a reply to the Maya B question changes only Maya B', async () => {
    await handleLinqWebhook(incoming('1', typed('yes', 'm-b')));
    expect(taskNow('b-task-1')['status']).toBe('accepted');
    expect(taskNow('task-1')['status']).toBe('assigned');
    expect(tables['care_activity']!.every(a => a['circle'] === 'b')).toBe(true);
  });

  it('a pass in Maya B only asks someone in Maya B, and never its lead', async () => {
    await handleLinqWebhook(incoming('2', typed('pass', 'm-b')));
    expect(taskNow('b-task-1')['owner']).toBe('btom');
    expect(taskNow('task-1')['owner']).toBe('henry');
    expect(texts.some(t => t.startsWith('[Maya B · Tom] '))).toBe(true);
  });

  it('asks which one when a bare yes could mean two circles', async () => {
    await handleLinqWebhook(incoming('3', typed('yes')));
    expect(taskNow('b-task-1')['status']).toBe('assigned');
    expect(taskNow('task-1')['status']).toBe('assigned');
    expect(texts).toEqual([expect.stringContaining('more than one circle')]);
  });

  it('labels a test text with the circle, and still reads an answer that quotes the label', () => {
    expect(routeText(null, 'Ana Lee', phone, 'Maya B')).toEqual({ to: phone, prefix: '[Maya B · Ana] ' });
    expect(readReply('[Maya B · Ana] yes')).toBe('yes');
  });
});

describe('a circle made on the setup page', () => {
  const connectText = async (id: string, name: string) => decodeURIComponent((await import('./setup.server')).connectLink(id, name)!.split('body=')[1]!);
  const words = (text: string) => ({ sender_handle: { handle: '+14155550123' }, parts: [{ type: 'text', value: text }] });

  it('stays closed without the setup code, and refuses a wrong one', async () => {
    const { createCircle } = await import('./setup.server');
    const input = { code: 'open-sesame', patient: 'Rosa', lead: 'Sam', helpers: ['Jo'] };
    expect(await createCircle(input)).toEqual({ ok: false, reason: 'code' });
    vi.stubEnv('SETUP_CODE', 'something-else');
    expect(await createCircle(input)).toEqual({ ok: false, reason: 'code' });
  });

  it('saves a phone only from that person\'s own text, then asks them by name', async () => {
    vi.stubEnv('SETUP_CODE', 'open-sesame');
    tables['care_settings'] = [{ id: 1, live_sms: true }];
    const { createCircle, addNeed, allowed, circleView } = await import('./setup.server');
    const made = await createCircle({ code: 'open-sesame', patient: 'Rosa', lead: 'Sam', helpers: ['Jo'] });
    if (!made.ok) throw new Error('not made');
    expect(allowed('lead', made.circle, made.key)).toBe(true);
    expect(allowed('yes', made.circle, made.key)).toBe(false);
    const jo = tables['care_caregivers']!.find(p => p['name'] === 'Jo')!;
    jo['availability'] = ['1-Morning'];

    const real = await connectText(jo['id'], 'Jo');
    await handleLinqWebhook(incoming('c1', words(real.replace(/-[0-9a-f]{16}/, '-0000000000000000'))));
    expect(jo['phone']).toBeNull();
    await handleLinqWebhook(incoming('c2', words(real)));
    expect(jo['phone']).toBe('+14155550123');

    expect(await addNeed(made.circle, 'ride', 1, 'Morning')).toEqual({ ok: true, asked: 'Jo', sent: true });
    expect(texts.at(-1)).toContain('Jo, can you drive Rosa to an appointment Tue, Nov 17 at 10:00 AM?');
    expect((await circleView(made.circle))!.needs).toHaveLength(1);
    expect(tables['care_tasks']!.find(t => t['id'] === 'task-1')!['owner']).toBe('henry');
  });
});
