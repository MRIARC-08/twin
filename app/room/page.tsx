'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { initials } from '@/lib/names';

type Person = { id: string; name: string; contact: string; present: boolean; typing: boolean };
type Msg = { id: number; personId: string; body: string; at: string };
type Status = {
  you: { id: string; name: string; contact: string };
  matched: boolean;
  others: Person[];
  messages: Msg[];
  typing: boolean;
  typingNames: string[];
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

/** How many circles sit in the header before the count takes over. */
const STACK = 3;

export default function Room() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState('');
  const [open, setOpen] = useState(false);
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

  // Escape closes the list, the way a sheet should.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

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

  async function copyContact(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(id);
      window.setTimeout(() => setCopied((current) => (current === id ? '' : current)), 1600);
    } catch {
      setCopied('');
    }
  }

  function startOver() {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(CODE_KEY);
    router.replace('/');
  }

  const others = status?.others ?? [];
  const you = status?.you;
  const names = others.map((o) => o.name || 'someone');
  // One other person: the header says who. More than one: it says who is first and
  // how many more there are, because two generated names do not fit on one line. The
  // faces carry the rest, and the line under the name opens the whole list.
  const title = names.length === 0 ? 'your room' : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
  const stack = others.slice(0, STACK);
  const more = others.length - stack.length;
  const nameFor = (personId: string) => others.find((o) => o.id === personId)?.name || 'someone';
  const groups = group(messages, status?.you.id);
  const inRoom = 1 + others.length;

  return (
    <div className="shell room">
      <div className="room-head">
        <div className="twin">
          {stack.length > 0 && (
            <button
              className="stack"
              type="button"
              onClick={() => setOpen(true)}
              aria-label={`${inRoom} in this room`}
              aria-expanded={open}
              aria-haspopup="dialog"
            >
              {stack.map((p) => (
                <span className="av" key={p.id} aria-hidden="true">
                  {initials(p.name)}
                </span>
              ))}
              {more > 0 && (
                <span className="av more" aria-hidden="true">
                  +{more}
                </span>
              )}
            </button>
          )}

          <div className="ident">
            <p className="name">
              <span className="txt">{title}</span>
              <span
                className={status?.present ? 'presence on' : 'presence'}
                aria-label={status?.present ? 'here now' : 'not here'}
              />
            </p>
            {others.length === 1 ? (
              <div className="contact">
                {others[0].contact ? (
                  <>
                    <code>{others[0].contact}</code>
                    <button
                      className="copy"
                      type="button"
                      onClick={() => copyContact(others[0].id, others[0].contact)}
                    >
                      {copied === others[0].id ? 'copied' : 'copy'}
                    </button>
                  </>
                ) : (
                  <code>no contact given</code>
                )}
              </div>
            ) : (
              <button className="members-link" type="button" onClick={() => setOpen(true)}>
                {inRoom} in this room
              </button>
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
            {!g.mine && others.length > 1 && <p className="who">{nameFor(g.personId)}</p>}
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
            {others.length > 1 && status.typingNames.length > 0 && (
              <p className="who">{status.typingNames.join(', ')}</p>
            )}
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

      {open && (
        <div className="sheet-wrap">
          <button className="scrim" type="button" aria-label="Close" onClick={() => setOpen(false)} />
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Everyone in this room">
            <p className="sheet-head">
              <span>in this room</span>
              <button className="linkish" type="button" onClick={() => setOpen(false)}>
                close
              </button>
            </p>
            <ul className="members">
              {you && (
                <li key={you.id}>
                  <span className="av" aria-hidden="true">
                    {initials(you.name)}
                  </span>
                  <div className="body">
                    <p className="nm">
                      <span className="txt">{you.name || 'someone'}</span>
                      <span className="tag">you</span>
                      <span className="presence on" aria-label="here now" />
                    </p>
                    <div className="ct">
                      {you.contact ? (
                        <>
                          <code>{you.contact}</code>
                          <button className="copy" type="button" onClick={() => copyContact(you.id, you.contact)}>
                            {copied === you.id ? 'copied' : 'copy'}
                          </button>
                        </>
                      ) : (
                        <code>no contact given</code>
                      )}
                    </div>
                  </div>
                </li>
              )}
              {others.map((p) => (
                <li key={p.id}>
                  <span className="av" aria-hidden="true">
                    {initials(p.name)}
                  </span>
                  <div className="body">
                    <p className="nm">
                      <span className="txt">{p.name || 'someone'}</span>
                      <span
                        className={p.present ? 'presence on' : 'presence'}
                        aria-label={p.present ? 'here now' : 'not here'}
                      />
                    </p>
                    <div className="ct">
                      {p.contact ? (
                        <>
                          <code>{p.contact}</code>
                          <button className="copy" type="button" onClick={() => copyContact(p.id, p.contact)}>
                            {copied === p.id ? 'copied' : 'copy'}
                          </button>
                        </>
                      ) : (
                        <code>no contact given</code>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
