import { useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, useLocation, Link } from 'react-router-dom';
import {
  BrainCircuit,
  LayoutDashboard,
  FileText,
  MessageSquare,
  Activity,
  BookOpenCheck,
  GraduationCap,
  Layers,
  Scale,
  Workflow,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/index.js';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard',          icon: LayoutDashboard },
  { to: '/documents', label: 'PDF Management',     icon: FileText },
  { to: '/chat',      label: 'AI Chat',            icon: MessageSquare },
  { to: '/agents',    label: 'Agent Activity',     icon: Activity },
  { to: '/reports',   label: 'Research & Reports', icon: BookOpenCheck },
  { to: '/quiz',      label: 'Quiz & Study',       icon: GraduationCap },
  { to: '/flashcards', label: 'Flashcards',         icon: Layers },
  { to: '/compare',    label: 'Compare PDFs',       icon: Scale },
  { to: '/automation', label: 'Agentic Automation', icon: Workflow },
];

export default function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const {
    user,
    logout,
    darkMode,
    toggleTheme,
    documents,
    selectedDocumentId,
    setSelectedDocumentId,
    fetchDocuments,
  } = useAppStore();

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navLinkClass = ({ isActive }) =>
    `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all ${
      isActive
        ? 'bg-gradient-to-br from-red-600 via-rose-600 to-black text-white shadow-sm shadow-red-600/30'
        : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-red-950/30/70 hover:translate-x-0.5'
    }`;

  return (
    <div className="min-h-screen flex bg-zinc-50 dark:bg-[#070709]">
      {/* Mobile Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border-r border-zinc-200 dark:border-red-950/50 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-zinc-200 dark:border-red-950/50">
          <Link to="/dashboard" className="flex items-center gap-2.5" title="Go to dashboard">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-red-600 via-rose-600 to-black flex items-center justify-center text-white shadow-md shadow-red-600/25">
              <BrainCircuit className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-zinc-900 dark:text-white tracking-tight">
                DocuMind
              </span>
              <span className="ml-1 text-xs font-semibold px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950/80 text-red-600 dark:text-red-400">
                AI
              </span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3.5 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={navLinkClass}
                onClick={() => setSidebarOpen(false)}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="p-3.5 border-t border-zinc-200 dark:border-red-950/50 space-y-3">
          <div className="flex items-center gap-3 px-2">
            <div className="w-8 h-8 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center font-semibold text-sm uppercase">
              {user?.name?.charAt(0) || 'U'}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-zinc-900 dark:text-white truncate">
                {user?.name || 'User'}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                {user?.email || ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="h-16 bg-white/80 dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95/80 backdrop-blur border-b border-zinc-200 dark:border-red-950/50 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-red-950/30"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="hidden sm:flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span>Active PDF:</span>
              <select
                value={selectedDocumentId === 'all' ? '' : selectedDocumentId || ''}
                onChange={(e) => setSelectedDocumentId(e.target.value || null)}
                className="bg-zinc-100 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200 max-w-[240px] focus:outline-none focus:ring-2 focus:ring-red-500"
              >
                {documents.length === 0 ? (
                  <option value="">No documents uploaded</option>
                ) : (
                  documents.map((doc) => (
                    <option key={doc._id} value={doc._id}>
                      {doc.originalName} ({doc.metadata?.pageCount ?? doc.pageCount ?? 0}p)
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-red-950/30 transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 lg:p-6 overflow-y-auto">
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
