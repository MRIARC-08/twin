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
    select id, match_id, name, contact, browser_id from people where token_hash = ${hashToken(token)} limit 1
  `;
  if (!me.length) {
    return NextResponse.json({ error: 'That session is gone. Enter your code again.' }, { status: 404 });
  }
  const row: any = me[0];
  const key = browserKey(row);

  // Every poll is also a heartbeat: it is how the other side knows this person is
  // here. Writing only when the stamp is a few seconds old keeps a poll every two
  // seconds from turning into a write every two seconds.
  await sql`
    update people set last_seen = now()
    where id = ${row.id} and (last_seen is null or last_seen < now() - interval '4 seconds')
  `;

  const others = await othersIn(row.match_id, row.id, key);

  const messages = await sql`
    select m.id, m.person_id, m.body, m.created_at, p.browser_id from messages m
    join people p on p.id = m.person_id
    where m.match_id = ${row.match_id} and m.id > ${since}
    order by m.id asc
    limit 200
  `;

  return NextResponse.json({
    you: { id: row.id, name: row.name, contact: row.contact ?? '' },
    matched: others.length > 0,
    // Each person carries their own presence and typing state, so a room with more
    // than one other person can say who is here and who is writing.
    others: others.map((o) => ({
      id: o.id,
      name: o.name,
      contact: o.contact,
      present: o.present,
      typing: o.typing,
    })),
    typing: others.some((o) => o.typing),
    typingNames: others.filter((o) => o.typing).map((o) => o.name),
    present: others.some((o) => o.present),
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
