import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashToken } from '@/lib/codes';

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
    select id, match_id, name from people where token_hash = ${hashToken(token)} limit 1
  `;
  if (!me.length) {
    return NextResponse.json({ error: 'That session is gone. Enter your code again.' }, { status: 404 });
  }
  const row: any = me[0];

  const others = await sql`
    select id, name, contact from people
    where match_id = ${row.match_id} and id <> ${row.id}
    order by created_at asc
    limit 50
  `;

  const messages = await sql`
    select id, person_id, body, created_at from messages
    where match_id = ${row.match_id} and id > ${since}
    order by id asc
    limit 200
  `;

  return NextResponse.json({
    you: { id: row.id, name: row.name },
    matched: others.length > 0,
    others: others.map((r: any) => ({ id: r.id, name: r.name, contact: r.contact })),
    messages: messages.map((m: any) => ({
      id: Number(m.id),
      personId: m.person_id,
      body: m.body,
      at: m.created_at,
    })),
  });
}
