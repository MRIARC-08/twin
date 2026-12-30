import { neon } from '@neondatabase/serverless';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const sql = neon(url);

const statements = [
  `create table if not exists matches (
     id uuid primary key default gen_random_uuid(),
     code_hash text not null unique,
     created_at timestamptz not null default now()
   )`,
  `create table if not exists people (
     id uuid primary key default gen_random_uuid(),
     match_id uuid not null references matches(id) on delete cascade,
     name text not null default '',
     contact text not null default '',
     token_hash text not null unique,
     browser_id text,
     created_at timestamptz not null default now()
   )`,
  `alter table people add column if not exists browser_id text`,
  `alter table people add column if not exists typing_at timestamptz`,
  `alter table people add column if not exists last_seen timestamptz`,
  `create index if not exists people_match_idx on people (match_id)`,
  `create index if not exists people_browser_idx on people (match_id, browser_id)`,
  `create table if not exists messages (
     id bigserial primary key,
     match_id uuid not null references matches(id) on delete cascade,
     person_id uuid not null references people(id) on delete cascade,
     body text not null,
     created_at timestamptz not null default now()
   )`,
  `create index if not exists messages_match_idx on messages (match_id, id)`,
  // Editing and deleting happen on a message that already exists, so the poll needs a
  // cursor that moves when a row changes rather than one that only counts new rows.
  // rev starts life equal to the message id, which is what a browser that has been
  // away since before this column existed will send back as its cursor.
  `alter table messages add column if not exists edited_at timestamptz`,
  `alter table messages add column if not exists deleted_at timestamptz`,
  `alter table messages add column if not exists rev bigint`,
  `update messages set rev = id where rev is null`,
  `create sequence if not exists messages_rev_seq`,
  `select setval('messages_rev_seq', (select coalesce(max(rev), 1) from messages))`,
  `alter table messages alter column rev set default nextval('messages_rev_seq')`,
  `alter table messages alter column rev set not null`,
  `create index if not exists messages_match_rev_idx on messages (match_id, rev)`,
  // Delete for me: one row per person who hid a message. The message itself is not
  // touched, so everybody else's view of it is unchanged.
  `create table if not exists message_hides (
     message_id bigint not null references messages(id) on delete cascade,
     person_id uuid not null references people(id) on delete cascade,
     created_at timestamptz not null default now(),
     primary key (message_id, person_id)
   )`,
  `create index if not exists message_hides_person_idx on message_hides (person_id, message_id)`,
  `create table if not exists throttle (
     id bigserial primary key,
     kind text not null,
     key text not null,
     ts timestamptz not null default now()
   )`,
  `create index if not exists throttle_idx on throttle (kind, key, ts)`,
];

for (const statement of statements) {
  await sql.query(statement);
  console.log('ok:', statement.split('\n')[0].slice(0, 60));
}

const tables = await sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`;
console.log('tables:', tables.map((t) => t.table_name).join(', '));
