import { Card } from '../components/ui';
import { useAuth } from '../lib/auth';

/** Placeholder home for the shell; listings land here in the next phase. */
export function HomePage() {
  const { user } = useAuth();
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Welcome{user ? `, ${user.name.split(' ')[0]}` : ''}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          You are signed in as {user?.email} ({user?.role.toLowerCase()}).
        </p>
      </div>
      <Card>
        <h2 className="text-base font-semibold text-slate-900">Nothing here yet</h2>
        <p className="mt-1.5 text-sm text-slate-600">
          Listings and search arrive in the next phase. The shell, the session and the API client
          are in place, so pages can be added without touching auth again.
        </p>
      </Card>
    </div>
  );
}
