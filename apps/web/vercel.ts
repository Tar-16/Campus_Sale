// The web app on Vercel. This is vercel.json as code: a vercel.json cannot put
// an environment variable in a rewrite, and the API's address is one.
// Step by step: docs/DEPLOY.md

/** API_ORIGIN, checked. A missing or wrong one fails the build, not the sign-in. */
function apiOrigin(): string {
  const raw = process.env['API_ORIGIN'] ?? '';
  const url = URL.parse(raw);
  if (!url || url.protocol !== 'https:') {
    throw new Error(
      `API_ORIGIN must be the API's https:// URL, like https://campus-sale-api.onrender.com (it is "${raw}")`,
    );
  }
  return url.origin;
}

const api = apiOrigin();

export const config = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: 'vite',
  // Requests go through /api below, so the refresh cookie is same-site. The chat
  // socket needs no cookie and connects straight to the API.
  buildCommand: `VITE_API_URL=/api VITE_SOCKET_URL=${api} npm run build`,
  rewrites: [
    { source: '/api/:path*', destination: `${api}/:path*` },
    // Every page is index.html; React Router does the rest. Files that exist are
    // served before this is looked at. A missing one in these folders stays a 404
    // instead of becoming a page of HTML.
    { source: '/((?!assets/|demo/).*)', destination: '/index.html' },
  ],
  // Answers depend on who is asking: never keep one at the edge.
  headers: [
    { source: '/api/:path*', headers: [{ key: 'x-vercel-enable-rewrite-caching', value: '0' }] },
  ],
};
