import { useEffect, useState } from 'react';
import { Navigate, Outlet, Route, Routes } from 'react-router';
import { Layout, Logo } from './components/Layout';
import { PublicLayout } from './components/PublicLayout';
import { useAuth } from './lib/auth';
import { BrowsePage } from './pages/BrowsePage';
import { LandingPage } from './pages/LandingPage';
import { ListingDetailPage } from './pages/ListingDetailPage';
import { ListingFormPage } from './pages/ListingFormPage';
import { LoginPage } from './pages/LoginPage';
import { MyListingsPage } from './pages/MyListingsPage';
import { AdminDisputesPage } from './pages/AdminDisputesPage';
import { AdminModerationPage } from './pages/AdminModerationPage';
import { ConversationPage, MessagesPage } from './pages/MessagesPage';
import { ProfilePage } from './pages/ProfilePage';
import { EarningsPage } from './pages/EarningsPage';
import { MockCheckoutPage } from './pages/MockCheckoutPage';
import { MyOrdersPage } from './pages/MyOrdersPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OrderPage } from './pages/OrderPage';
import { WishlistPage } from './pages/WishlistPage';

const SLOW_START_MS = 4_000;

/**
 * Shown while finding out whether there is a session: a moment, or about a
 * minute when the API's free host has put it to sleep.
 */
function Splash() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_START_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="grid min-h-dvh place-items-center bg-ink" role="status">
      <span className="sr-only">Loading…</span>
      <div className="px-4 text-center text-paper">
        <div aria-hidden="true" className="animate-pulse">
          <Logo />
        </div>
        {slow ? (
          <p className="mt-4 text-[15px]">
            Waking up the server. The first visit can take about a minute.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The right chrome for the visitor, once the first refresh has settled. */
function Shell() {
  const { status } = useAuth();
  if (status === 'loading') return <Splash />;
  return status === 'signedIn' ? <Layout /> : <PublicLayout />;
}

/** Gate for pages that need a session. */
function RequireAuth() {
  const { status } = useAuth();
  return status === 'signedIn' ? <Outlet /> : <Navigate to="/login" replace />;
}

export function App() {
  const signedIn = useAuth().status === 'signedIn';
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={signedIn ? <BrowsePage /> : <LandingPage />} />
        <Route path="login" element={signedIn ? <Navigate to="/" replace /> : <LoginPage />} />
        <Route element={<RequireAuth />}>
          {/* "new" before ":id", or it would be read as a listing id. */}
          <Route path="listings/new" element={<ListingFormPage mode="create" />} />
          <Route path="listings/:id" element={<ListingDetailPage />} />
          <Route path="listings/:id/edit" element={<ListingFormPage mode="edit" />} />
          <Route path="my-listings" element={<MyListingsPage />} />
          <Route path="orders" element={<MyOrdersPage />} />
          <Route path="orders/:id" element={<OrderPage />} />
          <Route path="checkout/mock/:providerPaymentId" element={<MockCheckoutPage />} />
          <Route path="earnings" element={<EarningsPage />} />
          <Route path="admin/disputes" element={<AdminDisputesPage />} />
          <Route path="admin/moderation" element={<AdminModerationPage />} />
          <Route path="messages" element={<MessagesPage />} />
          <Route path="messages/:id" element={<ConversationPage />} />
          <Route path="users/:id" element={<ProfilePage />} />
          <Route path="wishlist" element={<WishlistPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
