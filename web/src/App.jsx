import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/store.jsx';
import { Toasts, ConfirmHost, Spinner } from './components/ui.jsx';
import Landing from './pages/Landing.jsx';
import { Login, Register, ForgotPassword, ResetPassword, VerifyEmail } from './pages/Auth.jsx';
import InvitePage from './pages/Invite.jsx';
import AppShell from './pages/AppShell.jsx';
import Home from './pages/Home.jsx';
import DmView from './pages/DmView.jsx';
import CommunityView from './pages/CommunityView.jsx';
import Discover from './pages/Discover.jsx';
import Settings from './pages/Settings.jsx';
import Billing from './pages/Billing.jsx';
import CommunityAdmin from './pages/CommunityAdmin.jsx';
import PlatformAdmin from './pages/admin/PlatformAdmin.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import PricingPage from './pages/PricingPage.jsx';

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="center-fill" style={{ height: '100vh' }}><Spinner size={28} /></div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return children;
}

function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Navigate to="/app" replace />;
  return children;
}

export default function App() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
        <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/invite/:code" element={<InvitePage />} />
        <Route path="/app" element={<RequireAuth><AppShell /></RequireAuth>}>
          <Route index element={<Home />} />
          <Route path="dm/:id" element={<DmView />} />
          <Route path="discover" element={<Discover />} />
          <Route path="settings" element={<Settings />} />
          <Route path="billing" element={<Billing />} />
          <Route path="u/:username" element={<ProfilePage />} />
          <Route path="admin" element={<PlatformAdmin />} />
          <Route path="c/:cid/admin" element={<CommunityAdmin />} />
          <Route path="c/:cid" element={<CommunityView />} />
          <Route path="c/:cid/:chid" element={<CommunityView />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toasts />
      <ConfirmHost />
    </>
  );
}
