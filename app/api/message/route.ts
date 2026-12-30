import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { cleanText, hashToken } from '@/lib/codes';
import { browserKey, othersIn } from '@/lib/people';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MESSAGE_LIMIT = 30;

export async function POST(req: Request) {
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }

  const token = typeof body?.token === 'string' ? body.token : '';
  const text = cleanText(body?.body, 500);
  if (!token) return NextResponse.json({ error: 'No session.' }, { status: 400 });
  if (!text) return NextResponse.json({ error: 'Write something first.' }, { status: 400 });

  const sql = db();
  const me = await sql`
    select id, match_id, browser_id from people where token_hash = ${hashToken(token)} limit 1
  `;
  if (!me.length) {
    return NextResponse.json({ error: 'That session is gone. Enter your code again.' }, { status: 404 });
  }
  const row: any = me[0];

  const others = await othersIn(row.match_id, row.id, browserKey(row));
  if (!others.length) {
    return NextResponse.json({ error: 'Nobody has matched with you yet.' }, { status: 403 });
  }

  const sent = await sql`
    select count(*)::int as n from messages
    where person_id = ${row.id} and created_at > now() - interval '5 minutes'
  `;
  if ((sent[0]?.n ?? 0) >= MESSAGE_LIMIT) {
    return NextResponse.json({ error: 'Slow down a little. Try again in a minute.' }, { status: 429 });
  }

  const inserted = await sql`
    insert into messages (match_id, person_id, body)
    values (${row.match_id}, ${row.id}, ${text})
    returning id
  `;

  // Sending ends the typing state: without this the dots would hang under a message
  // that has already arrived.
  await sql`update people set typing_at = null where id = ${row.id}`;

  return NextResponse.json({ ok: true, id: Number(inserted[0].id) });
}
