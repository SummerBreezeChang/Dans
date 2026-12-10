// A circle is one patient, one lead and their helpers. Circles never see each other.
// The app's screens show the home circle. Texts, reminders and matching work in every circle.

export const homeCircle = 'a';

export type Circle = { id: string; patient: string; leadId: string };
const home: Circle = { id: homeCircle, patient: 'Maya', leadId: 'summer' };

export async function loadCircles(db: { from: (t: string) => any }) {
  const { data } = await db.from('care_circles').select('id,patient,lead_id');
  const list: Circle[] = (data ?? []).map((c: any) => ({ id: c.id, patient: c.patient, leadId: c.lead_id }));
  const all = list.length ? list : [home];
  return {
    all,
    of: (row: { circle?: string | null } | null | undefined) => all.find(c => c.id === (row?.circle ?? homeCircle)) ?? home,
    /** Who the text is about, said only once there is more than one circle to confuse. */
    label: (c: Circle) => (all.length > 1 ? c.patient : undefined),
  };
}

/** The name used inside a text. The home circle's texts keep the wording they have always had. */
export const patientName = (c: Circle) => (c.id === homeCircle ? 'Maya' : c.patient);

export const inCircle = <T extends { circle?: string | null }>(rows: T[] | null | undefined, id: string) =>
  (rows ?? []).filter(r => (r.circle ?? homeCircle) === id);

/** "8:00 AM" comes before "12:30 PM", which comes before "6:00 PM". */
const minutes = (time: string) => {
  const m = /^(\d{1,2}):(\d{2})\s*([AP])M/i.exec(time ?? '');
  return m ? ((Number(m[1]) % 12) + (m[3]!.toUpperCase() === 'P' ? 12 : 0)) * 60 + Number(m[2]) : 0;
};
export const byWhen = (a: { day: number; time: string }, b: { day: number; time: string }) => a.day - b.day || minutes(a.time) - minutes(b.time);
