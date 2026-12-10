// The practice screen runs the same code as the live app inside this sealed context.
// While it is active the database is a copy held in memory and no text can leave.

import { AsyncLocalStorage } from 'node:async_hooks';

export type Sent = { to: string; text?: string; link?: string };
export type Practice = { db: { from: (t: string) => any }; sent: Sent[]; mayaPhone: string };

const storage = new AsyncLocalStorage<Practice>();
export const practice = () => storage.getStore();
export const inPractice = <T>(p: Practice, run: () => Promise<T>) => storage.run(p, run);

// The database client asks for this, so that file needs no server-only import.
(globalThis as { __dansPracticeDb?: () => unknown }).__dansPracticeDb = () => storage.getStore()?.db;
