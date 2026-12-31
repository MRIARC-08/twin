# twin

Newton School's year-end wrap handed every student a twin code, and two students hold the
same one. Finding your other half by hand across a batch of hundreds is the annoying part.

Paste your code here. When someone else pastes the same one, both of you get told, and a
small chat opens so you can say hi.

- One page. No accounts, no passwords.
- Codes are stored as salted hashes; nothing in the app can read a code back out.
- You only ever learn about the one code you entered yourself.
- Submissions are rate limited per connection so codes cannot be enumerated.
- A match says so even if you have walked away: the tab changes and chimes, and if
  you allow it when you join, a notification arrives with the page closed. The push
  it rides on carries no payload, so nothing about anyone goes through a push
  service. On an iPhone that only works once the site is added to the home screen.
- Page loads are counted once per browser per day, keyed on the browser id that was
  already there, so a refresh is not a second visit.

The push keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`) live in the Vercel project's
environment, never in this repository.
- Messages can be edited, deleted for you, or deleted for everyone. Nothing is ever removed
  from the database: an edit rewrites the body and stamps it, a delete for everyone marks the
  row and stops sending its text, and a delete for you is a row in `message_hides` that the
  poll skips for that one person.

Next.js + TypeScript, Postgres on Neon, deployed on Vercel.
