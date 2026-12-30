import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { cleanText, hashToken } from '@/lib/codes';
import { browserKey, othersIn } from '@/lib/people';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MESSAGE_LIMIT = 30;

type Me = { id: string; match_id: string; browser_id: string | null };

async function readBody(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

async function meFrom(token: string): Promise<Me | null> {
  if (!token) return null;
  const sql = db();
  const rows = await sql`
    select id, match_id, browser_id from people where token_hash = ${hashToken(token)} limit 1
  `;
  return rows.length ? (rows[0] as Me) : null;
}

/**
 * A message is yours when this browser wrote it: either the row is your own person
 * row, or it is a row this browser already held for this code from before browser
 * ids existed. The room labels messages the same way, so what looks editable is
 * what the server will actually let you edit.
 */
async function messageFor(id: number, me: Me) {
  const sql = db();
  const rows = await sql`
    select m.id, m.person_id, m.body, m.edited_at, m.deleted_at, p.browser_id
    from messages m
    join people p on p.id = m.person_id
    where m.id = ${id} and m.match_id = ${me.match_id}
    limit 1
  `;
  if (!rows.length) return null;
  const row: any = rows[0];
  const mine = row.person_id === me.id || (!!row.browser_id && row.browser_id === browserKey(me));
  return { row, mine };
}

function messageId(value: unknown): number {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

export async function POST(req: Request) {
  const body = await readBody(req);

  const token = typeof body?.token === 'string' ? body.token : '';
  const text = cleanText(body?.body, 500);
  if (!token) return NextResponse.json({ error: 'No session.' }, { status: 400 });
  if (!text) return NextResponse.json({ error: 'Write something first.' }, { status: 400 });

  const me = await meFrom(token);
  if (!me) {
    return NextResponse.json({ error: 'That session is gone. Enter your code again.' }, { status: 404 });
  }

  const sql = db();
  const others = await othersIn(me.match_id, me.id, browserKey(me));
  if (!others.length) {
    return NextResponse.json({ error: 'Nobody has matched with you yet.' }, { status: 403 });
  }

  const sent = await sql`
    select count(*)::int as n from messages
    where person_id = ${me.id} and created_at > now() - interval '5 minutes'
  `;
  if ((sent[0]?.n ?? 0) >= MESSAGE_LIMIT) {
    return NextResponse.json({ error: 'Slow down a little. Try again in a minute.' }, { status: 429 });
  }

  const inserted = await sql`
    insert into messages (match_id, person_id, body)
    values (${me.match_id}, ${me.id}, ${text})
    returning id
  `;

  // Sending ends the typing state: without this the dots would hang under a message
  // that has already arrived.
  await sql`update people set typing_at = null where id = ${me.id}`;

  return NextResponse.json({ ok: true, id: Number(inserted[0].id) });
}

/**
 * Editing rewrites the body in place and stamps edited_at, so the message keeps its
 * place in the conversation and the room can say it was edited. The new revision
 * number is what carries the change to everyone else on the next poll.
 */
export async function PATCH(req: Request) {
  const body = await readBody(req);
  const token = typeof body?.token === 'string' ? body.token : '';
  const id = messageId(body?.id);
  const text = cleanText(body?.body, 500);

  if (!token) return NextResponse.json({ error: 'No session.' }, { status: 400 });
  if (!id) return NextResponse.json({ error: 'That message is not here.' }, { status: 400 });
  if (!text) return NextResponse.json({ error: 'Write something first.' }, { status: 400 });

  const me = await meFrom(token);
  if (!me) {
    return NextResponse.json({ error: 'That session is gone. Enter your code again.' }, { status: 404 });
  }

  const found = await messageFor(id, me);
  if (!found) return NextResponse.json({ error: 'That message is not here.' }, { status: 404 });
  if (!found.mine) {
    return NextResponse.json({ error: 'You can only edit your own messages.' }, { status: 403 });
  }
  if (found.row.deleted_at) {
    return NextResponse.json({ error: 'That message was deleted.' }, { status: 409 });
  }
  if (found.row.body === text) {
    // Nothing changed, so nothing to tell the room about.
    return NextResponse.json({ ok: true, id, unchanged: true });
  }

  const sql = db();
  await sql`
    update messages
    set body = ${text}, edited_at = now(), rev = nextval('messages_rev_seq')
    where id = ${id} and match_id = ${me.match_id}
  `;

  return NextResponse.json({ ok: true, id });
}

/**
 * Two ways to delete, and neither one removes anything from the database.
 *
 * scope "me" writes a row in message_hides for this person only: the poll stops
 * returning the message for them, and everyone else's view is untouched.
 *
 * scope "everyone" stamps deleted_at on the row. The body stays exactly as written;
 * the status route simply stops sending it, and the room draws the gap instead.
 */
export async function DELETE(req: Request) {
  const body = await readBody(req);
  const token = typeof body?.token === 'string' ? body.token : '';
  const id = messageId(body?.id);
  const scope = body?.scope === 'everyone' ? 'everyone' : 'me';

  if (!token) return NextResponse.json({ error: 'No session.' }, { status: 400 });
  if (!id) return NextResponse.json({ error: 'That message is not here.' }, { status: 400 });

  const me = await meFrom(token);
  if (!me) {
    return NextResponse.json({ error: 'That session is gone. Enter your code again.' }, { status: 404 });
  }

  const found = await messageFor(id, me);
  if (!found) return NextResponse.json({ error: 'That message is not here.' }, { status: 404 });

  const sql = db();

  if (scope === 'everyone') {
    if (!found.mine) {
      return NextResponse.json({ error: 'You can only delete your own messages for everyone.' }, { status: 403 });
    }
    if (!found.row.deleted_at) {
      await sql`
        update messages
        set deleted_at = now(), rev = nextval('messages_rev_seq')
        where id = ${id} and match_id = ${me.match_id}
      `;
    }
    return NextResponse.json({ ok: true, id, scope: 'everyone' });
  }

  await sql`
    insert into message_hides (message_id, person_id)
    values (${id}, ${me.id})
    on conflict do nothing
  `;
  return NextResponse.json({ ok: true, id, scope: 'me' });
}
