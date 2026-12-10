import { afterEach, describe, expect, it, vi } from 'vitest';
import { step, type Action, type State } from './engine.server';

const outside = vi.fn(async () => { throw new Error('practice must not call out'); });
vi.stubGlobal('fetch', outside);
afterEach(() => vi.clearAllMocks());

async function play(...actions: Action[]) {
  let state: State | null = null;
  const lines: { who: string; mine: boolean; text?: string; card?: string }[] = [];
  let last!: Awaited<ReturnType<typeof step>>;
  for (const a of [{ type: 'start' } as Action, ...actions]) {
    last = await step(state, a);
    state = JSON.parse(JSON.stringify(last.state)) as State;
    lines.push(...last.lines);
  }
  return { ...last, lines, said: (who: string) => lines.filter(l => l.who === who && !l.mine).map(l => l.text ?? `[${l.card} card]`) };
}

describe('practice screen', () => {
  it('runs a whole week without leaving the sandbox', async () => {
    const r = await play(
      { type: 'monday' },
      { type: 'checkin', who: 'henry', answer: 'same' },
      { type: 'text', who: 'jack', text: 'yes' },
      { type: 'checkin', who: 'mary', answer: 'same' },
      { type: 'tuesday' },
      { type: 'text', who: 'henry', text: 'yes' },
      { type: 'text', who: 'maya', text: 'I need dinner Thursday' },
      { type: 'text', who: 'summer', text: 'add' },
      { type: 'text', who: 'jack', text: "I'm away this week" },
      { type: 'text', who: 'summer', text: 'week' },
    );
    if (process.env['SHOW']) console.log(r.lines, r.jobs);
    expect(r.said('maya')).toContain('[week card]');
    expect(r.said('henry')).toContain('[checkin card]');
    expect(r.said('summer').some(t => t.includes('Maya asks'))).toBe(true);
    expect(r.jobs.some(j => j.state === 'yes')).toBe(true);
    expect(r.jobs.length).toBe(7);
    expect(outside).not.toHaveBeenCalled();
  });

  it('lets Maya skip a job and ask for a quiet week', async () => {
    const r = await play({ type: 'monday' }, { type: 'mayaWeek', answer: 'changed', skipped: ['task-4'] });
    expect(r.jobs.find(j => j.id === 'task-4')?.state).toBe('skipped');
    const q = await play({ type: 'monday' }, { type: 'text', who: 'maya', text: 'no help' });
    expect(q.jobs.every(j => j.state === 'skipped')).toBe(true);
    expect(outside).not.toHaveBeenCalled();
  });

  const monday: Action[] = [{ type: 'monday' }, ...['henry', 'jack', 'mary'].map(who => ({ type: 'checkin', who, answer: 'same' }) as Action), { type: 'tuesday' }];
  const theirs = (r: Awaited<ReturnType<typeof play>>, name: string) => r.jobs.filter(j => j.who === name).map(j => j.state);

  it('sends one numbered list, and a plain yes takes all of it', async () => {
    const r = await play(...monday, { type: 'text', who: 'henry', text: 'yes' });
    expect(r.said('henry').filter(t => t.includes('can you'))).toHaveLength(1);
    expect(r.said('henry').some(t => t.includes('1. Thu') && t.includes('or reply like'))).toBe(true);
    expect(theirs(r, 'Henry').length).toBeGreaterThan(1);
    expect(theirs(r, 'Henry').every(s => s === 'yes')).toBe(true);
  });

  it('takes one by its number and keeps the numbers steady', async () => {
    const r = await play(...monday, { type: 'text', who: 'henry', text: 'yes 2' });
    expect(theirs(r, 'Henry').filter(s => s === 'yes')).toHaveLength(1);
    expect(r.said('henry').at(-1)).toContain('Still waiting on 1 and 3');
    const more = await play(...monday, { type: 'text', who: 'henry', text: 'yes 2' }, { type: 'text', who: 'henry', text: 'no 3' }, { type: 'text', who: 'henry', text: 'yes 9' });
    expect(theirs(more, 'Henry').sort()).toEqual(['asked', 'yes']);
    expect(more.said('henry').at(-1)).toContain("There's no 9");
  });

  it('only asks people who answered Monday', async () => {
    const r = await play(...monday, { type: 'text', who: 'maya', text: 'I need dinner Thursday' }, { type: 'text', who: 'summer', text: 'add' }, { type: 'text', who: 'jack', text: "I'm away this week" }, { type: 'text', who: 'henry', text: 'no' });
    expect(r.jobs.every(j => !j.who || ['Henry', 'Jack', 'Mary'].includes(j.who))).toBe(true);
    expect(r.said('nancy').filter(t => t.includes('can you'))).toHaveLength(0);
    expect(r.said('karen').filter(t => t.includes('can you'))).toHaveLength(0);
    expect(outside).not.toHaveBeenCalled();
  });
});

