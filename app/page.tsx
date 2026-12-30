'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Person = { id: string; name: string; contact: string };
type Msg = { id: number; personId: string; body: string; at: string };
type Status = {
  you: { id: string; name: string };
  matched: boolean;
  others: Person[];
  messages: Msg[];
};

const TOKEN_KEY = 'twin.token';
const CODE_KEY = 'twin.code';
const TOKENS_KEY = 'twin.tokens';
const BROWSER_KEY = 'twin.browser';
const ID_COOKIE = 'twin_id';
const TOKENS_COOKIE = 'twin_tokens';
const IDB_NAME = 'twin';
const IDB_STORE = 'identity';
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const YEAR_SECONDS = 60 * 60 * 24 * 365;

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
  const [token, setToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [twins, setTwins] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const sinceRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    seedTokensFromSession();
    if (params.get('new') === '1') {
      window.localStorage.removeItem(TOKEN_KEY);
      window.localStorage.removeItem(CODE_KEY);
    }
    setCode(window.localStorage.getItem(CODE_KEY) ?? '');
    const saved = window.localStorage.getItem(TOKEN_KEY);
    if (saved) setToken(saved);
    // Read the identity and the tokens on load and write every copy back, so a store
    // that was lost on this device is re-seeded before anything else happens.
    void ensureIdentity();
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

  const pull = useCallback(async (tk: string) => {
    const res = await fetch(`/api/status?token=${encodeURIComponent(tk)}&since=${sinceRef.current}`, {
      cache: 'no-store',
    });
    if (res.status === 404) {
      window.localStorage.removeItem(TOKEN_KEY);
      setToken(null);
      setStatus(null);
      setMessages([]);
      return;
    }
    if (!res.ok) return;
    const data: Status = await res.json();
    setStatus(data);
    if (data.messages.length) {
      sinceRef.current = data.messages[data.messages.length - 1].id;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const fresh = data.messages.filter((m) => !seen.has(m.id));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
    }
  }, []);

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

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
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
      await rememberTokenFor(code, data.token);
      if (typeof data.code === 'string') await rememberTokenFor(data.code, data.token);
      if (typeof data.browserId === 'string') spreadId(data.browserId);
      sinceRef.current = 0;
      setMessages([]);
      setStatus({ you: data.you, matched: data.matched, others: data.others, messages: [] });
      setToken(data.token);
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    const body = draft.trim();
    if (!body) return;
    setError('');
    setDraft('');
    try {
      const res = await fetch('/api/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, body }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error ?? 'That message did not send.');
        setDraft(body);
        return;
      }
      await pull(token);
    } catch {
      setError('No connection. That message did not send.');
      setDraft(body);
    }
  }

  function startOver() {
    window.localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setStatus(null);
    setMessages([]);
    setError('');
    sinceRef.current = 0;
  }

  async function copyContact(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  const nameFor = (personId: string) => {
    if (status && personId === status.you.id) return status.you.name || 'you';
    const other = status?.others.find((o) => o.id === personId);
    return other?.name || 'your twin';
  };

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
          <TwinsFound count={twins} />
          <button className="linkish" type="button" onClick={startOver}>
            Wrong code? start over
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      )}

      {token && status?.matched && (
        <div className="stage">
          <p className="eyebrow">matched</p>
          <h1>
            You found <em>each other</em>.
          </h1>
          <p className="lede">
            {status.others.length === 1
              ? 'One other person in your batch had this code.'
              : `${status.others.length} others in your batch had this code.`}
          </p>

          {status.others.map((person) => (
            <div className="twin" key={person.id}>
              <p className="name">{person.name || 'Someone from your batch'}</p>
              {person.contact ? (
                <div className="contact">
                  <code>{person.contact}</code>
                  <button className="copy" type="button" onClick={() => copyContact(person.contact)}>
                    {copied ? 'copied' : 'copy'}
                  </button>
                </div>
              ) : (
                <div className="contact">
                  <code>no contact left</code>
                </div>
              )}
            </div>
          ))}

          <div className="chat">
            <p className="eyebrow">say something</p>
            <div className="log" ref={logRef}>
              {messages.length === 0 ? (
                <p className="empty">Nothing here yet. Say hi.</p>
              ) : (
                messages.map((m) => (
                  <div className={m.personId === status.you.id ? 'msg mine' : 'msg'} key={m.id}>
                    <p className="who">{nameFor(m.personId)}</p>
                    <p>{m.body}</p>
                  </div>
                ))
              )}
            </div>
            <form className="say" onSubmit={send}>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Say hi"
                maxLength={500}
                autoComplete="off"
              />
              <button type="submit" disabled={!draft.trim()}>
                Send
              </button>
            </form>
            {error && <p className="error">{error}</p>}
          </div>

          <button className="linkish" type="button" onClick={startOver}>
            Not your code? start over
          </button>
        </div>
      )}

      <div className="foot">your code is never shown to anyone else</div>
    </div>
  );
}
