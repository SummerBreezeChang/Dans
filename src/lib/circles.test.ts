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
  let remove = false;
  const rows = () => (tables[table] ??= []).filter(r => filters.every(f => f(r)));
  const done = () => {
    const found = rows();
    if (change) found.forEach(r => Object.assign(r, change));
    if (remove) tables[table] = (tables[table] ?? []).filter(r => !found.includes(r));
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
    delete: () => ((remove = true), q),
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
    expect(texts).toEqual([expect.stringContaining('more than one care team')]);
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
    const { whenText } = await import('./careSync.functions');
    expect(texts.at(-1)).toContain(`Jo, can you drive Rosa to an appointment ${whenText({ day: 1, time: '10:00 AM', id: 'abcdefgh-task-1' })}?`);
    expect((await circleView(made.circle))!.needs).toHaveLength(1);
    expect(tables['care_tasks']!.find(t => t['id'] === 'task-1')!['owner']).toBe('henry');
  });
});

describe('the story by text', () => {
  const from = (text: string) => ({ sender_handle: { handle: phone }, parts: [{ type: 'text', value: text }] });

  it('reads a few words and nothing else', async () => {
    const { readCommand } = await import('./circleText.server');
    expect(readCommand('Week?')).toEqual({ kind: 'week' });
    expect(readCommand("I'm free Tue morning")).toEqual({ kind: 'free', days: [1], slots: ['Morning'] });
    expect(readCommand('busy thursday and fri')).toEqual({ kind: 'busy', days: [3, 4], slots: ['Morning', 'Afternoon', 'Evening'] });
    expect(readCommand('free to chat?')).toBeNull();
    expect(readCommand('yes')).toBeNull();
  });

  it('shows a new circle who is doing what, and never another circle', async () => {
    tables['care_caregivers']!.find(p => p['id'] === 'btom')!['phone'] = phone;
    await handleLinqWebhook(incoming('w1', from('week')));
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Maya B's week");
    expect(texts[0]).toContain('Tue 10:00 AM, Ride to appointment');
    expect(texts[0]).not.toBe(undefined);
    expect(texts[0]).toContain('Ana (not answered)');
    expect(texts[0]).toContain('In the care team: Dev (runs it), Ana, Tom');
    expect(texts[0]).not.toContain('Henry');
  });

  it('shows a home circle helper only their own tasks, as promised', async () => {
    tables['care_caregivers']!.find(p => p['id'] === 'summer')!['phone'] = '+14155550111';
    tables['care_caregivers']!.find(p => p['id'] === 'henry')!['phone'] = phone;
    tables['care_tasks']!.push({ ...tables['care_tasks']![0], id: 'task-2', owner: 'summer', title: 'Prepare oncology questions' });
    await handleLinqWebhook(incoming('w2', from('week')));
    expect(texts[0]).toContain('Henry, your week with Maya');
    expect(texts[0]).not.toContain('oncology');
    expect(texts[0]).not.toContain('In the circle');
  });

  it('changes someone\'s times from one text', async () => {
    const tom = tables['care_caregivers']!.find(p => p['id'] === 'btom')!;
    tom['phone'] = phone;
    await handleLinqWebhook(incoming('w3', from('busy tue')));
    expect(tom['availability']).not.toContain('1-Morning');
    expect(tom['availability']).toContain('2-Morning');
    expect(texts[0]).toBe("Got it, Tom. You're busy Tue.");
    expect(tables['care_tasks']!.every(t => t['status'] === 'assigned')).toBe(true);
  });

  it('passes a TEAM message to the same circle only', async () => {
    for (const [id, n] of [['bdev', '+14155550111'], ['btom', phone], ['bana', '+14155550122'], ['henry', '+14155550133']]) tables['care_caregivers']!.find(p => p['id'] === id)!['phone'] = n;
    vi.stubEnv('SMS_SANDBOX_TO', '');
    await handleLinqWebhook(incoming('w4', from('TEAM Running 10 minutes late')));
    expect(texts.filter(t => t === "Tom to Maya B's care team: Running 10 minutes late")).toHaveLength(2);
    expect(texts).toContain('Sent to 2 people in the care team.');
    expect(texts).toHaveLength(3);
  });

  it('can be tried from one phone before helpers connect', async () => {
    tables['care_caregivers']!.find(p => p['id'] === 'bdev')!['phone'] = phone;
    await handleLinqWebhook(incoming('w5', from('team hello')));
    expect(texts).toContain("[Maya B · Ana] Dev to Maya B's care team: hello");
    expect(texts).toContain('Sent to 2 people in the care team.');
  });

  it('sends TEAM to the circle Dans last asked about, not the first one', async () => {
    for (const id of ['summer', 'bdev']) tables['care_caregivers']!.find(p => p['id'] === id)!['phone'] = phone;
    tables['care_sms_log'] = [{ key: 'ask:m-b', recipient: `b-task-1|bana|${phone}` }];
    await handleLinqWebhook(incoming('w6', from('team hello')));
    expect(texts).toContain("[Maya B · Ana] Dev to Maya B's care team: hello");
    expect(texts.some(t => t.includes('Maya A'))).toBe(false);
  });

  it('lists a day in time order', async () => {
    const { byWhen } = await import('./circles');
    const times = ['6:00 PM', '8:00 AM', '12:30 PM', '9:00 AM'].map(time => ({ day: 3, time }));
    expect(times.sort(byWhen).map(t => t.time)).toEqual(['8:00 AM', '9:00 AM', '12:30 PM', '6:00 PM']);
  });

  it('lets the lead choose who does a job, and the old person can no longer take it', async () => {
    vi.stubEnv('SETUP_CODE', 'storycode');
    tables['care_settings'] = [{ id: 1, live_sms: true }];
    const { assignNeed } = await import('./setup.server');
    expect((await assignNeed('b', 'b-task-1', 'henry')).ok).toBe(false);
    expect(await assignNeed('b', 'b-task-1', 'btom')).toMatchObject({ ok: true, asked: 'Tom', sent: true });
    expect(taskNow('b-task-1')).toMatchObject({ owner: 'btom', status: 'assigned' });
    expect(texts[0]).toContain('[Maya B · Tom] Tom, can you');
    expect(await assignNeed('b', 'b-task-1', 'bdev')).toMatchObject({ ok: true, asked: null });
    expect(taskNow('b-task-1')).toMatchObject({ owner: 'bdev', status: 'accepted' });
    expect(taskNow('task-1')['owner']).toBe('henry');
  });

  it('sends the check-in and its card only to the phone that asks, and the answer counts this week', async () => {
    vi.stubEnv('SMS_SANDBOX_TO', '+14155550000');
    tables['care_caregivers']!.find((p: any) => p.id === 'summer')!['phone'] = '+14155550000';
    const sent: any[] = [];
    vi.stubGlobal('fetch', async (_u: string, o: any) => { sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ chat: { message: { id: `m${sent.length}` } } }), { status: 200 }); });
    const { circleText } = await import('./circleText.server');
    expect(await circleText('+14155550000', 'monday', 'ev-mon')).toBe('checkin');
    expect(sent.map(b => b.to[0])).toEqual(['+14155550000', '+14155550000']);
    expect(sent[0].message.parts[0].value).toContain('same as last week?');
    expect(sent[1].message.parts[0]).toMatchObject({ type: 'link' });
    expect(sent[1].message.parts[0].value).toMatch(/\/checkin\/[a-z]+$/);

    const id = sent[1].message.parts[0].value.split('/').pop();
    const { saveWeekAnswer, freeThisWeek } = await import('./checkin.server');
    const { weekStart } = await import('./checkin');
    const { todayInWeek } = await import('./reminders.server');
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    await saveWeekAnswer(db as never, { person: id, week: weekStart(todayInWeek().date), answer: 'changed', presets: { helps: null, availability: ['2-Morning'], cap: 2 } }, 'a');
    const person = tables['care_caregivers']!.find((p: any) => p.id === id) as any;
    expect((await freeThisWeek(db as never, [person])).get(id)).toEqual(['2-Morning']);
  });

  it('moves an away helper’s jobs to someone free', async () => {
    tables['care_settings'] = [{ id: 1, live_sms: true }];
    const { releaseWeek } = await import('./flow.server');
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const task = tables['care_tasks']!.find((t: any) => t.id === 'task-1') as any;
    Object.assign(task, { owner: 'henry', status: 'assigned', day: 3, slot: 'Morning' });
    const nancy = tables['care_caregivers']!.find((p: any) => p.id === 'nancy') as any;
    if (nancy) nancy.availability = ['3-Morning'];
    const r = await releaseWeek(db as never, { id: 'a', patient: 'Maya', leadId: 'summer' }, 'henry');
    expect(r.moved + r.open).toBeGreaterThan(0);
    expect(task.owner).not.toBe('henry');
    expect(task.declined_by).toContain('henry');
    expect(tables['care_activity']!.some((a: any) => a.title === 'Henry is away this week')).toBe(true);
  });

  it('reads away, Maya, add and skip', async () => {
    const { readCommand } = await import('./circleText.server');
    expect(readCommand('Nancy is away this week')).toEqual({ kind: 'away', name: 'nancy' });
    expect(readCommand("I'm not available")).toEqual({ kind: 'away', name: null });
    expect(readCommand('Maya: I need dinner Thursday')).toEqual({ kind: 'maya', words: 'I need dinner Thursday' });
    expect(readCommand('ADD')).toEqual({ kind: 'request', add: true });
    expect(readCommand("can't")).toBeNull();
  });

  it('adds what Maya asks once the lead says so, and asks someone', async () => {
    tables['care_settings'] = [{ id: 1, live_sms: true }];
    tables['care_caregivers']!.find((p: any) => p.id === 'summer')!['phone'] = '+14155550000';
    const { circleText } = await import('./circleText.server');
    expect(await circleText('+14155550000', 'Maya: I need dinner Thursday', 'ev-maya')).toBe('maya');
    const note = tables['care_activity']!.find((a: any) => a.title === 'Maya sent a note') as any;
    note.id = 'note-0001'; note.created_at = new Date().toISOString();
    const before = tables['care_tasks']!.length;
    expect(await circleText('+14155550000', 'add', 'ev-add')).toBe('request');
    expect(tables['care_tasks']!.length).toBe(before + 1);
    expect(texts.at(-1)).toContain('Added "Bring Maya a meal"');
  });

  it('takes a job off Maya’s week and tells whoever had it', async () => {
    tables['care_settings'] = [{ id: 1, live_sms: true }];
    const { restoreSkipped, saveMayaWeek } = await import('./maya.server');
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const task = tables['care_tasks']!.find((t: any) => t.id === 'task-1') as any;
    const saved = await saveMayaWeek(db as never, 'none');
    expect(saved?.skipped).toContain('task-1');
    expect(task.published).toBe(false);
    expect(texts.some(t => t.includes('Henry, plans changed: no need to'))).toBe(true);
    for (const a of tables['care_activity']!) (a as any).created_at = new Date().toISOString();
    await restoreSkipped(db as never, new Date(Date.now() + 7 * 86400000));
    expect(task.published).toBe(true);
  });

  it('reads Maya’s three answers', async () => {
    const { readCommand } = await import('./circleText.server');
    expect(readCommand('Same')).toEqual({ kind: 'mayaWeek', answer: 'same' });
    expect(readCommand('no help this week')).toEqual({ kind: 'mayaWeek', answer: 'none' });
    expect(readCommand('maya monday')).toEqual({ kind: 'mayaCheckin' });
  });

  it('removing someone frees their jobs and leaves the lead', async () => {
    vi.stubEnv('SETUP_CODE', 'storycode');
    const { editHelper } = await import('./setup.server');
    expect((await editHelper('b', 'bdev', null)).ok).toBe(false);
    expect((await editHelper('b', 'henry', null)).ok).toBe(false);
    expect((await editHelper('b', 'btom', 'Thomas')).ok).toBe(true);
    expect((await editHelper('b', 'bana', null)).ok).toBe(true);
    expect(tables['care_caregivers']!.map(p => p['name'])).toEqual(['Summer', 'Henry', 'Dev', 'Thomas']);
    expect(taskNow('b-task-1')).toMatchObject({ owner: null, status: 'unclaimed' });
    expect(taskNow('task-1')['owner']).toBe('henry');
  });
});
