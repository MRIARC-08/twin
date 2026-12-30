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
