import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  cleanText,
  cleanToken,
  hashCode,
  hashBrowserId,
  hashIp,
  hashToken,
  newToken,
  normalizeCode,
} from '@/lib/codes';
import { cleanBrowserId, nameFor, newBrowserId, othersIn } from '@/lib/people';
import { announceMatch } from '@/lib/push';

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

  const submitted = cleanText(body?.name, 40);
  // What the field held when the form opened. A name still equal to it was accepted
  // rather than typed, so it is ours to make unique within the match; anything else
  // is the person's own and is kept as typed.
  const suggested = cleanText(body?.suggestedName, 40);
  const accepted = submitted !== '' && suggested !== '' && submitted.toLowerCase() === suggested.toLowerCase();
  const contact = cleanText(body?.contact, 120);
  // The browser's own id, so the same browser joining twice stays one person.
  const browserId = cleanBrowserId(body?.browserId) || newBrowserId();
  // The token this browser was given for this code last time, sent back on a later
  // join. It is what recognises a row written before browser ids existed.
  const rememberedToken = cleanToken(body?.token);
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

    // The row this browser already holds for this code, by the token it kept from
    // last time. Only counts when it belongs to this same code.
    const remembered = rememberedToken
      ? await sql`
          select id, match_id, browser_id from people
          where token_hash = ${hashToken(rememberedToken)}
          limit 1
        `
      : [];

    // This browser has already joined with this code: hand back the row it
    // already had instead of making a second one.
    const existing = remembered.length && remembered[0].match_id === matchId
      ? []
      : await sql`
          select id from people
          where match_id = ${matchId} and browser_id = ${browserId}
          order by created_at asc
          limit 1
        `;

    const reuseId: string | null =
      (remembered.length && remembered[0].match_id === matchId ? (remembered[0].id as string) : null) ??
      (existing.length ? (existing[0].id as string) : null);

    let me: any;
    if (reuseId) {
      // A row with no browser id yet is this browser's row: it gets the id now, so
      // the next visit is recognised without needing the token again. A field left
      // blank on a rejoin keeps whatever the row already said, and so does a
      // suggestion accepted untouched: a name already stored here is not replaced by
      // a fresh one just because this visit's form offered it.
      const current = await sql`select name from people where id = ${reuseId} limit 1`;
      const held = String((current as any[])[0]?.name ?? '').trim();
      let name: string;
      if (!submitted) {
        // Nothing in the field: keep the name this row already has, or give it one.
        name = held || (await nameFor(matchId, reuseId, '', true));
      } else if (accepted && held) {
        // A suggestion accepted untouched does not rename a person who already has a name.
        name = held;
      } else if (accepted) {
        name = await nameFor(matchId, reuseId, submitted, true);
      } else {
        // Typed by hand: their name, kept exactly.
        name = submitted;
      }
      const updated = await sql`
        update people
        set name = ${name},
            contact = case when ${contact} <> '' then ${contact} else contact end,
            browser_id = coalesce(browser_id, ${browserId}),
            token_hash = ${hashToken(token)}
        where id = ${reuseId}
        returning id, name, contact, browser_id
      `;
      me = updated[0];
    } else {
      // Nobody joins without a name: a blank field becomes a generated one, made
      // unique within this match so two blank fields are never two same-named people.
      const name = await nameFor(matchId, null, submitted, accepted || submitted === '');
      const inserted = await sql`
        insert into people (match_id, name, contact, token_hash, browser_id)
        values (${matchId}, ${name}, ${contact}, ${hashToken(token)}, ${browserId})
        returning id, name, contact, browser_id
      `;
      me = inserted[0];
    }

    // Both ids this person is known by: the browser's own, and whatever the row
    // carried before this visit.
    const keys = [browserId];
    if (me.browser_id && me.browser_id !== browserId) keys.push(me.browser_id as string);

    const others = await othersIn(matchId, me.id as string, keys);

    // The other side may have closed the tab hours ago, and a push is the only way
    // that person hears about this at all. It goes out before the response, so a
    // browser that closes the page the moment it is told cannot cut it off.
    if (others.length) await announceMatch(matchId, me.id as string, others.map((o) => o.id));

    return NextResponse.json({
      token,
      code,
      browserId,
      you: { id: me.id, name: me.name, contact: me.contact },
      others,
      matched: others.length > 0,
    });
  } catch {
    return NextResponse.json({ error: 'Something broke on our side. Try again.' }, { status: 500 });
  }
}
