import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashBrowserId } from '@/lib/codes';
import { cleanBrowserId } from '@/lib/people';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One row per browser per day, keyed on the browser id the app already keeps, so a
 * refresh, a second tab or an evening's return is one visit and only a new day adds
 * a row. The id is hashed before it lands, so this table cannot be read back into a
 * person by eye.
 *
 * The day is the one the people using this live in: the server runs in UTC, and a
 * 2am visit in India would otherwise be counted on yesterday.
 */
export async function POST(req: Request) {
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const browserId = cleanBrowserId(body?.browserId);
  if (!browserId) return NextResponse.json({ ok: false }, { status: 400 });

  try {
    const sql = db();
    await sql`
      insert into visits (day, browser_hash)
      values ((now() at time zone 'Asia/Kolkata')::date, ${hashBrowserId(browserId)})
      on conflict (day, browser_hash) do nothing
    `;
    return NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    // Counting is never worth an error on someone's screen.
    return NextResponse.json({ ok: false }, { headers: { 'cache-control': 'no-store' } });
  }
}
