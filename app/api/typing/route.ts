import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashToken } from '@/lib/codes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One keystroke's worth of "I am typing". The client pings at most once a second;
 * the guard here means a client that pings harder still writes at most once a
 * second, and an idle person's timestamp simply ages out.
 */
export async function POST(req: Request) {
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const token = typeof body?.token === 'string' ? body.token : '';
  if (!token) return NextResponse.json({ ok: false }, { status: 400 });

  const sql = db();
  try {
    await sql`
      update people set typing_at = now()
      where token_hash = ${hashToken(token)}
        and (typing_at is null or typing_at < now() - interval '1 second')
    `;
    return NextResponse.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
