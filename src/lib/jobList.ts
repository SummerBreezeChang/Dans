// Someone with more than one job waiting gets them as one numbered list, so a single yes covers the lot.

import { askPhrase, whenText } from './careSync.functions';

export const listAnswerLine = '\u{1F44D} reply YES for all, YES 2 for one, or NO 2 to pass';

export const listQuestion = (name: string, jobs: { id?: string; title: string; day: number; time: string }[], patient: string) =>
  `${name.split(' ')[0]}, can you take these?\n\n${jobs.map((j, i) => `${i + 1}. ${whenText({ day: j.day, time: j.time, ...(j.id ? { id: j.id } : {}) })}: ${askPhrase(j.title, patient)}`).join('\n')}`;

/** The numbers in "yes 2", "no 1 3" or "yes 1 and 3". Empty for a plain yes or no, and for anything longer. */
export function readNumbers(text: string): number[] {
  const t = text.replace(/[’‘]/g, "'").replace(/^\s*\[[^\]]*\]\s*/, '').trim().toLowerCase().replace(/[.!]+$/, '');
  const m = /^(?:yes|y|yep|yeah|ok|pass|no|nope|can'?t do|\u{1F44D}|\u{1F44E})\s*((?:(?:#|number)?\s*\d{1,2}(?:\s*(?:,|&|and)\s*|\s+)?)+)$/u.exec(t);
  return m ? [...new Set((m[1]!.match(/\d+/g) ?? []).map(Number))] : [];
}
