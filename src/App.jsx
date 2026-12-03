import React from 'react';
import { BrowserRouter, Routes, Route, useParams, Navigate } from 'react-router-dom';
import LandingPage from './components/LandingPage.jsx';
import HostDashboard from './components/HostDashboard.jsx';
import SuperAdminConsole from './components/SuperAdminConsole.jsx';
import Arena from './components/Arena.jsx';
import ReportsPage from './components/reports/ReportsPage.jsx';
import ResetPasswordPage from './components/ResetPasswordPage.jsx';
import AppShell from './components/common/AppShell.jsx';
import ProgressPage from './components/progress/ProgressPage.jsx';
import CourseLeaderboard from './components/progress/CourseLeaderboard.jsx';
import JoinByLink from './components/arena/JoinByLink.jsx';
import HomeworkPlayer from './components/homework/HomeworkPlayer.jsx';
import HomeworkPage from './components/homework/HomeworkPage.jsx';
import authService from './services/authService.js';
import './styles/globals.css';

/**
 * RequireAuth Wrapper Component
 * Requires authenticated user, otherwise redirects to / (Landing Page with Auth Drawer).
 */
function RequireAuth({ children }) {
  const currentUser = authService.getCurrentUser();
  if (!currentUser) {
    return <Navigate to="/" replace />;
  }
  return children;
}

/**
 * RequireAdmin Wrapper Component
 * Requires super_admin role or quizsrm@gmail.com, otherwise redirects to /dashboard.
 */
function RequireAdmin({ children }) {
  const currentUser = authService.getCurrentUser();

  if (!currentUser) {
    return <Navigate to="/" replace />;
  }

  const isSuperAdmin =
    currentUser?.email === 'quizsrm@gmail.com' ||
    currentUser?.role === 'super_admin';

  if (!isSuperAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}

/**
 * ArenaWrapper Component for /arena/:roomPin
 */
function ArenaWrapper() {
  const { roomPin } = useParams();
  const [status, setStatus] = React.useState('CONNECTING');

  return (
    <AppShell connectionStatus={status}>
      <Arena roomPin={roomPin} onStatusChange={setStatus} />
    </AppShell>
  );
}

/**
 * Main Application Router Component
 */
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Unrestricted Landing Page Route with Slide-Out Auth Drawer */}
        <Route path="/" element={<LandingPage />} />

        {/* Unrestricted Password Reset Route */}
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        {/* Protected Dashboard Route */}
        <Route
          path="/dashboard"
          element={
            <RequireAuth>
              <HostDashboard />
            </RequireAuth>
          }
        />

        {/* Host session reports */}
        <Route path="/reports" element={<RequireAuth><ReportsPage /></RequireAuth>} />
        <Route path="/reports/:sessionId" element={<RequireAuth><ReportsPage /></RequireAuth>} />
        {/* Student progress: XP, streaks, badges, course leaderboard */}
        <Route path="/progress" element={<RequireAuth><ProgressPage /></RequireAuth>} />
        <Route path="/progress/course" element={<RequireAuth><CourseLeaderboard /></RequireAuth>} />
        <Route path="/progress/course/:course" element={<RequireAuth><CourseLeaderboard /></RequireAuth>} />
        {/* QR / share link: /join/:pin -> sign in if needed, then the arena */}
        <Route path="/join/:pin" element={<JoinByLink />} />

        {/* Protected Arena Route */}
        <Route
          path="/arena/:roomPin"
          element={
            <RequireAuth>
              <ArenaWrapper />
            </RequireAuth>
          }
        />

        {/* Self-paced homework: player (sign-in handled inside) and host list */}
        <Route path="/hw/:code" element={<HomeworkPlayer />} />
        <Route path="/homework" element={<RequireAuth><HomeworkPage /></RequireAuth>} />

        {/* Restricted Super Admin Console Route */}
        <Route
          path="/admin-console"
          element={
            <RequireAdmin>
              <SuperAdminConsole />
            </RequireAdmin>
          }
        />

        {/* Fallback Catch-all Route */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
