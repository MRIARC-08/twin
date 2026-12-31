'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { generatedName } from '@/lib/names';
import { countVisit } from '@/lib/visits';

type Person = { id: string; name: string; contact: string };
type Status = {
  you: { id: string; name: string };
  matched: boolean;
  others: Person[];
};

const TOKEN_KEY = 'twin.token';
const CODE_KEY = 'twin.code';
const NAME_KEY = 'twin.name';
const TOKENS_KEY = 'twin.tokens';
const BROWSER_KEY = 'twin.browser';
const ID_COOKIE = 'twin_id';
const TOKENS_COOKIE = 'twin_tokens';
const IDB_NAME = 'twin';
const IDB_STORE = 'identity';
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const YEAR_SECONDS = 60 * 60 * 24 * 365;
const NOTIFY_KEY = 'twin.notify';
const PUSH_TOKEN_KEY = 'push-token';

let rememberedId = '';
let identityPromise: Promise<string> | null = null;
let tokensPromise: Promise<Record<string, string>> | null = null;
let tokenMap: Record<string, string> | null = null;

function randomId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---- the three stores: a first-party cookie, localStorage, IndexedDB ---- */

function readCookie(name: string): string {
  try {
    const all = document.cookie ? document.cookie.split(';') : [];
    for (const part of all) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
    }
  } catch {
    // Cookies blocked: the other two stores still hold it.
  }
  return '';
}

function writeCookie(name: string, value: string) {
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${YEAR_SECONDS}; Path=/; SameSite=Lax${secure}`;
  } catch {
    // Cookies blocked: the other two stores still hold it.
  }
}

function readLocal(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeLocal(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode with storage blocked: the other two stores still hold it.
  }
}

function idbOpen(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdb(key: string): Promise<string> {
  const db = await idbOpen();
  if (!db) return '';
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : '');
      req.onerror = () => resolve('');
    } catch {
      resolve('');
    }
  });
}

async function writeIdb(key: string, value: string): Promise<void> {
  const db = await idbOpen();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Write the id to all three stores, so whichever one survives can bring back the others. */
function spreadId(id: string) {
  if (!ID_PATTERN.test(id)) return;
  rememberedId = id;
  writeLocal(BROWSER_KEY, id);
  writeCookie(ID_COOKIE, id);
  void writeIdb('browser', id);
}

/**
 * One id per browser, kept across reloads and across start over: it is how the app
 * knows a second visit is still you rather than a new person. It is held in three
 * places at once and whichever one is still there when the page loads re-seeds the
 * other two, so losing one store costs nothing. A new id is only minted when all
 * three are empty.
 */
async function resolveIdentity(): Promise<string> {
  if (rememberedId) return rememberedId;
  const found = [readCookie(ID_COOKIE), readLocal(BROWSER_KEY), await readIdb('browser')].find((value) =>
    ID_PATTERN.test(value),
  );
  const id = found ?? randomId();
  spreadId(id);
  return id;
}

function ensureIdentity(): Promise<string> {
  if (!identityPromise) identityPromise = resolveIdentity();
  return identityPromise;
}

/** The same normalisation the field uses, so a code always maps to one entry. */
function codeKey(code: string): string {
  return code.replace(/\s+/g, '').toUpperCase();
}

function parseTokens(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    Object.keys(parsed).forEach((key) => {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === 'string' && value) out[key] = value;
    });
    return out;
  } catch {
    return {};
  }
}

async function saveTokens(tokens: Record<string, string>) {
  tokenMap = tokens;
  const raw = JSON.stringify(tokens);
  writeLocal(TOKENS_KEY, raw);
  // A cookie this size is near the per-site limit, so the other two stores carry it.
  if (raw.length < 3500) writeCookie(TOKENS_COOKIE, raw);
  await writeIdb('tokens', raw);
}

/**
 * The token this browser was given for a code, kept after start over. It is how a
 * row written before browser ids existed is still known to be yours, rather than
 * someone you matched with. Same three stores as the id, healed the same way.
 */
async function resolveTokens(): Promise<Record<string, string>> {
  if (tokenMap) return tokenMap;
  const merged: Record<string, string> = {};
  const sources = [readCookie(TOKENS_COOKIE), readLocal(TOKENS_KEY), await readIdb('tokens')];
  sources.forEach((raw) => {
    const found = parseTokens(raw);
    Object.keys(found).forEach((key) => {
      if (!merged[key]) merged[key] = found[key];
    });
  });
  await saveTokens(merged);
  return merged;
}

function ensureTokens(): Promise<Record<string, string>> {
  if (!tokensPromise) tokensPromise = resolveTokens();
  return tokensPromise;
}

async function currentTokens(): Promise<Record<string, string>> {
  if (tokenMap) return tokenMap;
  return ensureTokens();
}

/**
 * A session saved before this browser kept one token per code still names the row it
 * held, so carry it across before anything clears it.
 */
function seedTokensFromSession() {
  const heldToken = readLocal(TOKEN_KEY);
  const heldCode = readLocal(CODE_KEY);
  if (!heldToken || !heldCode) return;
  const key = codeKey(heldCode);
  if (!key) return;
  const merged = parseTokens(readLocal(TOKENS_KEY));
  if (merged[key]) return;
  merged[key] = heldToken;
  writeLocal(TOKENS_KEY, JSON.stringify(merged));
}

async function rememberTokenFor(code: string, token: string) {
  const key = codeKey(code);
  if (!key || !token) return;
  const tokens = { ...(await currentTokens()) };
  tokens[key] = token;
  await saveTokens(tokens);
}

/* ---- telling someone, not only showing them ---- */

let chimeContext: AudioContext | null = null;

/**
 * A browser will not make a sound until it has seen a real tap, so the audio is
 * opened on the one gesture this page is sure to get: the join button. The same
 * context can then chime when the match lands, however much later that is.
 */
function openAudio() {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    chimeContext = chimeContext ?? new Ctx();
    if (chimeContext.state === 'suspended') void chimeContext.resume();
  } catch {
    chimeContext = null;
  }
}

/** Two soft notes, the way a phone says something small arrived. */
function chime() {
  const ctx = chimeContext;
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const at = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = at + i * 0.15;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.42);
    });
  } catch {
    // A sound that will not play is no reason to drop the notification.
  }
}

/**
 * The system notification, which is the only thing that reaches someone who is not
 * looking at this tab. Chrome on Android has no Notification constructor, so there
 * it has to go through the service worker; a browser without one falls back.
 */
async function systemNotice(title: string, body: string) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (reg) {
        await reg.showNotification(title, { body, tag: 'twin-match', data: { url: '/room' } });
        return;
      }
    }
    new Notification(title, { body, tag: 'twin-match' });
  } catch {
    // The title and the chime have already said it.
  }
}

/** The moment a match lands: the tab strip, a sound, and the phone if it can. */
function announceMatch(names: string[]) {
  const who = names.map((n) => n.trim()).filter(Boolean);
  const line = who.length ? `${who.join(' and ')} pasted the same code.` : 'someone pasted the same code.';
  document.title = 'your twin is here';
  chime();
  void systemNotice('your twin is here', line);
}

function base64ToBytes(value: string): Uint8Array {
  const padded = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * This browser's subscription to push, saved against this person. The token goes
 * into IndexedDB as well, because the worker that receives the push cannot read
 * localStorage and needs a way to ask the app who it is.
 */
async function subscribeToPush(token: string): Promise<boolean> {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const res = await fetch('/api/push', { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      const key = data && typeof data.key === 'string' ? data.key : '';
      if (!key) return false;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes(key) });
    }
    await writeIdb(PUSH_TOKEN_KEY, token);
    const saved = await fetch('/api/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, subscription: sub.toJSON() }),
    });
    return saved.ok;
  } catch {
    return false;
  }
}

/**
 * The one fair moment to ask: they have joined, nothing has happened yet, and they
 * are about to leave the tab. Asked once, never on a first load, and a browser that
 * already allows it is never asked at all.
 */
function TellMe({ token }: { token: string }) {
  const [state, setState] = useState<'hidden' | 'offer' | 'busy' | 'on'>('hidden');

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!('serviceWorker' in navigator) || typeof Notification === 'undefined') return;
      if (Notification.permission === 'granted') {
        const ok = await subscribeToPush(token);
        if (alive && ok) setState('on');
        return;
      }
      if (Notification.permission === 'denied') return;
      if (window.localStorage.getItem(NOTIFY_KEY) === 'asked') return;
      if (alive) setState('offer');
    })();
    return () => {
      alive = false;
    };
  }, [token]);

  async function ask() {
    setState('busy');
    try {
      const permission = await Notification.requestPermission();
      window.localStorage.setItem(NOTIFY_KEY, 'asked');
      if (permission !== 'granted') {
        setState('hidden');
        return;
      }
      const ok = await subscribeToPush(token);
      setState(ok ? 'on' : 'hidden');
    } catch {
      setState('hidden');
    }
  }

  if (state === 'hidden') return null;
  if (state === 'on') return <p className="tell on">we&rsquo;ll tap you when they arrive</p>;
  return (
    <p className="tell">
      <button className="linkish" type="button" onClick={ask} disabled={state === 'busy'}>
        {state === 'busy' ? 'asking…' : 'tell me when they arrive'}
      </button>
      <span>even with this closed</span>
    </p>
  );
}

/** The one honest number: pairs that have actually found each other. Nothing at all below one. */
function TwinsFound({ count }: { count: number | null }) {
  if (!count || count < 1) return null;
  return (
    <div className="twins">
      <span className="count">{count}</span>
      <span className="label">
        {count === 1 ? 'twin' : 'twins'}
        <br />
        found so far
      </span>
    </div>
  );
}

export default function Page() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [suggested, setSuggested] = useState('');
  const [contact, setContact] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [twins, setTwins] = useState<number | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    seedTokensFromSession();
    if (params.get('new') === '1') {
      window.localStorage.removeItem(TOKEN_KEY);
      window.localStorage.removeItem(CODE_KEY);
    }
    setCode(window.localStorage.getItem(CODE_KEY) ?? '');
    // A name field that is already filled in, the way Snapchat hands you one: the
    // last name this browser joined under, or a fresh two-word one to accept or type
    // over. Set after mount so the server's render and the browser's agree.
    const held = window.localStorage.getItem(NAME_KEY) ?? '';
    const offer = generatedName();
    setSuggested(offer);
    setName(held || offer);
    const saved = window.localStorage.getItem(TOKEN_KEY);
    if (saved) setToken(saved);
    // Read the identity and the tokens on load and write every copy back, so a store
    // that was lost on this device is re-seeded before anything else happens.
    void ensureIdentity().then(() => countVisit());
    void currentTokens();
  }, []);

  useEffect(() => {
    let alive = true;
    fetch('/api/count', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (alive && data && typeof data.twins === 'number') setTwins(data.twins);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  /**
   * The home route owns joining and waiting. The moment this session has a twin,
   * the conversation belongs to /room, so the home route hands over and stops.
   */
  const pull = useCallback(
    async (tk: string) => {
      const res = await fetch(`/api/status?token=${encodeURIComponent(tk)}`, { cache: 'no-store' });
      if (res.status === 404) {
        window.localStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setStatus(null);
        return;
      }
      if (!res.ok) return;
      const data: Status = await res.json();
      if (data.matched) {
        announceMatch(data.others.map((o) => o.name));
        router.replace('/room');
        return;
      }
      setStatus(data);
    },
    [router],
  );

  useEffect(() => {
    if (!token) return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      pull(token).catch(() => {});
    };
    tick();
    const id = window.setInterval(tick, 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [token, pull]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    // The join tap is the one real gesture this page gets, and a browser will not
    // make a sound later without it.
    openAudio();
    setError('');
    setBusy(true);
    try {
      const id = await ensureIdentity();
      const tokens = await currentTokens();
      const res = await fetch('/api/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code,
          name,
          suggestedName: suggested,
          contact,
          browserId: id,
          token: tokens[codeKey(code)] ?? '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? 'That did not go through. Try again.');
        return;
      }
      window.localStorage.setItem(TOKEN_KEY, data.token);
      window.localStorage.setItem(CODE_KEY, typeof data.code === 'string' ? data.code : codeKey(code));
      // The name actually stored, which may be a generated one if the field was left
      // blank. Kept so the next visit offers the same person rather than a new name.
      const stored = typeof data.you?.name === 'string' ? data.you.name : '';
      if (stored) {
        window.localStorage.setItem(NAME_KEY, stored);
        setName(stored);
      }
      await rememberTokenFor(code, data.token);
      if (typeof data.code === 'string') await rememberTokenFor(data.code, data.token);
      if (typeof data.browserId === 'string') spreadId(data.browserId);
      if (data.matched) {
        announceMatch(((data.others ?? []) as Person[]).map((o) => o.name));
        setToken(data.token);
        router.replace('/room');
        return;
      }
      setStatus({ you: data.you, matched: data.matched, others: data.others });
      setToken(data.token);
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    window.localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setStatus(null);
    setError('');
  }

  return (
    <div className="shell">
      <div className="top">
        <span className="mark">twin</span>
        <span>newton school &middot; year wrap</span>
      </div>

      {!token && (
        <div className="stage">
          <h1>
            Find your <em>twin</em>.
          </h1>
          <p className="lede">
            Your wrap gave you a code, and so did someone else&rsquo;s. Paste yours here. The moment the
            same code comes in from the other side, you both get told.
          </p>

          <TwinsFound count={twins} />

          <form className="join" onSubmit={submit}>
            <label className="field code">
              <span>Your twin code</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="PASTE IT"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={80}
                required
              />
            </label>

            <label className="field">
              <span>Your name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="So they know who you are"
                maxLength={40}
              />
              {name === suggested && (
                <small className="hint">we picked one for you &middot; type over it if you like</small>
              )}
            </label>

            <label className="field">
              <span>Contact</span>
              <input
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="optional"
                maxLength={120}
              />
            </label>

            <button className="go" type="submit" disabled={busy || code.trim().length < 3}>
              {busy ? 'Checking\u2026' : 'Find my twin'}
            </button>
            {error && <p className="error">{error}</p>}
          </form>
        </div>
      )}

      {token && !status?.matched && (
        <div className="stage">
          <div className="dots" aria-hidden="true">
            <i />
            <i />
          </div>
          <p className="eyebrow">code in</p>
          <div className="yourcode">{code || '\u2014'}</div>
          <h1>
            Waiting for your <em>twin</em>.
          </h1>
          <p className="lede">
            Nothing yet. Leave this tab open &mdash; it checks every couple of seconds, and it will
            change on its own the second the other side shows up.
          </p>
          <TellMe token={token} />
          <TwinsFound count={twins} />
          <button className="linkish" type="button" onClick={startOver}>
            Wrong code? start over
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      )}

      {token && status?.matched && (
        <div className="stage">
          <div className="dots" aria-hidden="true">
            <i />
            <i />
          </div>
          <p className="eyebrow">matched</p>
          <h1>
            You found <em>each other</em>.
          </h1>
          <p className="lede">Opening your room&hellip;</p>
        </div>
      )}

      <div className="foot">your code is never shown to anyone else</div>
    </div>
  );
}
