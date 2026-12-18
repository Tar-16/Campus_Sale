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

/** Shown for the moment it takes to find out whether there is a session. */
function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50" role="status">
      <span className="sr-only">Loading…</span>
      <div aria-hidden="true" className="animate-pulse">
        <Logo />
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
