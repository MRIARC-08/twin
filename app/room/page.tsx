'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { initials } from '@/lib/names';
import { countVisit } from '@/lib/visits';

type Person = { id: string; name: string; contact: string; present: boolean; typing: boolean };
type Msg = {
  id: number;
  rev?: number;
  personId: string;
  body: string;
  at: string;
  edited?: boolean;
  deleted?: boolean;
};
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

type Part = { text: string; who?: string };

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A tag is just "@" and the name of someone in this room, written into the message
 * like any other words. Names are unique inside a match, so the name is the whole
 * address and nothing has to be stored beside the text. Longest first, so a name
 * that contains another one still matches whole.
 */
function splitTags(body: string, names: string[]): Part[] {
  const known = Array.from(new Set(names.filter((n) => n.trim().length > 0)));
  if (!known.length || !body.includes('@')) return [{ text: body }];
  const pattern = new RegExp(`@(${known.sort((a, b) => b.length - a.length).map(escapeRe).join('|')})`, 'gi');
  const parts: Part[] = [];
  let last = 0;
  for (const hit of body.matchAll(pattern)) {
    const at = hit.index ?? 0;
    if (at > last) parts.push({ text: body.slice(last, at) });
    parts.push({ who: hit[1], text: hit[0] });
    last = at + hit[0].length;
  }
  if (last < body.length) parts.push({ text: body.slice(last) });
  return parts;
}

function shorten(value: string, max: number): string {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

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
  // The message whose actions are open, and the message being edited. One at a time.
  const [menu, setMenu] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const sinceRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);
  const typedAtRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // The room opens on the session this browser already holds. No code, no name.
  useEffect(() => {
    countVisit();
    const saved = window.localStorage.getItem(TOKEN_KEY);
    if (!saved) {
      router.replace('/');
      return;
    }
    setCode(window.localStorage.getItem(CODE_KEY) ?? '');
    setToken(saved);
  }, [router]);

  // The tab strip says who this room is with, so a glance at it is enough.
  useEffect(() => {
    const names = (status?.others ?? []).map((o) => o.name).filter(Boolean);
    const next = names.length ? `${names.join(' + ')} \u00b7 twin` : 'twin';
    if (document.title !== next) document.title = next;
  }, [status]);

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
        // The cursor is a revision, not a position: an edited or deleted message
        // arrives here again and replaces the copy already on screen.
        sinceRef.current = data.messages.reduce((top, m) => Math.max(top, m.rev ?? m.id), sinceRef.current);
        setMessages((prev) => {
          const byId = new Map<number, Msg>();
          prev.forEach((m) => byId.set(m.id, m));
          data.messages.forEach((m) => byId.set(m.id, { ...(byId.get(m.id) ?? {}), ...m }));
          return Array.from(byId.values()).sort((a, b) => a.id - b.id);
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

  // Escape closes whatever is open, the way a sheet should.
  useEffect(() => {
    if (!open && !menu && !editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      setMenu(null);
      setEditing(null);
      setDraft('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, menu, editing]);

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

    if (editing) {
      if (body === editing.body) {
        cancelEdit();
        return;
      }
      const target = editing;
      setDraft('');
      try {
        const res = await fetch('/api/message', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token, id: target.id, body }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setError(data?.error ?? 'That edit did not save.');
          setDraft(body);
          return;
        }
        setEditing(null);
        await pull(token);
      } catch {
        setError('No connection. That edit did not save.');
        setDraft(body);
      }
      return;
    }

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

  function beginEdit(m: Msg) {
    setMenu(null);
    setError('');
    setEditing(m);
    setDraft(m.body);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  function cancelEdit() {
    setEditing(null);
    setDraft('');
  }

  async function remove(m: Msg, scope: 'me' | 'everyone') {
    setMenu(null);
    if (!token) return;
    setError('');
    try {
      const res = await fetch('/api/message', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, id: m.id, scope }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error ?? 'That message was not deleted.');
        return;
      }
      if (editing?.id === m.id) cancelEdit();
      if (scope === 'me') setMessages((prev) => prev.filter((x) => x.id !== m.id));
      else await pull(token);
    } catch {
      setError('No connection. Nothing was deleted.');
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

  /** Long press on a bubble, or a right click, opens its actions. */
  function press(m: Msg) {
    let timer: number | undefined;
    const clear = () => {
      if (timer) window.clearTimeout(timer);
      timer = undefined;
    };
    return {
      onPointerDown: () => {
        clear();
        timer = window.setTimeout(() => setMenu(m), 480);
      },
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        setMenu(m);
      },
    };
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
  const tagNames = [...names, you?.name ?? ''].filter(Boolean);
  const myName = (you?.name ?? '').toLowerCase();
  // A trailing "@" is someone starting to tag: offer the room, without a popup that
  // the two-second poll would keep redrawing.
  const tagging = /(^|\s)@$/.test(draft);
  const taggable = others.filter((o) => o.name);

  function insertTag(name: string) {
    setDraft((current) => `${current}${name} `);
    inputRef.current?.focus();
  }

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
            {g.items.map((m) => {
              const parts = m.deleted ? [] : splitTags(m.body, tagNames);
              const tagged = parts.some((p) => p.who && p.who.toLowerCase() === myName);
              return (
                <div
                  className={
                    m.deleted ? (g.mine ? 'msg mine gone' : 'msg gone') : g.mine ? 'msg mine' : 'msg'
                  }
                  key={m.id}
                  {...press(m)}
                >
                  {m.deleted ? (
                    <p className="tx gone">{g.mine ? 'you deleted this message' : 'this message was deleted'}</p>
                  ) : (
                    <p className="tx">
                      {parts.map((p, i) =>
                        p.who ? (
                          <mark className={p.who.toLowerCase() === myName ? 'mention mine' : 'mention'} key={i}>
                            {p.text}
                          </mark>
                        ) : (
                          <span key={i}>{p.text}</span>
                        ),
                      )}
                    </p>
                  )}
                  <span className="meta">
                    {tagged && <span className="for-you">for you</span>}
                    {m.edited && <span className="ed">edited</span>}
                    <time>{clock(m.at)}</time>
                  </span>
                  {!m.deleted && (
                    <button
                      className="more"
                      type="button"
                      aria-label="Message actions"
                      onClick={() => setMenu(m)}
                    >
                      ···
                    </button>
                  )}
                </div>
              );
            })}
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

      {editing && (
        <div className="editing">
          <span className="lbl">editing</span>
          <p className="txt">{shorten(editing.body, 70)}</p>
          <button className="linkish" type="button" onClick={cancelEdit}>
            cancel
          </button>
        </div>
      )}

      {tagging && taggable.length > 0 && !editing && (
        <div className="tagbar" aria-label="Tag someone">
          <span className="lbl">tag</span>
          {taggable.map((p) => (
            <button className="tagchip" type="button" key={p.id} onClick={() => insertTag(p.name)}>
              {p.name}
            </button>
          ))}
        </div>
      )}

      <form className="say" onSubmit={send}>
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (e.target.value) noteTyping();
          }}
          placeholder={editing ? 'Edit message' : 'Message'}
          maxLength={500}
          autoComplete="off"
          aria-label={editing ? 'Edit message' : 'Message'}
        />
        <button type="submit" disabled={!draft.trim()} aria-label={editing ? 'Save' : 'Send'}>
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
            <path d="M6.5 11V2M6.5 2 2.6 5.9M6.5 2l3.9 3.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>

      {error && <p className="error room-error">{error}</p>}

      {menu && (
        <div className="sheet-wrap">
          <button className="scrim" type="button" aria-label="Close" onClick={() => setMenu(null)} />
          <div className="sheet acts" role="dialog" aria-modal="true" aria-label="Message actions">
            <p className="sheet-head">
              <span>message</span>
              <button className="linkish" type="button" onClick={() => setMenu(null)}>
                close
              </button>
            </p>
            <p className="quote">{menu.deleted ? 'deleted message' : shorten(menu.body, 110)}</p>
            <ul className="options">
              {menu.personId === you?.id && (
                <li>
                  <button type="button" onClick={() => beginEdit(menu)}>
                    edit
                  </button>
                </li>
              )}
              <li>
                <button type="button" onClick={() => remove(menu, 'me')}>
                  delete for me
                </button>
              </li>
              {menu.personId === you?.id && (
                <li>
                  <button className="danger" type="button" onClick={() => remove(menu, 'everyone')}>
                    delete for everyone
                  </button>
                </li>
              )}
            </ul>
            <p className="fine">
              {menu.personId === you?.id
                ? 'delete for me hides it here; delete for everyone leaves a gap in the room for both of you.'
                : 'delete for me hides it on this screen. It stays for everyone else.'}
            </p>
          </div>
        </div>
      )}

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
