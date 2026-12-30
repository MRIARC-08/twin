'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

type Person = { id: string; name: string; contact: string };
type Msg = { id: number; personId: string; body: string; at: string };
type Status = {
  you: { id: string; name: string };
  matched: boolean;
  others: Person[];
  messages: Msg[];
  typing: boolean;
  present: boolean;
};

const TOKEN_KEY = 'twin.token';
const CODE_KEY = 'twin.code';

/** 9:41 pm, the way a chat app writes it. */
function clock(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
}

type Group = { personId: string; mine: boolean; items: Msg[] };

function group(messages: Msg[], youId: string | undefined): Group[] {
  const groups: Group[] = [];
  messages.forEach((m) => {
    const mine = !!youId && m.personId === youId;
    const last = groups[groups.length - 1];
    if (last && last.personId === m.personId) last.items.push(m);
    else groups.push({ personId: m.personId, mine, items: [m] });
  });
  return groups;
}

export default function Room() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const sinceRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);
  const typedAtRef = useRef(0);

  // The room opens on the session this browser already holds. No code, no name.
  useEffect(() => {
    const saved = window.localStorage.getItem(TOKEN_KEY);
    if (!saved) {
      router.replace('/');
      return;
    }
    setCode(window.localStorage.getItem(CODE_KEY) ?? '');
    setToken(saved);
  }, [router]);

  const pull = useCallback(
    async (tk: string) => {
      const res = await fetch(`/api/status?token=${encodeURIComponent(tk)}&since=${sinceRef.current}`, {
        cache: 'no-store',
      });
      if (res.status === 404) {
        window.localStorage.removeItem(TOKEN_KEY);
        router.replace('/');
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
    },
    [router],
  );

  useEffect(() => {
    if (!token) return;
    let alive = true;
    const tick = () => {
      if (alive) pull(token).catch(() => {});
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
  }, [messages.length, status?.typing]);

  /** Tell the other side someone is typing. At most once a second, whatever the keys. */
  function noteTyping() {
    if (!token) return;
    const now = Date.now();
    if (now - typedAtRef.current < 1000) return;
    typedAtRef.current = now;
    fetch('/api/typing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
      keepalive: true,
    }).catch(() => {});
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

  async function copyContact(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  function startOver() {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(CODE_KEY);
    router.replace('/');
  }

  const others = status?.others ?? [];
  const twin = others[0];
  const nameFor = (personId: string) => others.find((o) => o.id === personId)?.name || 'your twin';
  const groups = group(messages, status?.you.id);

  return (
    <div className="shell room">
      <div className="room-head">
        <div className="twin">
          <p className="name">
            {twin ? (others.length > 1 ? `${twin.name || 'Your twin'} +${others.length - 1}` : twin.name || 'Your twin') : 'Your twin'}
            <span
              className={status?.present ? 'presence on' : 'presence'}
              aria-label={status?.present ? 'here now' : 'not here'}
            />
          </p>
          <div className="contact">
            {twin?.contact ? (
              <>
                <code>{twin.contact}</code>
                <button className="copy" type="button" onClick={() => copyContact(twin.contact)}>
                  {copied ? 'copied' : 'copy'}
                </button>
              </>
            ) : (
              <code>no contact left</code>
            )}
          </div>
        </div>
        <span className="code">{code || '\u2014'}</span>
      </div>

      <p className="divider">
        <span>matched</span>
        <button className="linkish" type="button" onClick={startOver}>
          start over
        </button>
      </p>

      <div className="log" ref={logRef}>
        {groups.length === 0 && !status?.typing && <p className="empty">Nothing here yet. Say hi.</p>}

        {groups.map((g) => (
          <div className={g.mine ? 'grp me' : 'grp them'} key={g.items[0].id}>
            {!g.mine && <p className="who">{nameFor(g.personId)}</p>}
            {g.items.map((m) => (
              <div className={g.mine ? 'msg mine' : 'msg'} key={m.id}>
                <p className="tx">{m.body}</p>
                <time>{clock(m.at)}</time>
              </div>
            ))}
          </div>
        ))}

        {status?.typing && (
          <div className="grp them">
            <div className="msg typing" aria-label="typing">
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
      </div>

      <form className="say" onSubmit={send}>
        <input
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (e.target.value) noteTyping();
          }}
          placeholder="Message"
          maxLength={500}
          autoComplete="off"
          aria-label="Message"
        />
        <button type="submit" disabled={!draft.trim()} aria-label="Send">
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
            <path d="M6.5 11V2M6.5 2 2.6 5.9M6.5 2l3.9 3.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>

      {error && <p className="error room-error">{error}</p>}
    </div>
  );
}
