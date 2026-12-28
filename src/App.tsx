/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { isFirebaseConfigured } from './firebase';
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import ErrorBoundary from './components/ErrorBoundary';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';

import LandingPage from './pages/LandingPage';
import RegisterPage from './pages/RegisterPage';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import TournamentDiscoveryPage from './pages/TournamentDiscoveryPage';
import TournamentDetailsPage from './pages/TournamentDetailsPage';
import CreateTournamentPage from './pages/CreateTournamentPage';
import MyTournamentsPage from './pages/MyTournamentsPage';
import MatchCentrePage from './pages/MatchCentrePage';
import MatchDetailsPage from './pages/MatchDetailsPage';
import SubmitResultPage from './pages/SubmitResultPage';
import LeaderboardPage from './pages/LeaderboardPage';
import ProfilePage from './pages/ProfilePage';
import NotificationsPage from './pages/NotificationsPage';
import SubscriptionPage from './pages/SubscriptionPage';
import AboutPage from './pages/AboutPage';
import AdminDashboardPage from './pages/AdminDashboardPage';
import OrganizerDashboardPage from './pages/OrganizerDashboardPage';
import AnnouncementsPage from './pages/AnnouncementsPage';
import VerificationCentrePage from './pages/VerificationCentrePage';

export default function App() {
  if (!isFirebaseConfigured) {
    return (
      <div className="min-h-screen bg-[#050814]/70 backdrop-blur-[15px] text-white flex items-center justify-center p-6">
        <div className="max-w-lg rounded-xl border border-amber-500/40 bg-white/[0.06] backdrop-blur-[15px] p-8 space-y-3">
          <h1 className="font-display text-3xl font-bold text-amber-300">
            Firebase Configuration Required
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Add your Firebase web credentials to your environment variables (
            <code className="text-[#22d3ee]">VITE_FIREBASE_*</code>) and restart the server.
          </p>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <ToastProvider>
          <AuthProvider>
            <Layout>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/tournaments" element={<TournamentDiscoveryPage />} />
                <Route path="/tournaments/:id" element={<TournamentDetailsPage />} />
                <Route path="/announcements" element={<AnnouncementsPage />} />

                <Route
                  path="/dashboard"
                  element={
                    <ProtectedRoute>
                      <DashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/create-tournament"
                  element={
                    <ProtectedRoute>
                      <CreateTournamentPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/my-tournaments"
                  element={
                    <ProtectedRoute>
                      <MyTournamentsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/matches"
                  element={
                    <ProtectedRoute>
                      <MatchCentrePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/matches/:id"
                  element={
                    <ProtectedRoute>
                      <MatchDetailsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/matches/:id/submit"
                  element={
                    <ProtectedRoute>
                      <SubmitResultPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/leaderboard"
                  element={
                    <ProtectedRoute>
                      <LeaderboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/profile"
                  element={
                    <ProtectedRoute>
                      <ProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/profile/:uid"
                  element={
                    <ProtectedRoute>
                      <ProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/notifications"
                  element={
                    <ProtectedRoute>
                      <NotificationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/subscription"
                  element={
                    <ProtectedRoute>
                      <SubscriptionPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/verification"
                  element={
                    <ProtectedRoute>
                      <VerificationCentrePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/organizer"
                  element={
                    <ProtectedRoute requireOrganizer>
                      <OrganizerDashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <ProtectedRoute requireSuperAdmin>
                      <AdminDashboardPage />
                    </ProtectedRoute>
                  }
                />

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Layout>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
