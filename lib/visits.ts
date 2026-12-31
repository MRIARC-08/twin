/**
 * One page load. The server keeps one row per browser per day, so a refresh, a
 * second tab, or coming back after dinner is the same visit; only a new day adds a
 * row. The key is the browser id the app already keeps, and nothing else about the
 * load is sent.
 */
export function countVisit() {
  try {
    const fromCookie = document.cookie.split('; ').find((part) => part.startsWith('twin_id='));
    const id = fromCookie
      ? decodeURIComponent(fromCookie.slice('twin_id='.length))
      : window.localStorage.getItem('twin.browser') ?? '';
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return;
    void fetch('/api/visit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ browserId: id }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // A visit that is not counted is not worth an error on the page.
  }
}
