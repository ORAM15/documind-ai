import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAppStore } from './store/index.js';
import ProtectedRoute from './components/common/ProtectedRoute.jsx';
import Layout from './components/common/Layout.jsx';
import LoginPage from './pages/LoginPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import DocumentsPage from './pages/DocumentsPage.jsx';
import ChatPage from './pages/ChatPage.jsx';
import AgentActivityPage from './pages/AgentActivityPage.jsx';
import ReportsPage from './pages/ReportsPage.jsx';
import QuizPage from './pages/QuizPage.jsx';
import FlashcardsPage from './pages/FlashcardsPage.jsx';
import ComparePage from './pages/ComparePage.jsx';
import AutomationPage from './pages/AutomationPage.jsx';
import WelcomePage from './pages/WelcomePage.jsx';
import Toasts from './components/common/Toasts.jsx';

export default function App() {
  const fetchMe = useAppStore((s) => s.fetchMe);

  useEffect(() => {
    fetchMe();
  }, [fetchMe]);

  return (
    <BrowserRouter>
      <Toasts />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />

        {/* Public welcome page (exact ThreeUI SylvaHero + DocuMind bar). */}
        <Route path="/" element={<WelcomePage />} />

        <Route
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        >
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="chat" element={<ChatPage />} />
          <Route path="agents" element={<AgentActivityPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="quiz" element={<QuizPage />} />
          <Route path="flashcards" element={<FlashcardsPage />} />
          <Route path="compare" element={<ComparePage />} />
          <Route path="automation" element={<AutomationPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
