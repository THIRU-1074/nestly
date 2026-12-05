import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import type { Role } from './api/types';
import { useAuth } from './auth/AuthContext';
import { RequireAuth, RequireRole } from './auth/Guards';
import { Layout } from './components/Layout';
import { Spinner } from './components/States';
import { BadgeProvider } from './hooks/useBadges';
import { useRouteTransition } from './hooks/useRouteTransition';
import { homeFor } from './nav';
import LoginPage from './pages/public/LoginPage';

const JoinPage = lazy(() => import('./pages/public/JoinPage'));
const SignupPage = lazy(() => import('./pages/public/SignupPage'));
const MorePage = lazy(() => import('./pages/MorePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

// Resident
const HomePage = lazy(() => import('./pages/home/HomePage'));
const MealsPage = lazy(() => import('./pages/meals/MealsPage'));
const RentPage = lazy(() => import('./pages/rent/RentPage'));
const ComplaintsPage = lazy(() => import('./pages/complaints/ComplaintsPage'));
const NewComplaintPage = lazy(() => import('./pages/complaints/NewComplaintPage'));
const ComplaintDetailPage = lazy(() => import('./pages/complaints/ComplaintDetailPage'));
const MenuPage = lazy(() => import('./pages/menu/MenuPage'));
const ProfilePage = lazy(() => import('./pages/profile/ProfilePage'));

// Community
const WorkspacePage = lazy(() => import('./pages/hubs/WorkspacePage'));
const PlayPage = lazy(() => import('./pages/hubs/PlayPage'));
const TournamentPage = lazy(() => import('./pages/hubs/TournamentPage'));
const ChatPage = lazy(() => import('./pages/chat/ChatPage'));

// Manage
const MembersPage = lazy(() => import('./pages/manage/MembersPage'));
const DevicesPage = lazy(() => import('./pages/manage/DevicesPage'));
const RoomsPage = lazy(() => import('./pages/manage/RoomsPage'));
const RentDeskPage = lazy(() => import('./pages/manage/RentDeskPage'));
const ComplaintsBoardPage = lazy(() => import('./pages/manage/ComplaintsBoardPage'));
const KitchenPage = lazy(() => import('./pages/manage/KitchenPage'));
const HubsAdminPage = lazy(() => import('./pages/manage/HubsAdminPage'));
const SettingsPage = lazy(() => import('./pages/manage/SettingsPage'));
const SecurityPage = lazy(() => import('./pages/manage/SecurityPage'));
const AuditPage = lazy(() => import('./pages/manage/AuditPage'));
const UtilitiesPage = lazy(() => import('./pages/manage/UtilitiesPage'));
const ExpensesPage = lazy(() => import('./pages/manage/ExpensesPage'));
const InventoryPage = lazy(() => import('./pages/inventory/InventoryPage'));

// Platform
const PlatformPgsPage = lazy(() => import('./pages/platform/PlatformPgsPage'));
const PlatformDevicesPage = lazy(() => import('./pages/platform/PlatformDevicesPage'));

/** Meal opt-in/out (pattern, overrides, leaves) is resident-only on the server. */
const RESIDENTS: Role[] = ['RESIDENT'];
const MEMBERS: Role[] = ['RESIDENT', 'PG_OWNER', 'PG_MANAGER'];
const ALL_PG: Role[] = ['RESIDENT', 'PG_OWNER', 'PG_MANAGER', 'KITCHEN_STAFF'];
const ADMINS: Role[] = ['PG_OWNER', 'PG_MANAGER'];
const KITCHEN: Role[] = ['PG_OWNER', 'PG_MANAGER', 'KITCHEN_STAFF'];
const PLATFORM: Role[] = ['PLATFORM_ADMIN'];

function only(roles: Role[], page: ReactNode) {
  return <RequireRole roles={roles}>{page}</RequireRole>;
}

function Boot() {
  return (
    <div className="boot">
      <Spinner label="Opening Nestly" />
    </div>
  );
}

/** "/" shows the dashboard for members; kitchen staff and the platform admin have their own home. */
function Home() {
  const { me } = useAuth();
  if (!me) return null;
  if (me.role === 'KITCHEN_STAFF' || me.role === 'PLATFORM_ADMIN') return <Navigate to={homeFor(me.role)} replace />;
  return <HomePage />;
}

function SignedInApp() {
  const { me } = useAuth();
  if (!me) return null;
  return (
    <BadgeProvider role={me.role}>
      <Layout />
    </BadgeProvider>
  );
}

export function App() {
  const { status } = useAuth();
  const location = useRouteTransition();
  if (status === 'booting') return <Boot />;

  return (
    <Suspense fallback={<Boot />}>
      <Routes location={location}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route path="/signup" element={<SignupPage />} />

        <Route
          element={
            <RequireAuth>
              <SignedInApp />
            </RequireAuth>
          }
        >
          <Route index element={<Home />} />
          <Route path="more" element={<MorePage />} />

          <Route path="meals" element={only(RESIDENTS, <MealsPage />)} />
          <Route path="rent" element={only(MEMBERS, <RentPage />)} />
          <Route path="complaints" element={only(MEMBERS, <ComplaintsPage />)} />
          <Route path="complaints/new" element={only(MEMBERS, <NewComplaintPage />)} />
          <Route path="complaints/:id" element={only(MEMBERS, <ComplaintDetailPage />)} />
          <Route path="menu" element={only(ALL_PG, <MenuPage />)} />
          <Route path="profile" element={only(ALL_PG, <ProfilePage />)} />

          <Route path="workspace" element={only(MEMBERS, <WorkspacePage />)} />
          <Route path="play" element={only(MEMBERS, <PlayPage />)} />
          <Route path="play/tournaments/:id" element={only(MEMBERS, <TournamentPage />)} />
          <Route path="chat" element={only(ALL_PG, <ChatPage />)} />
          <Route path="chat/:channelId" element={only(ALL_PG, <ChatPage />)} />

          <Route path="manage/members" element={only(ADMINS, <MembersPage />)} />
          <Route path="manage/devices" element={only(ADMINS, <DevicesPage />)} />
          <Route path="manage/rooms" element={only(ADMINS, <RoomsPage />)} />
          <Route path="manage/rent" element={only(ADMINS, <RentDeskPage />)} />
          <Route path="manage/complaints" element={only(ADMINS, <ComplaintsBoardPage />)} />
          <Route path="manage/hubs" element={only(ADMINS, <HubsAdminPage />)} />
          <Route path="manage/settings" element={only(ADMINS, <SettingsPage />)} />
          <Route path="manage/security" element={only(ADMINS, <SecurityPage />)} />
          <Route path="manage/audit" element={only(ADMINS, <AuditPage />)} />
          <Route path="manage/utilities" element={only(ADMINS, <UtilitiesPage />)} />
          <Route path="manage/expenses" element={only(ADMINS, <ExpensesPage />)} />
          <Route path="kitchen" element={only(KITCHEN, <KitchenPage />)} />
          <Route path="inventory" element={only(KITCHEN, <InventoryPage />)} />

          <Route path="platform" element={only(PLATFORM, <PlatformPgsPage />)} />
          <Route path="platform/devices" element={only(PLATFORM, <PlatformDevicesPage />)} />

          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
