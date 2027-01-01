import React, { useEffect, useState } from 'react';
import { AlertTriangle, Menu, X } from 'lucide-react';
import { hasTeacherPermission, type AuthSession, type TeacherPermission } from '../../types';
import { apiFetch } from '../../lib/api';
import { ApiKeyHeaderButton, ApiKeyModal, OPEN_GEMINI_SETTINGS_EVENT } from '../ApiKeySettings';
import { hasConfiguredAiKey, refreshAiSettingsFromServer } from '../../lib/geminiSettings';
import { isVeHinhEnabled } from '../../features/ve-hinh/featureFlag';
import { VeHinhNavIcon } from '../../features/ve-hinh/icons/ToolIcons';
import { FounderFooter } from '../common/FounderFooter';

export type TeacherTab =
  | 'overview'
  | 'years_classes'
  | 'students'
  | 'exams'
  | 've_hinh'
  | 'assignments'
  | 'reports'
  | 'teachers'
  | 'account';

interface NavItem {
  id: TeacherTab;
  label: string;
  emoji: string;
  adminOnly?: boolean;
  permission?: TeacherPermission;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Tổng quan', emoji: '📊', permission: 'overview' },
  { id: 'years_classes', label: 'Năm học & Lớp', emoji: '🏫', permission: 'years_classes' },
  { id: 'students', label: 'Học sinh', emoji: '👨‍🎓', permission: 'students' },
  { id: 'exams', label: 'Tạo đề kiểm tra', emoji: '📝', permission: 'exams' },
  { id: 've_hinh', label: 'Vẽ hình', emoji: '', permission: 'exams' },
  { id: 'assignments', label: 'Giao bài', emoji: '📤', permission: 'assignments' },
  { id: 'reports', label: 'Báo cáo phụ huynh', emoji: '📧', permission: 'reports' },
  { id: 'teachers', label: 'Quản lý giáo viên', emoji: '👩‍🏫', adminOnly: true },
  { id: 'account', label: 'Tài khoản', emoji: '🔑' },
];

interface TeacherLayoutProps {
  session: AuthSession;
  activeTab: TeacherTab;
  onSelectTab: (tab: TeacherTab) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export const TeacherLayout: React.FC<TeacherLayoutProps> = ({
  session,
  activeTab,
  onSelectTab,
  onLogout,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyModalMissingNotice, setKeyModalMissingNotice] = useState(false);
  const [ephemeralStorage, setEphemeralStorage] = useState(false);

  const isAdmin = session.isAdmin !== false;
  const canUseAi = hasTeacherPermission(session, 'ai_tool');
  const veHinhEnabled = isVeHinhEnabled();
  const canUseVeHinh = veHinhEnabled && hasTeacherPermission(session, 'exams');
  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.id === 've_hinh') return canUseVeHinh;
    if (item.adminOnly) return isAdmin;
    if (item.permission) return hasTeacherPermission(session, item.permission);
    return true;
  });

  const openKeyModal = (missingNotice: boolean) => {
    setKeyModalMissingNotice(missingNotice && !hasConfiguredAiKey());
    setKeyModalOpen(true);
  };

  useEffect(() => {
    if (!canUseAi) return;
    let cancelled = false;
    // Sync masked server-side AI settings first before deciding to prompt the teacher.
    refreshAiSettingsFromServer(true).then((settings) => {
      if (!cancelled && settings && !hasConfiguredAiKey()) {
        openKeyModal(true);
      }
    });
    const onOpenRequest = () => openKeyModal(true);
    window.addEventListener(OPEN_GEMINI_SETTINGS_EVENT, onOpenRequest);
    return () => {
      cancelled = true;
      window.removeEventListener(OPEN_GEMINI_SETTINGS_EVENT, onOpenRequest);
    };
  }, [canUseAi]);

  useEffect(() => {
    if (session.mode !== 'real') {
      setEphemeralStorage(false);
      return;
    }
    let cancelled = false;
    apiFetch<{ ephemeralStorage?: boolean }>('/api/system/status')
      .then((res) => {
        if (!cancelled) setEphemeralStorage(Boolean(res.ephemeralStorage));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [session.mode]);

  const currentNav = visibleNavItems.find((n) => n.id === activeTab) || visibleNavItems[0] || NAV_ITEMS[NAV_ITEMS.length - 1];

  const renderSidebarContent = () => (
    <div className="sidebar-bg-gradient relative flex flex-col h-full text-white overflow-hidden select-none">
      {/* Subtle math symbols at bottom of sidebar matching screenshots */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-4 left-5 right-5 flex items-center justify-between text-white/[0.06] font-serif text-4xl font-bold"
      >
        <span>∑</span>
        <span>∫</span>
        <span>π</span>
        <span>Δ</span>
      </div>

      {/* Brand Header */}
      <div className="px-6 pt-7 pb-6 border-b border-white/10">
        <div className="flex items-center gap-3.5" data-icon3d-host="true">
          <div
            data-icon3d="box"
            className="brand-icon-gradient w-14 h-14 rounded-[18px] shadow-lg shadow-indigo-950/50 flex items-center justify-center shrink-0"
          >
            <span className="text-white text-3xl font-semibold leading-none">∑</span>
          </div>
          <div className="min-w-0">
            <div className="font-extrabold text-[13px] xl:text-sm tracking-tight leading-snug text-white">
              HỆ THỐNG QUẢN LÝ LỚP HỌC &amp; ÔN LUYỆN TOÁN THPT
            </div>
            <div className="text-[11px] font-semibold text-slate-300 tracking-wide mt-0.5">
              TOÁN THPT · LỚP 10 · 11 · 12
            </div>
            <div className="text-xs font-extrabold text-[#22d3ee] mt-1">
              {isAdmin ? 'Quản trị viên' : 'Giáo viên'}
              {session.mode === 'demo' ? ' (Dùng thử)' : ''}
            </div>
          </div>
        </div>
      </div>

      {/* 7 Navigation Items in exact order */}
      <nav className="relative z-10 flex-1 px-4 py-5 space-y-1.5 overflow-y-auto">
        {visibleNavItems.map((item) => {
          const isActive = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3.5 px-4 py-3.5 rounded-2xl text-left text-base font-bold transition cursor-pointer ${
                isActive
                  ? 'nav-active-gradient text-white shadow-lg shadow-indigo-950/35 border-l-4 border-[#22d3ee]'
                  : 'text-slate-200 hover:bg-white/[0.07] hover:text-white border-l-4 border-transparent'
              }`}
            >
              <span className="text-xl leading-none shrink-0 flex items-center justify-center w-6 h-6" aria-hidden="true">
                <i className="glyph3d" data-icon3d="glyph" aria-hidden="true">
                  <span className="layer3d rim3d rear3d">
                    {item.id === 've_hinh' ? <VeHinhNavIcon className="w-5 h-5 text-[#22d3ee]" /> : item.emoji}
                  </span>
                  <span className="layer3d rim3d mid3d">
                    {item.id === 've_hinh' ? <VeHinhNavIcon className="w-5 h-5 text-[#22d3ee]" /> : item.emoji}
                  </span>
                  <span className="layer3d rim3d edge3d">
                    {item.id === 've_hinh' ? <VeHinhNavIcon className="w-5 h-5 text-[#22d3ee]" /> : item.emoji}
                  </span>
                  <span className="layer3d front3d">
                    {item.id === 've_hinh' ? <VeHinhNavIcon className="w-5 h-5 text-[#22d3ee]" /> : item.emoji}
                  </span>
                </i>
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen w-full flex bg-[#f4f6fd]">
      {/* Fixed Left Sidebar on Desktop */}
      <aside className="hidden lg:block lg:w-[290px] xl:w-[340px] 2xl:w-[385px] shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-[300px] max-w-[85vw] h-full shadow-2xl relative">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Đóng menu"
              className="absolute top-4 right-4 z-20 p-2 rounded-xl bg-white/10 text-white hover:bg-white/20 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            {renderSidebarContent()}
          </div>
          <div
            className="flex-1 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Right Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top thin rainbow accent strip */}
        <div className="rainbow-top-bar h-1 w-full sticky top-0 z-30 no-print" />

        {/* White Top Bar */}
        <header className="sticky top-1 z-20 h-[72px] bg-white border-b border-slate-100 px-2.5 sm:px-8 flex items-center justify-between gap-2 sm:gap-4 no-print">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0 sm:shrink">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Mở menu điều hướng"
              className="lg:hidden p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="hidden sm:inline text-lg sm:text-xl font-extrabold text-[#111827] truncate">
              {currentNav.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 shrink-0">
            {canUseAi && <ApiKeyHeaderButton onClick={() => openKeyModal(false)} />}
            <span className="hidden xl:inline text-sm font-semibold text-slate-600">
              {session.displayName}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="rounded-2xl bg-[#f3f5f9] hover:bg-[#e7ebf3] border border-slate-200/80 px-3 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-extrabold text-slate-800 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              Đăng xuất
            </button>
          </div>
        </header>

        {/* Mobile always-visible quick bar for standalone Vẽ hình (never hidden in drawer, never crowds header) */}
        {canUseVeHinh && (
          <div className="lg:hidden bg-[#f8faff] border-b border-indigo-100 px-4 py-2 flex items-center justify-between gap-3 no-print">
            <span className="text-xs font-semibold text-slate-500 truncate">
              Công cụ trực quan độc lập
            </span>
            <button
              type="button"
              onClick={() => onSelectTab('ve_hinh')}
              data-nav-ve-hinh-mobile="true"
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#4f46e5] to-[#2563eb] hover:from-[#4338ca] hover:to-[#1d4ed8] px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <i className="glyph3d shrink-0" data-icon3d="glyph" aria-hidden="true">
                <span className="layer3d rim3d rear3d">
                  <VeHinhNavIcon className="w-4 h-4 text-[#22d3ee]" />
                </span>
                <span className="layer3d rim3d mid3d">
                  <VeHinhNavIcon className="w-4 h-4 text-[#22d3ee]" />
                </span>
                <span className="layer3d rim3d edge3d">
                  <VeHinhNavIcon className="w-4 h-4 text-[#22d3ee]" />
                </span>
                <span className="layer3d front3d">
                  <VeHinhNavIcon className="w-4 h-4 text-[#22d3ee]" />
                </span>
              </i>
              <span>Vẽ hình</span>
            </button>
          </div>
        )}

        {/* Main Content Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-9 max-w-[1540px] w-full mx-auto">
          {ephemeralStorage && session.mode === 'real' && (
            <div className="mb-5 rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs sm:text-sm text-amber-900 flex items-start gap-2.5 no-print">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Cảnh báo:</strong> Ứng dụng đang lưu dữ liệu thật vào bộ nhớ tạm của Vercel (không bền). Dữ liệu sẽ mất khi máy chủ khởi động lại. Không nên nhập danh sách lớp/điểm thật cho đến khi kết nối cơ sở dữ liệu Neon Postgres (<code className="font-mono">DATABASE_URL</code>) hoặc backend có ổ đĩa bền (<code className="font-mono">DATA_DIR</code>).
              </div>
            </div>
          )}
          {children}
        </main>
        <FounderFooter />
      </div>

      {canUseAi && (
        <ApiKeyModal
          open={keyModalOpen}
          missingKeyNotice={keyModalMissingNotice}
          onClose={() => setKeyModalOpen(false)}
        />
      )}
    </div>
  );
};
