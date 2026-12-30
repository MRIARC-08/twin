import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { cleanText, hashCode, hashIp, hashToken, newToken, normalizeCode } from '@/lib/codes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const JOIN_LIMIT = 12;

export async function POST(req: Request) {
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }

  const code = normalizeCode(typeof body?.code === 'string' ? body.code : '');
  if (code.length < 3 || code.length > 64) {
    return NextResponse.json({ error: 'That code looks short. Paste the whole thing.' }, { status: 400 });
  }

  const name = cleanText(body?.name, 40);
  const contact = cleanText(body?.contact, 120);
  const sql = db();
  const ip = hashIp((req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim());

  try {
    const recent = await sql`
      select count(*)::int as n from throttle
      where kind = 'join' and key = ${ip} and ts > now() - interval '1 hour'
    `;
    if ((recent[0]?.n ?? 0) >= JOIN_LIMIT) {
      return NextResponse.json({ error: 'Too many codes from this connection. Try again in an hour.' }, { status: 429 });
    }
    await sql`insert into throttle (kind, key) values ('join', ${ip})`;

    const token = newToken();
    const matchRows = await sql`
      insert into matches (code_hash) values (${hashCode(code)})
      on conflict (code_hash) do update set code_hash = excluded.code_hash
      returning id
    `;
    const matchId = matchRows[0].id as string;

    const me = await sql`
      insert into people (match_id, name, contact, token_hash)
      values (${matchId}, ${name}, ${contact}, ${hashToken(token)})
      returning id
    `;

    const others = await sql`
      select id, name, contact from people
      where match_id = ${matchId} and id <> ${me[0].id}
      order by created_at asc
      limit 50
    `;

    return NextResponse.json({
      token,
      you: { id: me[0].id, name, contact },
      others: others.map((r: any) => ({ id: r.id, name: r.name, contact: r.contact })),
      matched: others.length > 0,
    });
  } catch {
    return NextResponse.json({ error: 'Something broke on our side. Try again.' }, { status: 500 });
  }
}
