import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * How many twins have actually been found: a match that two or more people
 * joined. People who joined before browser ids existed still count as people,
 * so this is not filtered on browser_id.
 *
 * Cached in the instance for a few seconds so a burst of page loads does not
 * turn into a burst of queries.
 */
const TTL_MS = 5000;
let cached = { at: 0, twins: 0 };

async function twinsFound(): Promise<number> {
  const now = Date.now();
  if (cached.at && now - cached.at < TTL_MS) return cached.twins;
  const sql = db();
  const rows = await sql`
    select count(*)::int as twins
    from (
      select match_id from people group by match_id having count(*) >= 2
    ) pairs
  `;
  const twins = Number((rows as any[])[0]?.twins ?? 0) || 0;
  cached = { at: now, twins };
  return twins;
}

export async function GET() {
  try {
    return NextResponse.json(
      { twins: await twinsFound() },
      { headers: { 'cache-control': 'public, max-age=5, s-maxage=5' } },
    );
  } catch {
    // Never let a database hiccup put a wrong number on the page.
    return NextResponse.json({ twins: 0 }, { headers: { 'cache-control': 'no-store' } });
  }
}
