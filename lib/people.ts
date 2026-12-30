import { randomBytes } from 'node:crypto';
import { db } from '@/lib/db';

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

export type Person = { id: string; name: string; contact: string };

/**
 * Everyone in this match other than this person, one entry per browser. A second
 * row from the same browser is the same person, and so is a row this browser
 * already held for this code before browser ids existed, so neither counts as a
 * match nor shows up twice in the list.
 */
export async function othersIn(matchId: string, meId: string, keys: string | string[]): Promise<Person[]> {
  const sql = db();
  const mine = new Set((Array.isArray(keys) ? keys : [keys]).filter((k) => k.length > 0));
  const rows = await sql`
    select id, name, contact, browser_id from (
      select distinct on (coalesce(browser_id, id::text)) id, name, contact, browser_id, created_at
      from people
      where match_id = ${matchId}
        and id <> ${meId}
      order by coalesce(browser_id, id::text), created_at asc
    ) one_per_browser
    order by created_at asc
    limit 50
  `;
  return rows
    .filter((r: any) => !mine.has(r.browser_id ?? ''))
    .map((r: any) => ({ id: r.id, name: r.name, contact: r.contact }));
}

export type Activity = { typing: boolean; present: boolean };

/**
 * Whether anyone else in this match checked in recently, and whether they are
 * typing right now. Rows from this person's own browsers are ignored, the same way
 * they are ignored in othersIn.
 */
export async function activityIn(matchId: string, meId: string, keys: string | string[]): Promise<Activity> {
  const sql = db();
  const mine = new Set((Array.isArray(keys) ? keys : [keys]).filter((k) => k.length > 0));
  const rows = await sql`
    select id, browser_id, typing_at, last_seen from people
    where match_id = ${matchId} and id <> ${meId}
  `;
  const others = (rows as any[]).filter((r) => !mine.has(r.browser_id ?? r.id));
  const now = Date.now();
  const fresh = (value: unknown, ms: number) => {
    const t = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(t) && now - t < ms;
  };
  return {
    typing: others.some((r) => fresh(r.typing_at, 4000)),
    present: others.some((r) => fresh(r.last_seen, 10000)),
  };
}
