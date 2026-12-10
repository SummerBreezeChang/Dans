// What a new circle can ask for from the setup page. Each maps to a kind of help a helper picks when they join.
export const needKinds = {
  ride: { label: 'A ride', title: 'Ride to appointment', category: 'Rides to & from Appointments' },
  pickup: { label: 'Prescriptions', title: 'Pick up prescriptions', category: 'Medicine Pickup' },
  meal: { label: 'A meal', title: 'Cook dinner', category: 'Meal Planning' },
  home: { label: 'Help at home', title: 'Help at home', category: 'At-Home Care' },
} as const;
export type NeedKind = keyof typeof needKinds;
