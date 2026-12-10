import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';

const who = z.enum(['maya', 'summer', 'henry', 'nancy', 'jack', 'mary', 'karen']);
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start') }),
  z.object({ type: z.literal('monday') }),
  z.object({ type: z.literal('tuesday') }),
  z.object({ type: z.literal('text'), who, text: z.string().trim().min(1).max(200) }),
  z.object({ type: z.literal('checkin'), who, answer: z.enum(['same', 'none']) }),
  z.object({ type: z.literal('mayaWeek'), answer: z.enum(['changed', 'none']), skipped: z.array(z.string().max(12)).max(12) }),
]);

/** The practice data lives in the browser and comes back with each step. Nothing here reaches the database or a phone. */
export const practiceStep = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ state: z.string().max(300000).nullable(), action }).parse(d))
  .handler(async ({ data }) => {
    const { step } = await import('./practice/engine.server');
    const r = await step(data.state ? JSON.parse(data.state) : null, data.action);
    return { ...r, state: JSON.stringify(r.state) };
  });
