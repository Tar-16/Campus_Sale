import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiClient, type PublicUser, api as defaultApi } from './api';

type Status = 'loading' | 'signedIn' | 'signedOut';

interface AuthValue {
  status: Status;
  user: PublicUser | null;
  api: ApiClient;
  /** Record the session returned by verify-otp. */
  signIn: (session: { accessToken: string; user: PublicUser }) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

/**
 * Holds the signed-in user for the app.
 *
 * On load there is no access token in memory (deliberately: nothing is persisted
 * where a script could read it), so the provider asks the API to refresh once.
 * If the httpOnly cookie is still good that silently restores the session across
 * a page reload; if not, the app starts signed out.
 */
export function AuthProvider({
  children,
  api = defaultApi,
}: {
  children: ReactNode;
  api?: ApiClient;
}) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<PublicUser | null>(null);

  useEffect(() => {
    const unsubscribe = api.subscribe({
      onSession: (u) => {
        setUser(u);
        setStatus('signedIn');
      },
      onSignedOut: () => {
        setUser(null);
        setStatus('signedOut');
      },
    });
    // The subscription settles the status either way.
    void api.refresh();
    return unsubscribe;
  }, [api]);

  const value = useMemo<AuthValue>(
    () => ({
      status,
      user,
      api,
      signIn: ({ accessToken, user: u }) => {
        api.setAccessToken(accessToken);
        setUser(u);
        setStatus('signedIn');
      },
      signOut: async () => {
        await api.logout();
        setUser(null);
        setStatus('signedOut');
      },
    }),
    [status, user, api],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
