import { createPrivateKey, sign } from 'node:crypto';
import { db } from '@/lib/db';

/**
 * Web Push without a library. The request is signed with VAPID and carries no
 * payload, so there is nothing to encrypt: the service worker that receives it asks
 * the app what happened and shows that. Nothing about anyone travels through a push
 * service, and no dependency has to be kept in step with the app.
 */
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:hello@mriarc.me';

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

let signingKey: ReturnType<typeof createPrivateKey> | null = null;
let keyLoaded = false;

/** The VAPID private key, decoded once per instance. Null when it is not configured. */
function privateKey() {
  if (keyLoaded) return signingKey;
  keyLoaded = true;
  const raw = process.env.VAPID_PRIVATE_KEY ?? '';
  if (!raw) return null;
  try {
    signingKey = createPrivateKey({ key: Buffer.from(raw, 'base64url'), format: 'der', type: 'pkcs8' });
  } catch {
    signingKey = null;
  }
  return signingKey;
}

/** The Authorization header for one endpoint: a JWT for that push service, ES256. */
function authorization(endpoint: string, key: NonNullable<ReturnType<typeof privateKey>>, publicKey: string): string {
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64url(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
      sub: SUBJECT,
    }),
  );
  const unsigned = `${header}.${claims}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${publicKey}`;
}

/**
 * Tell every browser this person allowed notifications in. A subscription the push
 * service no longer knows (a browser cleared, a permission taken back) is marked
 * rather than deleted: the row stays, it just stops being tried.
 */
export async function pushTo(personId: string): Promise<number> {
  const key = privateKey();
  const publicKey = process.env.VAPID_PUBLIC_KEY ?? '';
  if (!key || !publicKey) return 0;

  const sql = db();
  let subs: any[] = [];
  try {
    subs = (await sql`
      select id, endpoint from push_subs where person_id = ${personId} and failed_at is null
    `) as any[];
  } catch {
    return 0;
  }

  let sent = 0;
  await Promise.all(
    subs.map(async (sub) => {
      const endpoint = sub.endpoint as string;
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: authorization(endpoint, key, publicKey), TTL: '86400', Urgency: 'normal' },
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          sent += 1;
          return;
        }
        if (res.status === 404 || res.status === 410) {
          await sql`update push_subs set failed_at = now() where id = ${sub.id}`;
        }
      } catch {
        // A push that will not go out now is not worth failing a join over.
      }
    }),
  );
  return sent;
}

/**
 * Tell the rest of a match that it exists, once. The claim is the update itself, so
 * two people joining in the same second cannot both send it. The joiner is stamped
 * too: their own tab already says it, and nobody should be pushed twice.
 */
export async function announceMatch(matchId: string, joinerId: string, others: string[]): Promise<void> {
  const sql = db();
  try {
    for (const id of others) {
      const claimed = (await sql`
        update people set notified_at = now()
        where id = ${id} and match_id = ${matchId} and notified_at is null
        returning id
      `) as any[];
      if (claimed.length) await pushTo(id);
    }
    await sql`update people set notified_at = now() where id = ${joinerId} and notified_at is null`;
  } catch {
    // Nothing here is worth failing a join over.
  }
}
