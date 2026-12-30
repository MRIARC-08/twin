import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { cleanText, hashCode, hashBrowserId, hashIp, hashToken, newToken, normalizeCode } from '@/lib/codes';
import { cleanBrowserId, newBrowserId, othersIn } from '@/lib/people';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A whole hostel or campus can sit behind one public IP, so the per-IP ceiling is
// only there to catch a script; the per-browser ceiling is what limits one person.
const IP_JOIN_LIMIT = 600;
const BROWSER_JOIN_LIMIT = 20;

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
  // The browser's own id, so the same browser joining twice stays one person.
  const browserId = cleanBrowserId(body?.browserId) || newBrowserId();
  const sql = db();
  const ip = hashIp((req.headers.get('x-forwarded-for') ?? 'local').split(',')[0].trim());
  const browser = hashBrowserId(browserId);

  try {
    const recent = await sql`
      select
        (select count(*)::int from throttle where kind = 'join' and key = ${ip} and ts > now() - interval '1 hour') as by_ip,
        (select count(*)::int from throttle where kind = 'join-browser' and key = ${browser} and ts > now() - interval '1 hour') as by_browser
    `;
    if ((recent[0]?.by_ip ?? 0) >= IP_JOIN_LIMIT) {
      return NextResponse.json({ error: 'Too many codes from this network right now. Try again in a few minutes.' }, { status: 429 });
    }
    if ((recent[0]?.by_browser ?? 0) >= BROWSER_JOIN_LIMIT) {
      return NextResponse.json({ error: 'Too many tries from this device. Try again in a few minutes.' }, { status: 429 });
    }
    await sql`insert into throttle (kind, key) values ('join', ${ip}), ('join-browser', ${browser})`;

    const token = newToken();
    const matchRows = await sql`
      insert into matches (code_hash) values (${hashCode(code)})
      on conflict (code_hash) do update set code_hash = excluded.code_hash
      returning id
    `;
    const matchId = matchRows[0].id as string;

    const me = await sql`
      insert into people (match_id, name, contact, token_hash, browser_id)
      values (${matchId}, ${name}, ${contact}, ${hashToken(token)}, ${browserId})
      returning id
    `;

    const others = await othersIn(matchId, me[0].id as string, browserId);

    return NextResponse.json({
      token,
      browserId,
      you: { id: me[0].id, name, contact },
      others,
      matched: others.length > 0,
    });
  } catch {
    return NextResponse.json({ error: 'Something broke on our side. Try again.' }, { status: 500 });
  }
}
