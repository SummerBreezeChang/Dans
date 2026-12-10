import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { needKinds, type NeedKind } from './setup';

// The setup page's doors. Each one checks the setup code or the circle's own key.

const circle = z.string().regex(/^[a-z]{8}$/);
const key = z.string().regex(/^[0-9a-f]{16}$/);
const name = z.string().trim().min(1).max(20).regex(/^[\p{L}][\p{L}\p{M} '.-]*$/u);

export const getSetupOpen = createServerFn({ method: 'GET' }).handler(async () => (await import('./setup.server')).setupOpen());

export const startCircle = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ code: z.string().max(80), patient: name, lead: name, helpers: z.array(name).min(1).max(4) }).parse(d))
  .handler(async ({ data }) => (await import('./setup.server')).createCircle(data));

export const getCircle = createServerFn({ method: 'GET' })
  .inputValidator((d: unknown) => z.object({ circle, key }).parse(d))
  .handler(async ({ data }) => {
    const s = await import('./setup.server');
    return s.allowed('lead', data.circle, data.key) ? s.circleView(data.circle) : null;
  });

export const addCircleHelper = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ circle, key, name }).parse(d))
  .handler(async ({ data }) => {
    const s = await import('./setup.server');
    return s.allowed('lead', data.circle, data.key) ? s.addHelper(data.circle, data.name) : { ok: false };
  });

export const editCircleHelper = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ circle, key, person: z.string().regex(/^[a-z]{2,20}$/), name: name.nullable() }).parse(d))
  .handler(async ({ data }) => {
    const s = await import('./setup.server');
    return s.allowed('lead', data.circle, data.key) ? s.editHelper(data.circle, data.person, data.name) : { ok: false };
  });

export const assignCircleNeed = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ circle, key, task: z.string().regex(/^[a-z]{2,20}-task-\d{1,3}$/), person: z.string().regex(/^[a-z]{2,20}$/) }).parse(d))
  .handler(async ({ data }) => {
    const s = await import('./setup.server');
    return s.allowed('lead', data.circle, data.key) ? s.assignNeed(data.circle, data.task, data.person) : { ok: false as const };
  });

export const getShareAsk = createServerFn({ method: 'GET' })
  .inputValidator((d: unknown) => z.object({ circle, key }).parse(d))
  .handler(async ({ data }) => {
    const s = await import('./setup.server');
    return s.allowed('yes', data.circle, data.key) ? s.patientOf(data.circle) : null;
  });

/** The patient says yes from their link, or the lead says yes with them in the room. */
export const sayYes = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ circle, key }).parse(d))
  .handler(async ({ data }) => {
    const s = await import('./setup.server');
    return s.allowed('yes', data.circle, data.key) || s.allowed('lead', data.circle, data.key) ? s.shareWeek(data.circle) : { ok: false };
  });

export const addCircleNeed = createServerFn({ method: 'POST' })
  .inputValidator((d: unknown) => z.object({ circle, key, kind: z.enum(Object.keys(needKinds) as [NeedKind, ...NeedKind[]]), day: z.number().int().min(0).max(6), slot: z.enum(['Morning', 'Afternoon', 'Evening']) }).parse(d))
  .handler(async ({ data }) => {
    const s = await import('./setup.server');
    return s.allowed('lead', data.circle, data.key) ? s.addNeed(data.circle, data.kind, data.day, data.slot) : { ok: false as const };
  });
