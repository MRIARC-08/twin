import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashToken } from '@/lib/codes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The public half of the VAPID pair, handed to the browser when it subscribes rather
 * than baked in at build time, so a new pair does not need a new build.
 */
export async function GET() {
  return NextResponse.json(
    { key: process.env.VAPID_PUBLIC_KEY ?? '' },
    { headers: { 'cache-control': 'public, max-age=300' } },
  );
}

type Sub = { endpoint: string; p256dh: string; auth: string };

function cleanSub(value: any): Sub | null {
  const endpoint = typeof value?.endpoint === 'string' ? value.endpoint.trim() : '';
  const p256dh = typeof value?.keys?.p256dh === 'string' ? value.keys.p256dh.trim() : '';
  const auth = typeof value?.keys?.auth === 'string' ? value.keys.auth.trim() : '';
  if (!/^https:\/\/\S+$/.test(endpoint) || endpoint.length > 600) return null;
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(p256dh)) return null;
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(auth)) return null;
  return { endpoint, p256dh, auth };
}

async function meFrom(token: string) {
  const sql = db();
  const rows = await sql`select id from people where token_hash = ${hashToken(token)} limit 1`;
  return rows.length ? (rows[0] as { id: string }) : null;
}

/** One row per browser that allowed notifications, keyed on its push endpoint. */
export async function POST(req: Request) {
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const token = typeof body?.token === 'string' ? body.token : '';
  const sub = cleanSub(body?.subscription);
  if (!token) return NextResponse.json({ ok: false }, { status: 400 });
  if (!sub) return NextResponse.json({ ok: false }, { status: 400 });

  const me = await meFrom(token);
  if (!me) return NextResponse.json({ ok: false }, { status: 404 });

  try {
    const sql = db();
    await sql`
      insert into push_subs (person_id, endpoint, p256dh, auth)
      values (${me.id}, ${sub.endpoint}, ${sub.p256dh}, ${sub.auth})
      on conflict (endpoint) do update
        set person_id = excluded.person_id,
            p256dh = excluded.p256dh,
            auth = excluded.auth,
            failed_at = null
    `;
    return NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** A browser taking its permission back stops being pushed at, and the row stays. */
export async function DELETE(req: Request) {
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const token = typeof body?.token === 'string' ? body.token : '';
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : '';
  if (!token || !endpoint) return NextResponse.json({ ok: false }, { status: 400 });

  const me = await meFrom(token);
  if (!me) return NextResponse.json({ ok: false }, { status: 404 });

  try {
    const sql = db();
    await sql`
      update push_subs set failed_at = now()
      where endpoint = ${endpoint} and person_id = ${me.id} and failed_at is null
    `;
    return NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
