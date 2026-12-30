import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashToken } from '@/lib/codes';
import { browserKey, othersIn } from '@/lib/people';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get('token') ?? '';
  const since = Number(url.searchParams.get('since') ?? '0') || 0;

  if (!token) {
    return NextResponse.json({ error: 'No session.' }, { status: 400 });
  }

  const sql = db();
  const me = await sql`
    select id, match_id, name, browser_id from people where token_hash = ${hashToken(token)} limit 1
  `;
  if (!me.length) {
    return NextResponse.json({ error: 'That session is gone. Enter your code again.' }, { status: 404 });
  }
  const row: any = me[0];
  const key = browserKey(row);

  const others = await othersIn(row.match_id, row.id, key);

  const messages = await sql`
    select m.id, m.person_id, m.body, m.created_at, p.browser_id from messages m
    join people p on p.id = m.person_id
    where m.match_id = ${row.match_id} and m.id > ${since}
    order by m.id asc
    limit 200
  `;

  return NextResponse.json({
    you: { id: row.id, name: row.name },
    matched: others.length > 0,
    others,
    messages: messages.map((m: any) => ({
      id: Number(m.id),
      // Anything written from this browser is yours, so it is labelled as yours
      // rather than as someone else talking to you.
      personId: (m.browser_id || m.person_id) === key ? row.id : m.person_id,
      body: m.body,
      at: m.created_at,
    })),
  });
}
