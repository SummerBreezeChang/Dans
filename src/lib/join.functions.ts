import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { homeCircle, loadCircles, patientName } from './circles';

// A helper joining from an invite. The invite names one person already in the circle;
// joining fills in what they can do, when they are free and how many tasks a week.

const who = z.string().regex(/^[a-z]{2,20}$/);
export const helpKinds = ['Rides', 'Pickups', 'Meals', 'At home', 'Calls and paperwork'] as const;

export const getInvite = createServerFn({ method: 'GET' })
  .inputValidator((d: unknown) => z.object({ who }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const { data: person } = await db.from('care_caregivers').select('id,name,circle').eq('id', data.who).maybeSingle();
    if (!person) return null;
    const { leadId } = (await loadCircles(db)).of(person as any);
    if (person.id === leadId) return null;
    const { data: lead } = await db.from('care_caregivers').select('name').eq('id', leadId).maybeSingle();
    const circle = (await loadCircles(db)).of(person as any);
    const name = person.name.split(' ')[0] ?? person.name;
    const { connectLink } = await import('./setup.server');
    // Circles made on the setup page finish with one text to Dans. The home circle works as it did.
    return { name, lead: lead?.name.split(' ')[0] ?? 'Your family', patient: patientName(circle), textDans: circle.id === homeCircle ? null : connectLink(person.id, name) };
  });

const answers = z.object({
  who,
  helps: z.array(z.enum(helpKinds)).min(1).max(5),
  availability: z.array(z.string().regex(/^[0-6]-(Morning|Afternoon|Evening)$/)).min(1).max(21),
  cap: z.number().int().min(1).max(7),
});

export const saveHelper = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => answers.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin: db } = await import('@/integrations/supabase/client.server');
    const { data: person } = await db.from('care_caregivers').select('id,name,circle').eq('id', data.who).maybeSingle();
    if (!person) return { ok: false };
    const circle = (await loadCircles(db)).of(person as any);
    if (data.who === circle.leadId) return { ok: false };
    const { error } = await db.from('care_caregivers').update({ helps: [...new Set(data.helps)], availability: [...new Set(data.availability)], cap: data.cap }).eq('id', data.who);
    if (!error) await db.from('care_activity').insert({ title: `${person.name.split(' ')[0]} joined`, detail: `${person.name} can help with ${data.helps.join(', ').toLowerCase()}, up to ${data.cap} a week.`, circle: circle.id });
    return { ok: !error };
  });
