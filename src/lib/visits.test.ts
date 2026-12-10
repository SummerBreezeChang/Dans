import { afterEach, describe, expect, it, vi } from 'vitest';
import { inPractice, type Practice } from './practice/context.server';
import { memoryDb, type Tables } from './practice/memory';
import { clock, datesOf, jobsFor, type Visit } from './visits';

const visit: Visit = { what: 'Chemotherapy', date: '2026-12-17', time: '10:00', every: 2, times: 3, help: ['there', 'home', 'meal'] };

describe('treatment plan', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it('repeats a visit and puts the help around it', () => {
    expect(datesOf(visit)).toEqual(['2026-12-17', '2026-12-31', '2027-01-14']);
    expect(jobsFor(visit, 'Rosa').map(j => `${j.time} ${j.title}`)).toEqual(['9:00 AM Ride to appointment', '1:00 PM Drive Rosa home', '6:00 PM Cook dinner']);
    expect(clock('00:30', -60)).toBe('12:00 AM');
  });

  it('turns a visit into jobs only in its week, asks whoever is free, and clears them after', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T18:00:00Z'));
    vi.stubEnv('SETUP_CODE', 'secret1');
    const everyTime = [0, 1, 2, 3, 4, 5, 6].flatMap(d => ['Morning', 'Afternoon', 'Evening'].map(s => `${d}-${s}`));
    const tables: Tables = {
      care_circles: [{ id: 'abcdefgh', patient: 'Rosa', lead_id: 'leadleadlead' }],
      care_caregivers: [{ id: 'leadleadlead', name: 'Sam', circle: 'abcdefgh', phone: '+14155550101', cap: 3, availability: [] }, { id: 'jojojojo', name: 'Jo', circle: 'abcdefgh', phone: '+14155550102', cap: 7, availability: everyTime }],
      care_settings: [{ id: 1, live_sms: true }],
    };
    let n = 0;
    const box: Practice = { db: memoryDb(tables, () => new Date(Date.now() + n++).toISOString()), sent: [], mayaPhone: '+14155550100' };
    await inPractice(box, async () => {
      const { addVisit, removeVisit } = await import('./setup.server');
      const { fillWeek, visitsOf } = await import('./visits.server');
      // Practice pins the sample date, so the week is given here instead.
      const later = await addVisit('abcdefgh', { ...visit, date: '2026-12-31', every: 0, times: 1 });
      expect(later.ok).toBe(true);
      expect(tables['care_tasks'] ?? []).toHaveLength(0);
      const now = await addVisit('abcdefgh', { ...visit, date: '2026-11-19' });
      expect(now).toMatchObject({ ok: true, jobs: 3, asked: ['Jo'] });
      expect(box.sent.filter(s => s.text?.includes('can you take these'))).toHaveLength(1);
      expect(await fillWeek(box.db as never, 'abcdefgh')).toEqual([]);
      const id = (await visitsOf(box.db as never, 'abcdefgh')).find(v => v.date === '2026-11-19')!.id;
      await removeVisit('abcdefgh', id);
      expect(tables['care_tasks']).toHaveLength(0);
    });
  });
});
