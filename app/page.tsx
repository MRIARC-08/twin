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
  const [copied, setCopied] = useState(false);
  const sinceRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('new') === '1') {
      window.localStorage.removeItem(TOKEN_KEY);
      window.localStorage.removeItem(CODE_KEY);
    }
    setCode(window.localStorage.getItem(CODE_KEY) ?? '');
    const saved = window.localStorage.getItem(TOKEN_KEY);
    if (saved) setToken(saved);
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
      const res = await fetch('/api/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, name, contact }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? 'That did not go through. Try again.');
        return;
      }
      window.localStorage.setItem(TOKEN_KEY, data.token);
      window.localStorage.setItem(CODE_KEY, code.trim().toUpperCase());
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
              <span>How to reach you</span>
              <input
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="Instagram, phone, anything"
                maxLength={120}
              />
              <small className="hint">Only your twin sees this, once you have matched. Leave it blank if you would rather not.</small>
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
