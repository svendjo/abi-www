// Where the member is on the page, kept in the address bar's query so that a refresh
// keeps it (since 2026-12-07). Practice: ?tab=practice&variant=single|double.
// Tournament: ?tab=tournament&id=<tournament id>&page=upload|review|standings|config,
// plus game=<n> (Upload) and day=<n> (Standings). Query parameters rather than paths:
// the site is static files on S3 + CloudFront, which serve only the files that exist.
// replaceState, not pushState: the back button leaves the site, as it always did.

export function readParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

// A positive whole number from the URL, or null.
export function readNumber(name) {
  const n = Number(readParam(name));
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Set the given parameters; null, undefined or '' removes one. Others are kept.
export function writeParams(changes) {
  const params = new URLSearchParams(window.location.search);
  Object.entries(changes).forEach(([k, v]) => {
    if (v === null || v === undefined || v === '') params.delete(k);
    else params.set(k, String(v));
  });
  const query = params.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, '', url);
  }
}

// True when this page load is the browser's reload, not a link, bookmark or typed URL.
export function isReload() {
  try {
    const [nav] = performance.getEntriesByType('navigation');
    return nav ? nav.type === 'reload' : false;
  } catch (e) {
    return false;
  }
}
