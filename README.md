# twin

Newton School's year-end wrap handed every student a twin code, and two students hold the
same one. Finding your other half by hand across a batch of hundreds is the annoying part.

Paste your code here. When someone else pastes the same one, both of you get told, and a
small chat opens so you can say hi.

- One page. No accounts, no passwords.
- Codes are stored as salted hashes; nothing in the app can read a code back out.
- You only ever learn about the one code you entered yourself.
- Submissions are rate limited per connection so codes cannot be enumerated.
- Messages can be edited, deleted for you, or deleted for everyone. Nothing is ever removed
  from the database: an edit rewrites the body and stamps it, a delete for everyone marks the
  row and stops sending its text, and a delete for you is a row in `message_hides` that the
  poll skips for that one person.

Next.js + TypeScript, Postgres on Neon, deployed on Vercel.
