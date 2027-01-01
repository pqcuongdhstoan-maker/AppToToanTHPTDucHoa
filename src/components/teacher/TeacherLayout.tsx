import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react';
import { hasTeacherPermission, type AuthSession, type TeacherPermission } from '../../types';
import { apiFetch } from '../../lib/api';
import { ApiKeyHeaderButton, ApiKeyMobileLink, ApiKeyModal, OPEN_GEMINI_SETTINGS_EVENT } from '../ApiKeySettings';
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

const renderNavIcon = (item: NavItem, compact = false) => {
  const iconNode =
    item.id === 've_hinh' ? (
      <VeHinhNavIcon className={`${compact ? 'w-4 h-4' : 'w-[18px] h-[18px]'} text-[#cde89c]`} />
    ) : (
      <span className={compact ? 'text-base leading-none' : 'text-[17px] leading-none'}>{item.emoji}</span>
    );
  return (
    <i className="glyph3d shrink-0" data-icon3d="glyph" aria-hidden="true">
      <span className="layer3d rim3d rear3d">{iconNode}</span>
      <span className="layer3d rim3d mid3d">{iconNode}</span>
      <span className="layer3d rim3d edge3d">{iconNode}</span>
      <span className="layer3d front3d">{iconNode}</span>
    </i>
  );
};

export const TeacherLayout: React.FC<TeacherLayoutProps> = ({
  session,
  activeTab,
  onSelectTab,
  onLogout,
  children,
}) => {
  const [allMenuOpen, setAllMenuOpen] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyModalMissingNotice, setKeyModalMissingNotice] = useState(false);
  const [ephemeralStorage, setEphemeralStorage] = useState(false);

  const stripRef = useRef<HTMLDivElement | null>(null);
  const allMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const allButtonRef = useRef<HTMLButtonElement | null>(null);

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

  const updateScrollArrows = useCallback(() => {
    const el = stripRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(el.scrollLeft < maxScroll - 1);
  }, []);

  const revealElementInStrip = useCallback((target: HTMLElement | null) => {
    const strip = stripRef.current;
    if (!strip || !target) return;
    const sRect = strip.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    if (tRect.left < sRect.left - 0.5) {
      strip.scrollLeft += tRect.left - sRect.left - 6;
    } else if (tRect.right > sRect.right + 0.5) {
      strip.scrollLeft += tRect.right - sRect.right + 6;
    }
    updateScrollArrows();
  }, [updateScrollArrows]);

  const measureOverflow = useCallback(() => {
    const el = stripRef.current;
    if (!el) return;
    const overflow = el.scrollWidth > el.clientWidth + 1;
    setHasOverflow(overflow);
    if (!overflow) {
      setAllMenuOpen(false);
    }
    updateScrollArrows();
    const current =
      el.querySelector<HTMLElement>('[aria-current="page"]') ||
      (document.activeElement instanceof HTMLElement && el.contains(document.activeElement)
        ? document.activeElement
        : null);
    if (current) revealElementInStrip(current);
  }, [revealElementInStrip, updateScrollArrows]);

  useEffect(() => {
    measureOverflow();
    const onResize = () => measureOverflow();
    window.addEventListener('resize', onResize);
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(measureOverflow).catch(() => {});
    }
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && stripRef.current) {
      ro = new ResizeObserver(measureOverflow);
      ro.observe(stripRef.current);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [measureOverflow, visibleNavItems.length]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const activeEl = strip.querySelector<HTMLElement>('[aria-current="page"]');
    if (activeEl) revealElementInStrip(activeEl);
  }, [activeTab, revealElementInStrip]);

  useEffect(() => {
    if (!allMenuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (allMenuWrapRef.current && !allMenuWrapRef.current.contains(e.target as Node)) {
        setAllMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAllMenuOpen(false);
        allButtonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [allMenuOpen]);

  const scrollStripStep = (dir: -1 | 1) => {
    const strip = stripRef.current;
    if (!strip) return;
    const sRect = strip.getBoundingClientRect();
    const children = Array.from(strip.children) as HTMLElement[];
    const candidate =
      dir > 0
        ? children.find((c) => c.getBoundingClientRect().right > sRect.right + 1)
        : [...children].reverse().find((c) => c.getBoundingClientRect().left < sRect.left - 1);
    if (!candidate) return;
    const cRect = candidate.getBoundingClientRect();
    strip.scrollLeft += dir > 0 ? cRect.left - sRect.left - 4 : cRect.right - sRect.right + 4;
    updateScrollArrows();
  };

  const handleNavKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number, inGrid = false) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const count = visibleNavItems.length;
    const nextIdx =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? count - 1
          : (idx + (e.key === 'ArrowRight' ? 1 : -1) + count) % count;
    const container = inGrid
      ? allMenuWrapRef.current?.querySelector<HTMLElement>('#nav-all-list')
      : stripRef.current;
    const btns = container?.querySelectorAll<HTMLButtonElement>('button[data-nav-btn="true"]');
    const target = btns?.[nextIdx];
    if (target) {
      target.focus({ preventScroll: true });
      if (!inGrid) revealElementInStrip(target);
      else target.scrollIntoView({ block: 'nearest' });
    }
  };

  const handleSelectNav = (tab: TeacherTab) => {
    onSelectTab(tab);
    setAllMenuOpen(false);
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#f3f6f1] text-[#16261b]">
      {/* Thin moss-olive top accent bar */}
      <div className="rainbow-top-bar h-1 w-full no-print" />

      {/* Row 1: White Brand Header (scrolls naturally) */}
      <header className="w-full bg-white border-b border-[#dce5d8] no-print">
        <div className="max-w-[1520px] w-full mx-auto px-2.5 sm:px-5 lg:px-6 min-h-[60px] sm:min-h-[68px] py-2 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-1.5 sm:gap-3.5 min-w-0 shrink" data-icon3d-host="true">
            <div
              data-icon3d="box"
              className="brand-icon-gradient w-9 h-9 sm:w-12 sm:h-12 rounded-[12px] sm:rounded-[14px] shadow-md shadow-[#1d3a27]/20 flex items-center justify-center shrink-0"
            >
              <span className="text-white text-xl sm:text-[26px] font-semibold leading-none">∑</span>
            </div>
            <div className="min-w-0 hidden min-[380px]:block">
              <div className="font-extrabold text-[12px] sm:text-[15px] lg:text-base tracking-tight leading-snug text-[#16261b] truncate">
                <span className="hidden sm:inline">HỆ THỐNG QUẢN LÝ LỚP HỌC &amp; ÔN LUYỆN TOÁN THPT</span>
                <span className="sm:hidden">Toán THPT Đức Hòa</span>
              </div>
              <div className="hidden sm:block text-[11px] font-semibold text-[#546858] tracking-wide mt-0.5">
                TOÁN THPT · LỚP 10 · 11 · 12
                <span className="mx-1.5 text-[#b6c4b0]">·</span>
                <span className="font-extrabold text-[#4d6b2d]">
                  {isAdmin ? 'Quản trị viên' : 'Giáo viên'}
                  {session.mode === 'demo' ? ' (Dùng thử)' : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {canUseAi && <ApiKeyHeaderButton onClick={() => openKeyModal(false)} />}
            <span className="hidden xl:inline text-sm font-semibold text-[#3f5243]">
              {session.displayName}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="rounded-xl bg-[#eef3eb] hover:bg-[#e1e9dc] border border-[#d0dccb] px-2.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-extrabold text-[#1f3326] transition cursor-pointer whitespace-nowrap shrink-0"
            >
              Đăng xuất
            </button>
          </div>
        </div>
        {canUseAi && (
          <div className="sm:hidden border-t border-[#eef3eb] px-2.5 py-1 flex justify-end">
            <ApiKeyMobileLink />
          </div>
        )}
      </header>

      {/* Row 2: Sticky Full-Width Dark Moss Green Horizontal Navigation Bar */}
      <nav
        aria-label="Điều hướng chính"
        className="topnav-moss-gradient sticky top-0 z-30 w-full shadow-[0_4px_12px_rgba(16,35,23,0.16)] text-white no-print"
      >
        <div className="max-w-[1520px] w-full mx-auto px-1.5 sm:px-4 lg:px-6 py-1.5 relative flex items-center gap-1">
          {hasOverflow && (
            <button
              type="button"
              onClick={() => scrollStripStep(-1)}
              disabled={!canScrollLeft}
              aria-label="Cuộn menu sang trái"
              className="min-w-[32px] h-[44px] flex items-center justify-center rounded-xl text-[#e2f0e4] hover:bg-white/10 disabled:opacity-30 cursor-pointer shrink-0 transition"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          <div
            ref={stripRef}
            onScroll={updateScrollArrows}
            onFocus={(e) => {
              if (e.target instanceof HTMLElement && e.target.dataset.navBtn === 'true') {
                revealElementInStrip(e.target);
              }
            }}
            className="flex-1 min-w-0 flex items-center justify-between gap-0.5 sm:gap-1 overflow-x-auto overflow-y-hidden no-scrollbar overscroll-x-contain"
          >
            {visibleNavItems.map((item, idx) => {
              const isActive = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-nav-btn="true"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleSelectNav(item.id)}
                  onKeyDown={(e) => handleNavKeyDown(e, idx, false)}
                  className={`relative shrink-0 h-[46px] lg:h-[54px] min-[1420px]:h-[48px] px-2.5 lg:px-2 min-[1280px]:px-3 min-[1420px]:px-3.5 py-1.5 rounded-xl flex items-center lg:flex-col min-[1420px]:flex-row justify-center gap-1.5 lg:gap-1 min-[1420px]:gap-2 text-[13px] lg:text-[11.5px] min-[1280px]:text-[12.5px] min-[1420px]:text-[13.5px] font-bold leading-tight tracking-[-0.01em] whitespace-nowrap transition cursor-pointer focus-visible:outline-2 focus-visible:outline-[#b7e49e] focus-visible:outline-offset-[-2px] ${
                    isActive
                      ? 'nav-active-gradient text-white shadow-sm ring-1 ring-white/20'
                      : 'text-[#edf5ee] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {renderNavIcon(item)}
                  <span>{item.label}</span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-full bg-[#c6e38a]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {hasOverflow && (
            <>
              <button
                type="button"
                onClick={() => scrollStripStep(1)}
                disabled={!canScrollRight}
                aria-label="Cuộn menu sang phải"
                className="min-w-[34px] h-[44px] flex items-center justify-center rounded-xl text-[#e2f0e4] hover:bg-white/10 disabled:opacity-30 cursor-pointer shrink-0 transition"
              >
                <ChevronRight className="w-5 h-5" />
              </button>

              <div ref={allMenuWrapRef} className="relative shrink-0">
                <button
                  ref={allButtonRef}
                  type="button"
                  aria-expanded={allMenuOpen}
                  aria-controls="nav-all-list"
                  aria-label="Tất cả các mục"
                  onClick={() => setAllMenuOpen((v) => !v)}
                  className={`min-h-[44px] px-2.5 sm:px-3 py-1.5 rounded-xl border flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[11px] sm:text-xs font-bold text-white cursor-pointer transition whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#b7e49e] focus-visible:outline-offset-[-2px] ${
                    allMenuOpen
                      ? 'bg-[#4f6b29] border-[#c6e38a]/60'
                      : 'bg-white/10 hover:bg-white/15 border-white/20'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4 shrink-0" />
                  <span>Tất cả</span>
                </button>

                {allMenuOpen && (
                  <div
                    id="nav-all-list"
                    className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(430px,calc(100vw-20px))] max-h-[65dvh] overflow-y-auto rounded-2xl bg-white border border-[#d5e0d0] shadow-[0_14px_45px_rgba(22,43,31,0.24)] p-2 grid grid-cols-1 sm:grid-cols-2 gap-1"
                  >
                    {visibleNavItems.map((item, idx) => {
                      const isActive = item.id === activeTab;
                      return (
                        <button
                          key={`all_${item.id}`}
                          type="button"
                          data-nav-btn="true"
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => handleSelectNav(item.id)}
                          onKeyDown={(e) => handleNavKeyDown(e, idx, true)}
                          className={`min-h-[44px] px-3 py-2 rounded-xl flex items-center gap-2.5 text-left text-sm font-bold transition cursor-pointer focus-visible:outline-2 focus-visible:outline-[#4d6b2d] focus-visible:outline-offset-[-2px] ${
                            isActive
                              ? 'bg-[#eaf2e2] text-[#354f1d]'
                              : 'text-[#1e3124] hover:bg-[#f2f6ef]'
                          }`}
                        >
                          {renderNavIcon(item, true)}
                          <span className="leading-snug">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </nav>

      {/* Main Content Viewport (reclaims 100% width!) */}
      <main className="flex-1 max-w-[1520px] w-full mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-7">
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
