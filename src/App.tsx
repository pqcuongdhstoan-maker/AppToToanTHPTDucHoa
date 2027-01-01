import React, { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { hasTeacherPermission, type AuthSession, type DashboardStats, type Exam, type TeacherPermission } from './types';
import { isVeHinhEnabled } from './features/ve-hinh/featureFlag';
import { apiFetch, clearAuthToken } from './lib/api';
import { setGeminiSettingsScope } from './lib/geminiSettings';
import { clearMediaCache } from './lib/mediaCache';
import { mountIconMotion } from './lib/iconMotion';
import { testFirestoreConnection } from './lib/firebase';
import { LoginPage } from './components/LoginPage';
import { TeacherLayout, type TeacherTab } from './components/teacher/TeacherLayout';
import { OverviewPage } from './components/teacher/OverviewPage';
import { YearsClassesPage } from './components/teacher/YearsClassesPage';
import { StudentsPage } from './components/teacher/StudentsPage';
import { ExamsPage } from './components/teacher/ExamsPage';
import { AssignmentsPage } from './components/teacher/AssignmentsPage';
import { ParentReportsPage } from './components/teacher/ParentReportsPage';
import { TeachersPage } from './components/teacher/TeachersPage';
import { AccountPage } from './components/teacher/AccountPage';
import { ManualExamEditor } from './components/exams/ManualExamEditor';
import { PdfExamEditor } from './components/exams/PdfExamEditor';
import { WordExamImporter } from './components/exams/WordExamImporter';
import { AiExamToolModal } from './components/exams/AiExamToolModal';
import { StudentPortal } from './components/student/StudentPortal';
import { ParentPortal } from './components/parent/ParentPortal';

const LazyVeHinhPage = lazy(() => import('./features/ve-hinh/VeHinhPage'));

function isVeHinhPathname(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.pathname.replace(/\/+$/, '') === '/ve-hinh';
}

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
        <div className="min-h-screen bg-[#f3f7fd] flex items-center justify-center p-6">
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

const ORDERED_TEACHER_TABS: TeacherTab[] = [
  'overview',
  'years_classes',
  'students',
  'exams',
  've_hinh',
  'assignments',
  'reports',
  'teachers',
  'account',
];

function isTeacherTabAllowed(session: AuthSession | null, tab: TeacherTab): boolean {
  if (!session || session.role !== 'teacher') return false;
  if (tab === 've_hinh') return isVeHinhEnabled() && hasTeacherPermission(session, 'exams');
  if (tab === 'account') return true;
  if (tab === 'teachers') return session.isAdmin !== false;
  return hasTeacherPermission(session, tab);
}

function computeSessionScope(session: AuthSession | null): string | null {
  if (!session) return null;
  if (session.role === 'teacher') {
    const owner = session.isAdmin === false && session.teacherId ? `staff_${session.teacherId}` : 'owner_admin';
    return `${session.mode}:${owner}`;
  }
  return `${session.mode}:${session.role}:${session.studentId || session.username}`;
}

function clearTransientSessionStorage(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && (k.startsWith('apptotoan_') || k.startsWith('ve_hinh_'))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // ignore sessionStorage restrictions
  }
}

function getDefaultTeacherTab(session: AuthSession | null): TeacherTab {
  return ORDERED_TEACHER_TABS.find((t) => t !== 've_hinh' && isTeacherTabAllowed(session, t)) || 'account';
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeTab, setActiveTab] = useState<TeacherTab>('overview');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [preselectedExamId, setPreselectedExamId] = useState<string | null>(null);
  const [pendingVeHinhRoute, setPendingVeHinhRoute] = useState<boolean>(() => isVeHinhPathname());
  const previousTabRef = useRef<TeacherTab>('overview');

  // Active exam editor view inside Teacher shell
  const [editorState, setEditorState] = useState<{
    kind: 'manual' | 'pdf' | 'ai' | 'word';
    exam?: Exam | null;
    sourceOverride?: 'manual' | 'ai';
  } | null>(null);

  useEffect(() => {
    // Startup Firestore connection check per Firebase integration specification
    testFirestoreConnection().catch(() => {});
  }, []);

  useEffect(() => mountIconMotion(), []);

  const refreshDashboard = useCallback(async () => {
    if (!session || session.role !== 'teacher' || !hasTeacherPermission(session, 'overview')) return;
    try {
      const res = await apiFetch<{ stats: DashboardStats }>('/api/teacher/dashboard');
      setStats(res.stats);
    } catch {
      // handled in subpages
    }
  }, [session]);

  useEffect(() => {
    // Sync browser back/forward button for /ve-hinh route
    const onPopState = () => {
      if (!session || session.role !== 'teacher') return;
      if (isVeHinhPathname()) {
        if (isTeacherTabAllowed(session, 've_hinh')) {
          setActiveTab('ve_hinh');
        } else {
          window.history.replaceState({}, '', '/');
        }
      } else if (activeTab === 've_hinh') {
        const backTab = isTeacherTabAllowed(session, previousTabRef.current)
          ? previousTabRef.current
          : getDefaultTeacherTab(session);
        setActiveTab(backTab);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [session, activeTab]);

  useEffect(() => {
    if (session?.role === 'teacher') {
      if (!isTeacherTabAllowed(session, activeTab)) {
        if (activeTab === 've_hinh' && isVeHinhPathname()) {
          window.history.replaceState({}, '', '/');
        }
        setEditorState(null);
        setActiveTab(getDefaultTeacherTab(session));
        return;
      }
      if (activeTab !== 've_hinh') {
        refreshDashboard();
      }
    } else if (session && isVeHinhPathname()) {
      // Non-teacher accounts must never remain on /ve-hinh
      window.history.replaceState({}, '', '/');
    }
  }, [session, activeTab, refreshDashboard]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearAuthToken();
    clearMediaCache();
    clearTransientSessionStorage();
    setGeminiSettingsScope(null);
    if (isVeHinhPathname()) {
      window.history.replaceState({}, '', '/');
    }
    setPendingVeHinhRoute(false);
    setSession(null);
    setStats(null);
    setPreselectedExamId(null);
    setEditorState(null);
    previousTabRef.current = 'overview';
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
            clearMediaCache();
            clearTransientSessionStorage();
            setGeminiSettingsScope(computeSessionScope(newSession));
            setStats(null);
            setPreselectedExamId(null);
            setSession(newSession);
            const wantsVeHinh = pendingVeHinhRoute || isVeHinhPathname();
            setPendingVeHinhRoute(false);
            if (wantsVeHinh && isTeacherTabAllowed(newSession, 've_hinh')) {
              previousTabRef.current = getDefaultTeacherTab(newSession);
              setActiveTab('ve_hinh');
              if (!isVeHinhPathname()) {
                window.history.replaceState({}, '', '/ve-hinh');
              }
            } else {
              if (isVeHinhPathname()) {
                window.history.replaceState({}, '', '/');
              }
              const defaultTab = newSession.role === 'teacher' ? getDefaultTeacherTab(newSession) : 'overview';
              previousTabRef.current = defaultTab;
              setActiveTab(defaultTab);
            }
            setEditorState(null);
          }}
        />
      </AppErrorBoundary>
    );
  }

  const portalKey = `${session.mode}:${session.role}:${session.teacherId || session.studentId || 'admin'}:${session.username}`;

  if (session.role === 'student') {
    return (
      <AppErrorBoundary key={portalKey}>
        <StudentPortal key={portalKey} session={session} onLogout={handleLogout} />
      </AppErrorBoundary>
    );
  }

  if (session.role === 'parent') {
    return (
      <AppErrorBoundary key={portalKey}>
        <ParentPortal key={portalKey} session={session} onLogout={handleLogout} />
      </AppErrorBoundary>
    );
  }

  // Teacher Portal
  const isAdmin = session.isAdmin !== false;
  const canCreateExam = hasTeacherPermission(session, 'exams');
  const canUseAi = hasTeacherPermission(session, 'ai_tool');
  const canAssign = hasTeacherPermission(session, 'assignments');
  const effectiveTab = isTeacherTabAllowed(session, activeTab) ? activeTab : getDefaultTeacherTab(session);

  const openEditorSafely = (kind: 'ai' | 'manual' | 'pdf' | 'word', exam?: Exam | null) => {
    if (kind === 'ai' && !exam && !canUseAi) return;
    if ((kind !== 'ai' || Boolean(exam)) && !canCreateExam) return;
    setEditorState({
      kind: kind === 'ai' && exam ? 'manual' : kind,
      exam: exam || null,
      sourceOverride: kind === 'ai' ? 'ai' : undefined,
    });
  };

  const handlePermissionsSynced = (nextPerms: TeacherPermission[]) => {
    setSession((prev) => {
      if (!prev || prev.role !== 'teacher' || prev.isAdmin !== false) return prev;
      const cur = (prev.permissions || []).slice().sort().join(',');
      const nxt = nextPerms.slice().sort().join(',');
      if (cur === nxt) return prev;
      return { ...prev, permissions: nextPerms };
    });
  };

  const openVeHinhWorkspace = () => {
    if (!isTeacherTabAllowed(session, 've_hinh')) return;
    if (effectiveTab !== 've_hinh') {
      previousTabRef.current = effectiveTab;
    }
    setActiveTab('ve_hinh');
    if (!isVeHinhPathname()) {
      window.history.pushState({ tab: 've_hinh' }, '', '/ve-hinh');
    }
  };

  const leaveVeHinhWorkspace = () => {
    const backTab =
      previousTabRef.current !== 've_hinh' && isTeacherTabAllowed(session, previousTabRef.current)
        ? previousTabRef.current
        : getDefaultTeacherTab(session);
    setActiveTab(backTab);
    if (isVeHinhPathname()) {
      window.history.pushState({ tab: backTab }, '', '/');
    }
  };

  const isViewingVeHinh = effectiveTab === 've_hinh';
  const shellTab: TeacherTab = isViewingVeHinh
    ? (previousTabRef.current !== 've_hinh' && isTeacherTabAllowed(session, previousTabRef.current)
        ? previousTabRef.current
        : getDefaultTeacherTab(session))
    : effectiveTab;

  return (
    <AppErrorBoundary key={portalKey}>
      {isViewingVeHinh && (
        <Suspense
          fallback={
            <div className="h-screen w-screen flex items-center justify-center bg-[#f4f5f7] text-sm font-bold text-slate-600">
              Đang mở trang Vẽ hình Toán học...
            </div>
          }
        >
          <LazyVeHinhPage
            key={`vehinh:${portalKey}`}
            onBack={leaveVeHinhWorkspace}
            hasActiveExamEditor={Boolean(editorState)}
          />
        </Suspense>
      )}
      {/* Keep TeacherLayout + any active unsaved exam editor mounted (hidden) while on /ve-hinh so drafts never get lost! */}
      <div key={`shell:${portalKey}`} className={isViewingVeHinh ? 'hidden' : undefined}>
      <TeacherLayout
        session={session}
        activeTab={shellTab}
        onSelectTab={(tab) => {
          if (!isTeacherTabAllowed(session, tab)) return;
          if (tab === 've_hinh') {
            openVeHinhWorkspace();
            return;
          }
          setEditorState(null);
          setActiveTab(tab);
          if (isVeHinhPathname()) {
            window.history.pushState({ tab }, '', '/');
          }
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
                setActiveTab(canCreateExam ? 'exams' : getDefaultTeacherTab(session));
                refreshDashboard();
              }}
              onCancel={() => setEditorState(null)}
            />
          ) : editorState.kind === 'pdf' ? (
            <PdfExamEditor
              initialExam={editorState.exam}
              onSaved={() => {
                setEditorState(null);
                setActiveTab(canCreateExam ? 'exams' : getDefaultTeacherTab(session));
                refreshDashboard();
              }}
              onCancel={() => setEditorState(null)}
            />
          ) : editorState.kind === 'word' ? (
            <WordExamImporter
              initialExam={editorState.exam}
              canAssign={canAssign}
              onSaved={(savedExam, goAssign) => {
                setEditorState(null);
                if (goAssign && canAssign) {
                  setPreselectedExamId(savedExam.id);
                  setActiveTab('assignments');
                } else {
                  setActiveTab(canCreateExam ? 'exams' : getDefaultTeacherTab(session));
                }
                refreshDashboard();
              }}
              onCancel={() => setEditorState(null)}
            />
          ) : (
            <AiExamToolModal
              onImportIntoEditor={(draftExam) => {
                if (!canCreateExam) {
                  setEditorState(null);
                  return;
                }
                setEditorState({ kind: 'manual', exam: draftExam, sourceOverride: 'ai' });
              }}
              onCancel={() => setEditorState(null)}
            />
          )
        ) : shellTab === 'overview' ? (
          <OverviewPage
            stats={stats}
            mode={session.mode}
            canCreateExam={canCreateExam}
            canUseAi={canUseAi}
            canAssign={canAssign}
            onCreateExam={(kind) => openEditorSafely(kind, null)}
            onGoAssign={() => canAssign && setActiveTab('assignments')}
            onResetDemo={session.mode === 'demo' && isAdmin ? handleResetDemo : undefined}
          />
        ) : shellTab === 'years_classes' ? (
          <YearsClassesPage onDataChanged={refreshDashboard} />
        ) : shellTab === 'students' ? (
          <StudentsPage onDataChanged={refreshDashboard} />
        ) : shellTab === 'exams' ? (
          <ExamsPage
            canUseAi={canUseAi}
            canAssign={canAssign}
            onOpenEditor={(kind, exam) => openEditorSafely(kind, exam)}
            onAssignExam={(examId) => {
              if (!canAssign) return;
              setPreselectedExamId(examId);
              setActiveTab('assignments');
            }}
            onDataChanged={refreshDashboard}
          />
        ) : shellTab === 'assignments' ? (
          <AssignmentsPage
            preselectedExamId={preselectedExamId}
            onClearPreselectedExam={() => setPreselectedExamId(null)}
            onDataChanged={refreshDashboard}
          />
        ) : shellTab === 'reports' ? (
          <ParentReportsPage />
        ) : shellTab === 'teachers' && isAdmin ? (
          <TeachersPage />
        ) : (
          <AccountPage
            mode={session.mode}
            isAdmin={isAdmin}
            permissions={session.permissions || []}
            onProfileUpdated={(newName) =>
              setSession((prev) => (prev ? { ...prev, displayName: newName } : prev))
            }
            onPermissionsSynced={handlePermissionsSynced}
          />
        )}
      </TeacherLayout>
      </div>
    </AppErrorBoundary>
  );
}
