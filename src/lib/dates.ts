import { weekStart } from './checkin';

/** The Monday of the week we are in, by the date in California. */
export const thisMonday = (now = new Date()) => weekStart(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now));

/** Circles made on the setup page live in the week we are in. Their job ids start with the circle's eight letters. */
export const isDated = (id: string | undefined) => !!id && /^[a-z]{8}-/.test(id);
