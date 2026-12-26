import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import type { GradeLevel } from '../../types';
import {
  filterValidLessonIdsForGrade,
  getKnttChaptersByGrade,
  getKnttLessonById,
  getKnttLessonsByGrade,
} from '../../lib/knttCatalog';

export interface KnttLessonPickerProps {
  /** Active grade (10 | 11 | 12), or null in filter mode ("Tất cả khối") */
  grade: GradeLevel | null;
  /** Optional grade setter used ONLY inside popup hint when grade === null in filter mode */
  onGradeSelectInsideMenu?: (grade: GradeLevel) => void;
  selectedLessonIds: string[];
  onSelectedLessonIdsChange: (nextIds: string[]) => void;
  /** Optional label above trigger button */
  label?: string;
  /** Filter mode tweaks trigger placeholder text & hides detail textarea */
  filterMode?: boolean;
  /** Show the optional "Phạm vi kiến thức chi tiết" field & "Bỏ giới hạn" button (AI modes) */
  showDetailInput?: boolean;
  detailValue?: string;
  onDetailChange?: (next: string) => void;
  detailPlaceholder?: string;
  /** Optional compact height to align smoothly inside dense toolbars */
  compact?: boolean;
  /** Optional callback for clearing both lessons & detail */
  onClearLimit?: () => void;
  /** Test / accessibility ID prefix */
  idPrefix?: string;
}

/**
 * Unified 2-Column Linked Chapter & Lesson Picker for SGK Toán KNTT (10, 11, 12).
 *
 * Strictly enforces:
 * - Single "Chương và bài học" trigger opening ONE linked 2-column menu (Chapters left, Lessons right).
 * - Never renders a separate quick-number input box or duplicate grade selector.
 * - Clicking/pressing Enter on a chapter switches the right pane ONLY (never auto-selects whole chapter).
 * - Preserves selections across chapters; supports "Chọn cả chương" / "Bỏ chọn chương", "Bỏ chọn bài", "Xong", Esc, outside click.
 * - Mobile keeps 2 columns side-by-side with compact Roman-numeral left pane & full chapter title banner on right.
 */
export const KnttLessonPicker: React.FC<KnttLessonPickerProps> = ({
  grade,
  onGradeSelectInsideMenu,
  selectedLessonIds,
  onSelectedLessonIdsChange,
  label,
  filterMode = false,
  showDetailInput = false,
  detailValue = '',
  onDetailChange,
  detailPlaceholder = 'Ví dụ: Chỉ lấy tiệm cận đứng và tiệm cận ngang, không lấy tiệm cận xiên.',
  compact = false,
  onClearLimit,
  idPrefix = 'kntt-scope',
}) => {
  const [open, setOpen] = useState(false);
  const [activeChapter, setActiveChapter] = useState<string>('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const chapterListRef = useRef<HTMLDivElement | null>(null);

  const validSelectedIds = useMemo(
    () => (grade ? filterValidLessonIdsForGrade(grade, selectedLessonIds) : []),
    [grade, selectedLessonIds],
  );
  const selectedSet = useMemo(() => new Set(validSelectedIds), [validSelectedIds]);

  const chapters = useMemo(() => (grade ? getKnttChaptersByGrade(grade) : []), [grade]);
  const allGradeLessons = useMemo(() => (grade ? getKnttLessonsByGrade(grade) : []), [grade]);

  // Keep activeChapter valid when grade or selected lessons change
  useEffect(() => {
    if (!grade || chapters.length === 0) {
      setActiveChapter('');
      return;
    }
    if (activeChapter && chapters.some((c) => c.chapter === activeChapter)) {
      return;
    }
    const firstPicked = allGradeLessons.find((l) => selectedSet.has(l.id));
    setActiveChapter(firstPicked?.chapter || chapters[0].chapter);
  }, [grade, chapters, allGradeLessons, activeChapter, selectedSet]);

  // Close on click outside or Escape
  useEffect(() => {
    if (!open) return;
    const onOutsideClick = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onOutsideClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeGroup = useMemo(
    () => chapters.find((c) => c.chapter === activeChapter) || chapters[0] || null,
    [chapters, activeChapter],
  );

  const pickedLessons = useMemo(
    () => validSelectedIds.map((id) => getKnttLessonById(id)).filter((l): l is NonNullable<typeof l> => Boolean(l)),
    [validSelectedIds],
  );

  const triggerText = useMemo(() => {
    if (!grade) return filterMode ? 'Tất cả chương và bài học' : 'Chọn khối lớp trước';
    if (pickedLessons.length === 0) {
      return filterMode ? 'Tất cả chương và bài học' : `Chọn chương và bài học (Toán ${grade} KNTT)`;
    }
    if (pickedLessons.length === 1) {
      const l = pickedLessons[0];
      return `Bài ${l.no}. ${l.title}`;
    }
    if (pickedLessons.length === 2) {
      return `Bài ${pickedLessons[0].no}, Bài ${pickedLessons[1].no} (${pickedLessons.length} bài)`;
    }
    return `Đã chọn ${pickedLessons.length} bài (Toán ${grade})`;
  }, [grade, filterMode, pickedLessons]);

  const toggleLesson = (lessonId: string) => {
    if (!grade) return;
    const next = new Set(validSelectedIds);
    if (next.has(lessonId)) next.delete(lessonId);
    else next.add(lessonId);
    const ordered = allGradeLessons.filter((l) => next.has(l.id)).map((l) => l.id);
    onSelectedLessonIdsChange(ordered);
  };

  const allInActiveSelected = Boolean(
    activeGroup && activeGroup.lessons.length > 0 && activeGroup.lessons.every((l) => selectedSet.has(l.id)),
  );

  const toggleWholeChapter = () => {
    if (!activeGroup || !grade) return;
    const next = new Set(validSelectedIds);
    for (const l of activeGroup.lessons) {
      if (allInActiveSelected) next.delete(l.id);
      else next.add(l.id);
    }
    const ordered = allGradeLessons.filter((l) => next.has(l.id)).map((l) => l.id);
    onSelectedLessonIdsChange(ordered);
  };

  const unpickAllLessons = () => {
    onSelectedLessonIdsChange([]);
  };

  const handleClearAllLimits = () => {
    onSelectedLessonIdsChange([]);
    onDetailChange?.('');
    onClearLimit?.();
  };

  const volumesPresent = useMemo(() => {
    const map: Array<{ volume: 1 | 2; items: typeof chapters }> = [];
    for (const vol of [1, 2] as const) {
      const items = chapters.filter((c) => c.volume === vol);
      if (items.length > 0) map.push({ volume: vol, items });
    }
    return map;
  }, [chapters]);

  return (
    <div ref={rootRef} className="relative min-w-0">
      {label !== undefined && label !== '' && (
        <span
          id={`${idPrefix}-label`}
          className="block text-xs font-bold text-slate-700 mb-1"
        >
          {label}
        </span>
      )}

      {/* Single Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        id={`${idPrefix}-trigger`}
        aria-expanded={open}
        aria-controls={`${idPrefix}-popup`}
        onClick={() => setOpen((v) => !v)}
        className={`w-full ${compact ? 'h-10' : 'h-11'} px-3 rounded-xl border bg-white text-left flex items-center justify-between gap-2 transition cursor-pointer ${
          open
            ? 'border-indigo-500 ring-2 ring-indigo-100'
            : pickedLessons.length > 0
              ? 'border-indigo-300 bg-indigo-50/20 hover:border-indigo-400'
              : 'border-slate-200 hover:border-indigo-300'
        }`}
      >
        <span
          className={`truncate text-sm ${
            pickedLessons.length > 0 ? 'font-bold text-indigo-950' : 'font-medium text-slate-700'
          }`}
        >
          {triggerText}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${open ? 'rotate-180 text-indigo-600' : ''}`}
        />
      </button>

      {/* Single Linked 2-Column Menu Panel */}
      {open && (
        <div
          id={`${idPrefix}-popup`}
          role="group"
          aria-label="Chọn chương và bài học"
          className="mt-2 rounded-2xl border border-indigo-200 bg-white shadow-xl overflow-hidden z-40"
        >
          {!grade ? (
            <div className="p-4 text-sm text-slate-600 space-y-2.5">
              <div>Chọn khối lớp để xem danh sách chương và bài học (SGK Kết nối tri thức):</div>
              <div className="flex flex-wrap gap-2">
                {([10, 11, 12] as GradeLevel[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => onGradeSelectInsideMenu?.(g)}
                    className="rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3.5 py-2 text-xs font-extrabold text-indigo-700 cursor-pointer"
                  >
                    Toán {g}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Linked 2-column panes (stays 2 columns even on mobile: 31% Roman left / 69% lessons right) */}
              <div className="grid grid-cols-[31%_69%] sm:grid-cols-[40%_60%] min-w-0">
                {/* Left Column: Chapters grouped by Tập 1 / Tập 2 */}
                <div className="bg-[#f4f7fe] border-r border-slate-200 min-w-0 flex flex-col">
                  <div className="min-h-[46px] px-2.5 sm:px-3.5 py-2 border-b border-slate-200/80 flex items-center justify-between gap-1">
                    <span className="text-xs font-extrabold text-slate-800">Chương</span>
                    <span className="hidden sm:inline text-[11px] font-semibold text-slate-500">
                      Toán {grade}
                    </span>
                  </div>
                  <div
                    ref={chapterListRef}
                    role="group"
                    aria-label="Chương"
                    className="overflow-y-auto max-h-[300px] p-1.5 space-y-1"
                  >
                    {volumesPresent.map((vg) => (
                      <div key={vg.volume} className="space-y-0.5">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 px-2 pt-1.5 pb-0.5 text-center sm:text-left">
                          Tập {vg.volume}
                        </div>
                        {vg.items.map((ch) => {
                          const isCurrent = ch.chapter === activeGroup?.chapter;
                          const pickedInCh = ch.lessons.filter((l) => selectedSet.has(l.id)).length;
                          const fullTitle = `Chương ${ch.chapter}. ${ch.chapterTitle}`;
                          return (
                            <button
                              key={`${ch.volume}-${ch.chapter}`}
                              type="button"
                              aria-pressed={isCurrent}
                              aria-label={fullTitle}
                              title={fullTitle}
                              onClick={() => setActiveChapter(ch.chapter)}
                              className={`w-full rounded-xl px-2 sm:px-2.5 py-2.5 min-h-[42px] flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 text-left transition cursor-pointer ${
                                isCurrent
                                  ? 'bg-indigo-100 text-indigo-800 font-bold shadow-[inset_3px_0_0_#405bd7]'
                                  : 'text-slate-700 hover:bg-indigo-50/70'
                              }`}
                            >
                              <span className="text-xs font-extrabold min-w-[22px] text-center sm:text-left text-indigo-700 shrink-0">
                                {ch.chapter}
                              </span>
                              <span className="hidden sm:inline flex-1 text-xs leading-snug break-words">
                                {ch.chapterTitle}
                              </span>
                              {pickedInCh > 0 && (
                                <span className="min-w-[18px] h-[18px] px-1 rounded-md bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                                  {pickedInCh}
                                </span>
                              )}
                              <ChevronRight className="hidden sm:block w-3.5 h-3.5 text-slate-400 shrink-0" />
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right Column: Lessons of active chapter */}
                <div className="bg-white min-w-0 flex flex-col">
                  <div className="min-h-[46px] px-2.5 sm:px-3.5 py-2 border-b border-slate-200/80 flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-800 truncate">
                      {activeGroup ? `Chương ${activeGroup.chapter}` : 'Bài học'}
                    </span>
                    {activeGroup && (
                      <button
                        type="button"
                        onClick={toggleWholeChapter}
                        className="text-[11px] sm:text-xs font-bold text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 rounded-lg px-2 py-1 whitespace-nowrap cursor-pointer shrink-0"
                      >
                        {allInActiveSelected ? 'Bỏ chọn chương' : 'Chọn cả chương'}
                      </button>
                    )}
                  </div>
                  <div
                    role="group"
                    aria-label={activeGroup ? `Bài học chương ${activeGroup.chapter}` : 'Bài học'}
                    className="overflow-y-auto max-h-[300px] p-1.5 sm:p-2 space-y-1"
                  >
                    {/* Full chapter title shown on mobile above lesson list */}
                    {activeGroup && (
                      <div className="sm:hidden px-2 py-1.5 rounded-lg bg-indigo-50/70 text-[11px] font-bold text-indigo-900 leading-snug">
                        Chương {activeGroup.chapter}. {activeGroup.chapterTitle}
                      </div>
                    )}
                    {activeGroup?.lessons.map((lesson) => {
                      const checked = selectedSet.has(lesson.id);
                      return (
                        <label
                          key={lesson.id}
                          className={`flex items-start gap-2.5 rounded-xl border px-2.5 py-2.5 text-xs sm:text-[13px] leading-snug cursor-pointer transition ${
                            checked
                              ? 'bg-emerald-50/80 border-emerald-300 text-teal-950'
                              : 'border-transparent hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleLesson(lesson.id)}
                            className="mt-0.5 w-4 h-4 accent-teal-600 shrink-0 cursor-pointer"
                          />
                          <span className="min-w-0 break-words">
                            <strong className="font-extrabold whitespace-nowrap">Bài {lesson.no}. </strong>
                            {lesson.title}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Footer Bar */}
              <div className="px-3 py-2.5 bg-slate-50/80 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600" aria-live="polite">
                  {pickedLessons.length > 0 ? `Đã chọn ${pickedLessons.length} bài` : 'Chưa chọn bài'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pickedLessons.length === 0}
                    onClick={unpickAllLessons}
                    className="text-xs font-bold text-indigo-600 hover:bg-indigo-50 disabled:opacity-40 rounded-lg px-2.5 py-1.5 cursor-pointer"
                  >
                    Bỏ chọn bài
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 text-xs font-extrabold cursor-pointer"
                  >
                    Xong
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Selected Lesson Chips with × Remove */}
      {pickedLessons.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {pickedLessons.map((lesson) => (
            <span
              key={lesson.id}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-xs font-semibold text-indigo-900 max-w-full"
            >
              <span className="truncate">
                <strong>Bài {lesson.no}.</strong> {lesson.title}
              </span>
              <button
                type="button"
                aria-label={`Bỏ Bài ${lesson.no}. ${lesson.title}`}
                onClick={() => toggleLesson(lesson.id)}
                className="p-0.5 rounded-md text-indigo-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Optional "Phạm vi kiến thức chi tiết" box (kept intact even if no lessons picked) */}
      {showDetailInput && !filterMode && (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-detail`}
              className="block text-xs font-bold text-slate-700"
            >
              Phạm vi kiến thức chi tiết
            </label>
            {(pickedLessons.length > 0 || detailValue.trim().length > 0) && (
              <button
                type="button"
                onClick={handleClearAllLimits}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer"
              >
                Bỏ giới hạn
              </button>
            )}
          </div>
          <textarea
            id={`${idPrefix}-detail`}
            rows={2}
            maxLength={1200}
            value={detailValue}
            onChange={(e) => onDetailChange?.(e.target.value)}
            placeholder={detailPlaceholder}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-800 resize-y min-h-[64px] focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </div>
      )}
    </div>
  );
};
