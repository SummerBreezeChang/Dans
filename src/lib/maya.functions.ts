import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';

export const getMayaChange = createServerFn({ method: 'GET' }).handler(async () => {
  const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
  const { mayaWeek } = await import('./maya.server');
  return mayaWeek(db as never);
});

export const saveMayaChange = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ answer: z.enum(['same', 'changed', 'none']), skipped: z.array(z.string().regex(/^task-\d{1,4}$/)).max(30) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const { saveMayaWeek } = await import('./maya.server');
    return { ok: !!(await saveMayaWeek(db as never, data.answer, data.skipped)) };
  });
