// The treatment plan as the lead enters it: a visit, when it is, how often, and the help around it.

export const visitKinds = ['Chemotherapy', 'Radiation', 'Doctor visit', 'Lab test', 'Other visit'] as const;
export const repeats = [{ weeks: 0, label: 'Once' }, { weeks: 1, label: 'Every week' }, { weeks: 2, label: 'Every 2 weeks' }, { weeks: 3, label: 'Every 3 weeks' }] as const;
export const helpAround = {
  there: 'A ride there',
  home: 'A ride home',
  sit: 'Someone to sit with them',
  pickup: 'Prescriptions',
  meal: 'A meal that evening',
} as const;
export type HelpAround = keyof typeof helpAround;

export interface Visit { what: (typeof visitKinds)[number]; other?: string | undefined; date: string; time: string; every: number; times: number; help: HelpAround[] }
export interface SavedVisit extends Visit { id: string }

/** What the lead calls the visit: the typed name for "Other visit", else the type. */
export const visitName = (v: Pick<Visit, 'what' | 'other'>) => (v.what === 'Other visit' && v.other ? v.other : v.what);

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Every date a visit happens on. */
export const datesOf = (v: Visit) => Array.from({ length: v.every ? v.times : 1 }, (_, i) => addDays(v.date, i * v.every * 7));

/** "Thu, Dec 17" */
export const dateLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** "14:30" plus or minus some minutes, as "2:30 PM". Stays inside the same day. */
export function clock(time: string, shift = 0) {
  const [h = 0, m = 0] = time.split(':').map(Number);
  const at = Math.min(23 * 60 + 45, Math.max(0, h * 60 + m + shift));
  const hour = Math.floor(at / 60);
  return `${hour % 12 || 12}:${String(at % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The jobs that surround one visit. The reason for the visit is never part of a job's words. */
export function jobsFor(v: Visit, patient: string) {
  const all: Record<HelpAround, { title: string; category: string; time: string }> = {
    there: { title: 'Ride to appointment', category: 'Rides to & from Appointments', time: clock(v.time, -60) },
    sit: { title: `Sit with ${patient}`, category: 'At-Home Care', time: clock(v.time) },
    home: { title: `Drive ${patient} home`, category: 'Rides to & from Appointments', time: clock(v.time, 180) },
    pickup: { title: 'Pick up prescriptions', category: 'Medicine Pickup', time: clock(v.time, 210) },
    meal: { title: 'Cook dinner', category: 'Meal Planning', time: '6:00 PM' },
  };
  return (Object.keys(helpAround) as HelpAround[]).filter(k => v.help.includes(k)).map(kind => ({ kind, ...all[kind] }));
}
