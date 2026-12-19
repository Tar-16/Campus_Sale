// The web app on Vercel. This is vercel.json as code, so that API_ORIGIN can
// point a deployment at another API. Step by step: docs/DEPLOY.md

// Complete as written, with plain strings only. Vercel's import screen reads this
// before the project has env vars, and dropped a destination that was built from
// one ("rewrites[0] missing required property destination").
export const config = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: 'vite',
  // Requests go through /api below, so the refresh cookie is same-site. The chat
  // socket needs no cookie and connects straight to the API.
  buildCommand:
    'VITE_API_URL=/api VITE_SOCKET_URL=https://campus-sale-api.onrender.com npm run build',
  rewrites: [
    { source: '/api/:path*', destination: 'https://campus-sale-api.onrender.com/:path*' },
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

// Optional: another API than the one above. Empty counts as not set. A wrong one
// fails the build, not the sign-in.
const override = process.env['API_ORIGIN'];
if (override) {
  const url = URL.parse(override);
  if (url?.protocol !== 'https:') {
    throw new Error(
      `API_ORIGIN must be an https:// URL, like https://campus-sale-api.onrender.com (it is "${override}")`,
    );
  }
  config.buildCommand = `VITE_API_URL=/api VITE_SOCKET_URL=${url.origin} npm run build`;
  config.rewrites[0]!.destination = `${url.origin}/:path*`;
}
