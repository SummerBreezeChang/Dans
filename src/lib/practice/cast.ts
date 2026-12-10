// The made-up circle on the practice screen. The numbers are from the range set aside for fiction.

import type { Tables } from './memory';

export const mayaPhone = '+14155550100';
export const cast = [
  { id: 'maya', name: 'Maya', role: 'Getting care', phone: mayaPhone },
  { id: 'summer', name: 'Summer', role: 'Runs the week', phone: '+14155550101' },
  { id: 'henry', name: 'Henry', role: 'Helper', phone: '+14155550102' },
  { id: 'nancy', name: 'Nancy', role: 'Helper', phone: '+14155550103' },
  { id: 'jack', name: 'Jack', role: 'Helper', phone: '+14155550104' },
  { id: 'mary', name: 'Mary', role: 'Helper', phone: '+14155550105' },
  { id: 'karen', name: 'Karen', role: 'Helper', phone: '+14155550106' },
] as const;

const free: Record<string, string[]> = {
  summer: ['3-Morning', '3-Afternoon'],
  henry: ['2-Morning', '3-Morning', '3-Evening', '5-Morning'],
  nancy: ['3-Morning', '3-Evening', '4-Evening', '5-Morning'],
  jack: ['2-Morning', '3-Afternoon', '5-Morning'],
  mary: ['3-Afternoon', '4-Evening', '6-Afternoon'],
  karen: ['3-Evening', '4-Evening', '5-Morning'],
};

const jobs: [string, string, string, number, string, string][] = [
  ['task-1', 'Ride to blood draw', 'Rides to & from Appointments', 2, 'Morning', '7:45 AM'],
  ['task-2', 'Ride to chemotherapy', 'Rides to & from Appointments', 3, 'Morning', '9:00 AM'],
  ['task-3', 'Pick up prescriptions', 'Medicine Pickup', 3, 'Afternoon', '12:30 PM'],
  ['task-4', 'Prepare a post-chemo meal', 'Meal Planning', 3, 'Evening', '6:00 PM'],
  ['task-5', 'Check in with Maya', 'At-Home Care', 4, 'Evening', '7:00 PM'],
  ['task-6', 'Prepare meals for the weekend', 'Meal Planning', 5, 'Morning', '11:00 AM'],
];

export const startTables = (): Tables => ({
  care_circles: [{ id: 'a', patient: 'Maya', lead_id: 'summer' }],
  care_settings: [{ id: 1, live_sms: true }],
  care_caregivers: cast.filter(p => p.id !== 'maya').map(p => ({ id: p.id, name: p.name, phone: p.phone, circle: 'a', cap: 3, availability: free[p.id] ?? [], helps: null })),
  care_tasks: jobs.map(([id, title, category, day, slot, time]) => ({ id, title, category, day, slot, time, owner: null, status: 'unclaimed', published: true, circle: 'a', declined_by: [] })),
  care_activity: [],
  care_answers: [],
  care_sms_log: [],
});
