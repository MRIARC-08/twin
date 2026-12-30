import { randomBytes } from 'node:crypto';
import { db } from '@/lib/db';
import { generatedName } from '@/lib/names';

/**
 * A browser id names the browser someone joined from, not the person row. Entering
 * the same code twice from one browser (start over, a second tab) is still one
 * person, so rows carrying your own browser id are never someone you matched with.
 */
const BROWSER_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function cleanBrowserId(value: unknown): string {
  if (typeof value !== 'string') return '';
  const candidate = value.trim();
  return BROWSER_ID.test(candidate) ? candidate : '';
}

export function newBrowserId(): string {
  return randomBytes(16).toString('base64url');
}

/**
 * What a person row is grouped by: its browser id, or its own id for rows written
 * before browser ids existed, so each of those stands as its own browser.
 */
export function browserKey(row: { id: string; browser_id?: string | null }): string {
  return row.browser_id || row.id;
}

export type Person = {
  id: string;
  name: string;
  contact: string;
  /** Checked in within the last ten seconds, the same window the header dot uses. */
  present: boolean;
  /** Stamped a keystroke within the last four seconds. */
  typing: boolean;
};

const PRESENT_MS = 10000;
const TYPING_MS = 4000;

function fresh(value: unknown, ms: number): boolean {
  const t = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(t) && Date.now() - t < ms;
}

/**
 * Everyone in this match other than this person, one entry per browser. A second
 * row from the same browser is the same person, and so is a row this browser
 * already held for this code before browser ids existed, so neither counts as a
 * match nor shows up twice in the list. Each one carries its own presence, so the
 * room can show who is here rather than only that somebody is.
 */
export async function othersIn(matchId: string, meId: string, keys: string | string[]): Promise<Person[]> {
  const sql = db();
  const mine = new Set((Array.isArray(keys) ? keys : [keys]).filter((k) => k.length > 0));
  const rows = await sql`
    select id, name, contact, browser_id, typing_at, last_seen from (
      select distinct on (coalesce(browser_id, id::text))
        id, name, contact, browser_id, created_at, typing_at, last_seen
      from people
      where match_id = ${matchId}
        and id <> ${meId}
      order by coalesce(browser_id, id::text), created_at asc
    ) one_per_browser
    order by created_at asc
    limit 50
  `;
  return (rows as any[])
    .filter((r) => !mine.has(r.browser_id ?? ''))
    .map((r) => ({
      id: r.id as string,
      name: (r.name as string) ?? '',
      contact: (r.contact as string) ?? '',
      present: fresh(r.last_seen, PRESENT_MS),
      typing: fresh(r.typing_at, TYPING_MS),
    }));
}

/**
 * The name this person is stored under. A name someone typed is theirs and is kept
 * as typed. A blank field, or a suggestion accepted untouched, is made unique within
 * the match: the suggestion itself if nobody else has it, otherwise a fresh one.
 * That is what keeps two blank fields from becoming two identical people.
 */
export async function nameFor(
  matchId: string,
  exceptId: string | null,
  preferred: string,
  unique: boolean,
): Promise<string> {
  if (preferred && !unique) return preferred;
  const sql = db();
  const rows = exceptId
    ? await sql`select name from people where match_id = ${matchId} and id <> ${exceptId}`
    : await sql`select name from people where match_id = ${matchId}`;
  const taken = new Set<string>();
  (rows as any[]).forEach((r) => {
    const value = String(r.name ?? '').trim().toLowerCase();
    if (value) taken.add(value);
  });

  if (preferred && !taken.has(preferred.toLowerCase())) return preferred;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const candidate = generatedName();
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  // A match this crowded has seen every pair: fall back to a numbered version of
  // whatever we were going to call them rather than leave a duplicate or a blank.
  const base = preferred || generatedName();
  for (let n = 2; n < 10; n += 1) {
    const candidate = `${base} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}
