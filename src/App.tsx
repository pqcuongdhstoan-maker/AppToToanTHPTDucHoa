import React, { Component, useCallback, useEffect, useState } from 'react';
import type { AuthSession, DashboardStats, Exam } from './types';
import { apiFetch, clearAuthToken } from './lib/api';
import { testFirestoreConnection } from './lib/firebase';
import { LoginPage } from './components/LoginPage';
import { TeacherLayout, type TeacherTab } from './components/teacher/TeacherLayout';
import { OverviewPage } from './components/teacher/OverviewPage';
import { YearsClassesPage } from './components/teacher/YearsClassesPage';
import { StudentsPage } from './components/teacher/StudentsPage';
import { ExamsPage } from './components/teacher/ExamsPage';
import { AssignmentsPage } from './components/teacher/AssignmentsPage';
import { ParentReportsPage } from './components/teacher/ParentReportsPage';
import { AccountPage } from './components/teacher/AccountPage';
import { ManualExamEditor } from './components/exams/ManualExamEditor';
import { PdfExamEditor } from './components/exams/PdfExamEditor';
import { AiExamToolModal } from './components/exams/AiExamToolModal';
import { StudentPortal } from './components/student/StudentPortal';
import { ParentPortal } from './components/parent/ParentPortal';

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Đã xảy ra lỗi giao diện.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f4f6fd] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-[24px] bg-white p-6 shadow-xl border border-rose-200 space-y-3 text-center">
            <h2 className="text-lg font-extrabold text-slate-900">Có lỗi xảy ra</h2>
            <p className="text-xs text-slate-600 break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              Tải lại ứng dụng
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeTab, setActiveTab] = useState<TeacherTab>('overview');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [preselectedExamId, setPreselectedExamId] = useState<string | null>(null);

  // Active exam editor view inside Teacher shell
  const [editorState, setEditorState] = useState<{
    kind: 'manual' | 'pdf' | 'ai';
    exam?: Exam | null;
    sourceOverride?: 'manual' | 'ai';
  } | null>(null);

  useEffect(() => {
    // Startup Firestore connection check per Firebase integration specification
    testFirestoreConnection().catch(() => {});
  }, []);

  const refreshDashboard = useCallback(async () => {
    if (!session || session.role !== 'teacher') return;
    try {
      const res = await apiFetch<{ stats: DashboardStats }>('/api/teacher/dashboard');
      setStats(res.stats);
    } catch {
      // handled in subpages
    }
  }, [session]);

  useEffect(() => {
    if (session?.role === 'teacher') {
      refreshDashboard();
    }
  }, [session, activeTab, refreshDashboard]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearAuthToken();
    setSession(null);
    setStats(null);
    setEditorState(null);
    setActiveTab('overview');
  };

  const handleResetDemo = async () => {
    try {
      await apiFetch('/api/teacher/demo/reset', { method: 'POST' });
      await refreshDashboard();
    } catch {
      // ignore
    }
  };

  if (!session) {
    return (
      <AppErrorBoundary>
        <LoginPage
          onLoginSuccess={(newSession) => {
            setSession(newSession);
            setActiveTab('overview');
            setEditorState(null);
          }}
        />
      </AppErrorBoundary>
    );
  }

  if (session.role === 'student') {
    return (
      <AppErrorBoundary>
        <StudentPortal session={session} onLogout={handleLogout} />
      </AppErrorBoundary>
    );
  }

  if (session.role === 'parent') {
    return (
      <AppErrorBoundary>
        <ParentPortal session={session} onLogout={handleLogout} />
      </AppErrorBoundary>
    );
  }

  // Teacher Portal
  return (
    <AppErrorBoundary>
      <TeacherLayout
        session={session}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setEditorState(null);
          setActiveTab(tab);
        }}
        onLogout={handleLogout}
      >
        {editorState ? (
          editorState.kind === 'manual' ? (
            <ManualExamEditor
              initialExam={editorState.exam}
              sourceOverride={editorState.sourceOverride}
              onSaved={() => {
                setEditorState(null);
                setActiveTab('exams');
                refreshDashboard();
              }}
              onCancel={() => setEditorState(null)}
            />
          ) : editorState.kind === 'pdf' ? (
            <PdfExamEditor
              initialExam={editorState.exam}
              onSaved={() => {
                setEditorState(null);
                setActiveTab('exams');
                refreshDashboard();
              }}
              onCancel={() => setEditorState(null)}
            />
          ) : (
            <AiExamToolModal
              onImportIntoEditor={(draftExam) => {
                setEditorState({ kind: 'manual', exam: draftExam, sourceOverride: 'ai' });
              }}
              onCancel={() => setEditorState(null)}
            />
          )
        ) : activeTab === 'overview' ? (
          <OverviewPage
            stats={stats}
            mode={session.mode}
            onCreateExam={(kind) => setEditorState({ kind, exam: null })}
            onGoAssign={() => setActiveTab('assignments')}
            onResetDemo={session.mode === 'demo' ? handleResetDemo : undefined}
          />
        ) : activeTab === 'years_classes' ? (
          <YearsClassesPage onDataChanged={refreshDashboard} />
        ) : activeTab === 'students' ? (
          <StudentsPage onDataChanged={refreshDashboard} />
        ) : activeTab === 'exams' ? (
          <ExamsPage
            onOpenEditor={(kind, exam) =>
              setEditorState({
                kind: kind === 'ai' && exam ? 'manual' : kind,
                exam: exam || null,
                sourceOverride: kind === 'ai' ? 'ai' : undefined,
              })
            }
            onAssignExam={(examId) => {
              setPreselectedExamId(examId);
              setActiveTab('assignments');
            }}
            onDataChanged={refreshDashboard}
          />
        ) : activeTab === 'assignments' ? (
          <AssignmentsPage
            preselectedExamId={preselectedExamId}
            onClearPreselectedExam={() => setPreselectedExamId(null)}
            onDataChanged={refreshDashboard}
          />
        ) : activeTab === 'reports' ? (
          <ParentReportsPage />
        ) : (
          <AccountPage
            mode={session.mode}
            onProfileUpdated={(newName) =>
              setSession((prev) => (prev ? { ...prev, displayName: newName } : prev))
            }
          />
        )}
      </TeacherLayout>
    </AppErrorBoundary>
  );
}
