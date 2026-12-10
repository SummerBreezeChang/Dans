// Three test circles on one phone. Needs drizzle/migrations/0003_care_circles.sql applied and this code deployed.
//   node --env-file=.env scripts/test-circles.mjs seed     add Maya B and Maya C (made up people, no phones)
//   node --env-file=.env scripts/test-circles.mjs ask      one question from each circle, to SMS_SANDBOX_TO only
//   node --env-file=.env scripts/test-circles.mjs status   who has each task now
//   node --env-file=.env scripts/test-circles.mjs remove   delete Maya B and Maya C and their rows
// It never texts anyone else, and it prints no keys or full phone numbers.
import { createHash } from 'node:crypto';

const env = k => process.env[k] || (console.error(`Missing ${k} in .env`), process.exit(1));
const sb = env('SUPABASE_URL').replace(/\/$/, '') + '/rest/v1';
const key = env('SUPABASE_SERVICE_ROLE_KEY');
const db = async (method, path, body, prefer) => {
  const r = await fetch(sb + path, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!r.ok) { console.error(`${method} ${path.split('?')[0]} failed: ${r.status} ${await r.text()}`); process.exit(1); }
  const t = await r.text(); return t ? JSON.parse(t) : null;
};
const add = (table, rows, on = 'id') => db('POST', `/${table}?on_conflict=${on}`, rows, 'resolution=merge-duplicates');

const circles = [
  { id: 'b', patient: 'Maya B', lead_id: 'bdev', people: [['bdev', 'Dev'], ['bana', 'Ana'], ['btom', 'Tom']], task: { id: 'b-task-1', title: 'Ride to radiation', day: 1, slot: 'Morning', time: '10:00 AM', category: 'Rides to & from Appointments' }, asked: 'bana', question: 'Ana, can you drive Maya to her appointment Tue, Nov 17 at 10:00 AM?' },
  { id: 'c', patient: 'Maya C', lead_id: 'crosa', people: [['crosa', 'Rosa'], ['cjo', 'Jo'], ['cben', 'Ben']], task: { id: 'c-task-1', title: 'Pick up prescriptions', day: 2, slot: 'Afternoon', time: '2:00 PM', category: 'Medicine Pickup' }, asked: 'cjo', question: "Jo, can you pick up Maya's prescriptions Wed, Nov 18 at 2:00 PM?" },
];
const everyTime = [0, 1, 2, 3, 4, 5, 6].flatMap(d => ['Morning', 'Afternoon', 'Evening'].map(s => `${d}-${s}`));

async function seed() {
  for (const c of circles) {
    await add('care_circles', [{ id: c.id, patient: c.patient, lead_id: c.lead_id }]);
    await add('care_caregivers', c.people.map(([id, name]) => ({ id, name, phone: null, cap: 7, availability: everyTime, circle: c.id })));
    await add('care_tasks', [{ ...c.task, owner: null, status: 'unclaimed', declined_by: [], published: true, circle: c.id }]);
    console.log(`${c.patient}: ${c.people.map(p => p[1]).join(', ')}`);
  }
}

async function ask() {
  const to = env('SMS_SANDBOX_TO'), from = env('LINQ_FROM_NUMBER'), token = env('LINQ_API_TOKEN');
  const e164 = n => { const d = n.replace(/\D/g, ''); return '+' + (d.length === 10 ? '1' + d : d); };
  for (const c of circles) {
    const name = c.people.find(p => p[0] === c.asked)[1];
    const stamp = `test:${c.task.id}:${Date.now()}`;
    await db('PATCH', `/care_tasks?id=eq.${c.task.id}`, { owner: c.asked, status: 'assigned', declined_by: [] });
    const hash = createHash('sha256').update(stamp).digest('hex');
    const idem = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const r = await fetch('https://api.linqapp.com/api/partner/v3/chats', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: e164(from), to: [e164(to)], message: { parts: [{ type: 'text', value: `[${c.patient} · ${name}] ${c.question}\n\n\u{1F44D} reply YES / \u{1F44E} reply PASS` }], idempotency_key: idem } }) });
    if (!r.ok) { console.log(`${c.patient}: Linq did not accept it (${r.status})`); continue; }
    const j = await r.json();
    const messageId = j?.chat?.message?.id ?? j?.message?.id ?? j?.message_id ?? stamp;
    await add('care_sms_log', [{ key: stamp, recipient: e164(to), ok: true }], 'key');
    await add('care_sms_log', [{ key: `ask:${messageId}`, recipient: `${c.task.id}|${c.asked}|${e164(to)}`, ok: true }], 'key');
    console.log(`${c.patient}: asked ${name}`);
  }
}

async function status() {
  const [people, tasks] = await Promise.all([db('GET', '/care_caregivers?select=id,name,circle'), db('GET', '/care_tasks?select=title,owner,status,circle&circle=in.(b,c)')]);
  for (const t of tasks) console.log(`${t.circle.toUpperCase()}  ${t.title}: ${t.status}${t.owner ? `, ${people.find(p => p.id === t.owner)?.name}` : ''}`);
}

async function remove() {
  for (const table of ['care_activity', 'care_tasks', 'care_caregivers']) await db('DELETE', `/${table}?circle=in.(b,c)`);
  await db('DELETE', '/care_circles?id=in.(b,c)');
  console.log('Maya B and Maya C removed.');
}

const run = { seed, ask, status, remove }[process.argv[2]];
if (!run) { console.log('Use: seed, ask, status or remove'); process.exit(1); }
await run();
