import { ButtonLink, useDocumentTitle } from '../components/ui';
import { useAuth } from '../lib/auth';

export function NotFoundPage() {
  const { status } = useAuth();
  useDocumentTitle('Page not found');
  return (
    <div className="mx-auto max-w-md py-12 text-center sm:py-20">
      <p
        className="font-mono text-5xl font-bold tracking-[0.2em] text-brand-600"
        aria-hidden="true"
      >
        404
      </p>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">Page not found</h1>
      <p className="mt-2 text-sm text-slate-600">
        The address may be mistyped, or the page has moved.
      </p>
      <div className="mt-6 flex justify-center">
        <ButtonLink to="/">
          {status === 'signedIn' ? 'Browse listings' : 'Go to the home page'}
        </ButtonLink>
      </div>
    </div>
  );
}
