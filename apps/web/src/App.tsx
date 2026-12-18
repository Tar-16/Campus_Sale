import { Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { useAuth } from './lib/auth';
import { BrowsePage } from './pages/BrowsePage';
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

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50">
      <p className="text-sm text-slate-500" role="status">
        Loading…
      </p>
    </div>
  );
}

/** Gate for pages that need a session. Waits for the first refresh to settle. */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  if (status === 'loading') return <Splash />;
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function App() {
  const { status } = useAuth();
  return (
    <Routes>
      <Route
        path="/login"
        element={
          status === 'loading' ? (
            <Splash />
          ) : status === 'signedIn' ? (
            <Navigate to="/" replace />
          ) : (
            <LoginPage />
          )
        }
      />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<BrowsePage />} />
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
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
