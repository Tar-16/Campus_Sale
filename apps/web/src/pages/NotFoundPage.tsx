import { ButtonLink, pageTitleClass, useDocumentTitle } from '../components/ui';
import { useAuth } from '../lib/auth';

export function NotFoundPage() {
  const { status } = useAuth();
  useDocumentTitle('Page not found');
  return (
    <div className="mx-auto max-w-md py-12 text-center sm:py-20">
      <p className="condensed text-[120px] leading-none font-extrabold text-red" aria-hidden="true">
        404
      </p>
      <h1 className={`mt-2 ${pageTitleClass}`}>Page not found</h1>
      <p className="mt-3 text-muted">The address may be mistyped, or the page has moved.</p>
      <div className="mt-6 flex justify-center">
        <ButtonLink to="/">
          {status === 'signedIn' ? 'Browse listings' : 'Go to the home page'}
        </ButtonLink>
      </div>
    </div>
  );
}
