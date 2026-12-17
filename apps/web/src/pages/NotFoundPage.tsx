import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="py-12 text-center">
      <p className="text-sm font-semibold text-brand-600">404</p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">Page not found</h1>
      <Link to="/" className="mt-4 inline-block text-sm font-semibold text-brand-700 underline">
        Back home
      </Link>
    </div>
  );
}
