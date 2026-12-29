import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Award,
  Bell,
  ChevronDown,
  ClipboardCheck,
  CreditCard,
  FolderKanban,
  Home,
  Info,
  LogOut,
  Megaphone,
  Menu,
  PlusCircle,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { Avatar } from './UI';
import { OfflineIndicator } from './OfflineIndicator';
import { PWAInstallButton } from './PWAInstallButton';

export default function Layout({ children }: { children: React.ReactNode }) {
  const {
    currentUser,
    userProfile,
    isSuperAdmin,
    isOrganizer,
    unreadCount,
    latestNotificationAlert,
    dismissNotificationAlert,
    logout,
  } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!latestNotificationAlert) return;
    const t = window.setTimeout(() => {
      dismissNotificationAlert();
    }, 8000);
    return () => window.clearTimeout(t);
  }, [latestNotificationAlert, dismissNotificationAlert]);

  const navItems = [
    { to: '/dashboard', label: 'Club Hub', icon: Home },
    { to: '/tournaments', label: 'Cups', icon: Trophy },
    { to: '/announcements', label: 'News', icon: Megaphone },
    { to: '/create-tournament', label: 'Host', icon: PlusCircle },
    { to: '/matches', label: 'Matches', icon: Swords },
    { to: '/leaderboard', label: 'Rankings', icon: Award },
  ];

  const bottomTabs = [
    { to: '/dashboard', label: 'Hub', icon: Home },
    { to: '/tournaments', label: 'Cups', icon: Trophy },
    { to: '/matches', label: 'Matches', icon: Swords },
    { to: '/leaderboard', label: 'Table', icon: Award },
    { to: '/profile', label: 'Club', icon: User },
  ];

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  async function handleLogout() {
    setAccountMenuOpen(false);
    setMobileOpen(false);
    await logout();
    navigate('/');
  }

  return (
    <div className="relative min-h-screen bg-transparent text-slate-100 flex flex-col">
      {/* Fixed full-screen DLS 27 background artwork preserved behind the glass UI */}
      <div aria-hidden="true" className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#0c0e1f]">
        <img
          src={`${import.meta.env.BASE_URL}assets/dls27_bg.jpg`}
          alt=""
          className="w-full h-full object-cover object-center opacity-85"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#0b0d1f]/55 via-[#0b0d1f]/42 to-[#0b0d1f]/78" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_75%_55%_at_50%_40%,transparent_20%,rgba(9,11,26,0.55)_100%)]" />
      </div>

      {/* Floating Glass Navigation Bar */}
      <div className="sticky top-3 z-40 px-3 sm:px-6 w-full max-w-7xl mx-auto">
        <header className="glass-nav rounded-2xl h-16 px-4 sm:px-5 flex items-center justify-between gap-4">
          {/* Zone 1: Brand wordmark */}
          <Link
            to={currentUser ? '/dashboard' : '/'}
            className="font-display italic text-2xl font-extrabold tracking-wider text-white whitespace-nowrap shrink-0 flex items-center gap-1.5 group"
          >
            <span>DLS</span>
            <span className="bg-gradient-to-r from-[#22d3ee] via-[#60a5fa] to-[#a78bfa] bg-clip-text text-transparent">
              ARENA
            </span>
          </Link>

          {/* Zone 2: Single-line Glass Nav Links with modern icons */}
          {currentUser ? (
            <nav className="hidden md:flex items-center gap-1.5" aria-label="Primary navigation">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 transition-all duration-200 ${
                        isActive
                          ? 'bg-white/[0.12] text-white border border-[#22d3ee]/45 shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                          : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.08]'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 opacity-90" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          ) : (
            <nav className="hidden md:flex items-center gap-1.5" aria-label="Public navigation">
              <Link
                to="/tournaments"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all whitespace-nowrap shrink-0"
              >
                <Trophy className="w-4 h-4 text-[#22d3ee]" />
                <span>Tournaments</span>
              </Link>
              <Link
                to="/announcements"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all whitespace-nowrap shrink-0"
              >
                <Megaphone className="w-4 h-4 text-[#a78bfa]" />
                <span>Announcements</span>
              </Link>
              <Link
                to="/#formats"
                className="px-3.5 py-2 rounded-xl text-sm font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-all whitespace-nowrap shrink-0"
              >
                Formats
              </Link>
              <Link
                to="/#verification"
                className="px-3.5 py-2 rounded-xl text-sm font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-all whitespace-nowrap shrink-0"
              >
                Fair Play
              </Link>
              <Link
                to="/#plans"
                className="px-3.5 py-2 rounded-xl text-sm font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-all whitespace-nowrap shrink-0"
              >
                Plans
              </Link>
              <Link
                to="/about"
                className="px-3.5 py-2 rounded-xl text-sm font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-all whitespace-nowrap shrink-0"
              >
                About
              </Link>
            </nav>
          )}

          {/* Zone 3: Account Controls / Guest Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            {currentUser ? (
              <>
                <Link
                  to="/notifications"
                  aria-label="Notifications"
                  className="relative p-2.5 rounded-xl text-slate-200 hover:text-white hover:bg-white/[0.1] border border-transparent hover:border-white/[0.14] transition-all shrink-0"
                >
                  <Bell className="w-4.5 h-4.5" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-gradient-to-r from-[#22d3ee] to-[#8b5cf6] text-white font-mono text-[10px] font-bold flex items-center justify-center tabular-nums shadow-[0_0_12px_rgba(34,211,238,0.6)]">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </Link>

                <div className="relative hidden md:block" ref={menuRef}>
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((o) => !o)}
                    className="flex items-center gap-2 py-1 pl-1 pr-2.5 rounded-xl hover:bg-white/[0.1] border border-white/[0.12] transition-all whitespace-nowrap shrink-0"
                    aria-expanded={accountMenuOpen}
                  >
                    <Avatar src={userProfile?.photoURL} name={userProfile?.username} size="sm" />
                    <ChevronDown className="w-4 h-4 text-slate-300" />
                  </button>

                  {accountMenuOpen && (
                    <div className="absolute right-0 mt-3 w-60 rounded-2xl glass-nav shadow-2xl py-2 z-50">
                      <div className="px-4 py-2.5 border-b border-white/[0.12]">
                        <p className="text-sm font-semibold text-white truncate">
                          {userProfile?.username || 'Player'}
                        </p>
                        <p className="text-xs font-mono text-slate-400 truncate">
                          {userProfile?.playerId || userProfile?.email}
                        </p>
                      </div>
                      <Link
                        to="/profile"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors"
                      >
                        <User className="w-4 h-4 text-[#22d3ee]" /> My Club Profile
                      </Link>
                      <Link
                        to="/my-tournaments"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors"
                      >
                        <FolderKanban className="w-4 h-4 text-[#a78bfa]" /> My Tournaments
                      </Link>
                      <Link
                        to="/announcements"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors"
                      >
                        <Megaphone className="w-4 h-4 text-[#22d3ee]" /> Announcements
                      </Link>
                      <Link
                        to="/verification"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors"
                      >
                        <ClipboardCheck className="w-4 h-4 text-[#22c55e]" /> Verify &amp; Disputes
                      </Link>
                      <Link
                        to="/subscription"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-[#f5b82e] hover:bg-white/[0.08] transition-colors"
                      >
                        <CreditCard className="w-4 h-4" /> Plans &amp; Payment
                      </Link>
                      <Link
                        to="/about"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors"
                      >
                        <Info className="w-4 h-4 text-slate-400" /> About &amp; Tip Creator
                      </Link>
                      {(isOrganizer || isSuperAdmin) && (
                        <Link
                          to="/organizer"
                          onClick={() => setAccountMenuOpen(false)}
                          className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-[#22d3ee] hover:bg-white/[0.08] transition-colors"
                        >
                          <LayoutDashboard className="w-4 h-4" /> Organizer Hub
                        </Link>
                      )}
                      {isSuperAdmin && (
                        <Link
                          to="/admin"
                          onClick={() => setAccountMenuOpen(false)}
                          className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-amber-300 hover:bg-white/[0.08] transition-colors"
                        >
                          <Shield className="w-4 h-4" /> Super Admin
                        </Link>
                      )}
                      <div className="my-1 border-t border-white/[0.12]" />
                      <button
                        type="button"
                        onClick={() => void handleLogout()}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-red-400 hover:bg-white/[0.08] text-left transition-colors"
                      >
                        <LogOut className="w-4 h-4" /> Sign Out
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setMobileOpen((o) => !o)}
                  aria-label="Toggle navigation menu"
                  className="md:hidden p-2 rounded-xl text-slate-200 hover:bg-white/[0.1] border border-white/[0.12]"
                >
                  {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-3.5 py-2 rounded-xl text-sm font-semibold text-slate-200 hover:text-white hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glass-primary text-sm font-bold whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Play Now</span>
                </Link>
              </>
            )}
          </div>
        </header>

        {/* Mobile Glass Drawer */}
        {currentUser && mobileOpen && (
          <div className="md:hidden mt-2 rounded-2xl glass-nav px-4 py-3 space-y-1 shadow-2xl">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      isActive
                        ? 'bg-white/[0.12] text-[#22d3ee]'
                        : 'text-slate-200 hover:bg-white/[0.08]'
                    }`
                  }
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
            <div className="my-2 border-t border-white/[0.12]" />
            <Link
              to="/my-tournaments"
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-xl text-sm font-medium text-slate-200 hover:bg-white/[0.08]"
            >
              My Tournaments
            </Link>
            <Link
              to="/verification"
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-xl text-sm font-medium text-[#22c55e] hover:bg-white/[0.08]"
            >
              Verify &amp; Disputes
            </Link>
            <Link
              to="/profile"
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-xl text-sm font-medium text-slate-200 hover:bg-white/[0.08]"
            >
              My Club Profile
            </Link>
            <Link
              to="/subscription"
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-xl text-sm font-medium text-[#f5b82e] hover:bg-white/[0.08]"
            >
              Plans &amp; Payment
            </Link>
            <Link
              to="/about"
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-xl text-sm font-medium text-slate-200 hover:bg-white/[0.08]"
            >
              About &amp; Tip Creator
            </Link>
            {(isOrganizer || isSuperAdmin) && (
              <Link
                to="/organizer"
                onClick={() => setMobileOpen(false)}
                className="block px-3 py-2.5 rounded-xl text-sm font-medium text-[#22d3ee] hover:bg-white/[0.08]"
              >
                Organizer Hub
              </Link>
            )}
            {isSuperAdmin && (
              <Link
                to="/admin"
                onClick={() => setMobileOpen(false)}
                className="block px-3 py-2.5 rounded-xl text-sm font-medium text-amber-300 hover:bg-white/[0.08]"
              >
                Super Admin
              </Link>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-red-400 hover:bg-white/[0.08]"
            >
              Sign Out
            </button>
            <div className="pt-2">
              <PWAInstallButton compact />
            </div>
          </div>
        )}
      </div>

      {latestNotificationAlert && currentUser && (
        <div className="fixed top-20 right-4 z-50 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-[#22d3ee]/45 bg-[#0b132b]/95 backdrop-blur-xl shadow-2xl p-4 flex items-start gap-3">
          <div className="w-8 h-8 rounded-xl bg-[#22d3ee]/15 border border-[#22d3ee]/35 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4 text-[#22d3ee]" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-bold text-white truncate">
              {latestNotificationAlert.title}
            </p>
            <p className="text-[11px] text-slate-300 leading-relaxed line-clamp-2">
              {latestNotificationAlert.message}
            </p>
            <button
              type="button"
              onClick={() => {
                const target = latestNotificationAlert.link || '/notifications';
                dismissNotificationAlert();
                navigate(target);
              }}
              className="text-[11px] font-semibold text-[#22d3ee] hover:underline pt-0.5"
            >
              Open now →
            </button>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification alert"
            onClick={dismissNotificationAlert}
            className="text-slate-400 hover:text-white shrink-0 p-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main
        className={`relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-8 ${
          currentUser ? 'pb-28 md:pb-10' : 'pb-10'
        }`}
      >
        {children}
      </main>

      <footer
        className={`relative z-10 max-w-7xl w-full mx-auto px-3 sm:px-6 mt-8 ${
          currentUser ? 'pb-24 md:pb-6' : 'pb-6'
        }`}
      >
        <div className="glass-panel rounded-2xl px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-300">
          <div className="flex items-center gap-3">
            <span className="font-display italic text-lg font-extrabold tracking-wider text-white">
              DLS{' '}
              <span className="bg-gradient-to-r from-[#22d3ee] to-[#a78bfa] bg-clip-text text-transparent">
                ARENA
              </span>
            </span>
            <span className="text-white/25" aria-hidden="true">·</span>
            <span className="text-slate-400">Create. Compete. Conquer.</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link to="/tournaments" className="text-slate-200 hover:text-[#22d3ee] transition-colors">
              Tournaments
            </Link>
            <span className="text-white/25" aria-hidden="true">·</span>
            <Link to="/announcements" className="text-slate-200 hover:text-[#22d3ee] transition-colors">
              Announcements
            </Link>
            <span className="text-white/25" aria-hidden="true">·</span>
            <Link to="/about" className="text-slate-200 hover:text-[#22d3ee] transition-colors">
              About &amp; Support Creator
            </Link>
            <span className="text-white/25" aria-hidden="true">·</span>
            <PWAInstallButton />
            <span className="text-slate-400">Dream League Soccer Tournament Platform</span>
          </div>
        </div>
      </footer>

      {/* Floating Glass Mobile Quick Tab Bar */}
      {currentUser && (
        <nav
          aria-label="Quick navigation"
          className="md:hidden fixed bottom-3 inset-x-3 z-40 h-16 rounded-2xl glass-nav grid grid-cols-5 px-1"
        >
          {bottomTabs.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold transition-all ${
                    isActive
                      ? 'text-[#22d3ee] bg-white/[0.1]'
                      : 'text-slate-400 hover:text-white'
                  }`
                }
              >
                <Icon className="w-4.5 h-4.5" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      )}

      <OfflineIndicator />
    </div>
  );
}
