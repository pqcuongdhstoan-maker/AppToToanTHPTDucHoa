import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import type { ExamMediaItem, ExamTableData, McqOption, TrueFalseSubItem } from '../../types';
import { RichMathContent } from '../RichMathContent';

/**
 * Splits option text into segments so contiguous inline math formulas & short
 * mathematical tails (e.g. `=`, `+`, `−`, `+ C`, `dx`, `(`, `)`) stay grouped
 * without breaking mid-expression, while long prose wraps naturally and
 * intentional multi-line blocks (tables, block images, cases/matrices/$$) stay untouched.
 */
interface ExprPart {
  kind: 'block' | 'math_group' | 'text';
  raw: string;
}

const TOKEN_RE =
  /(\[\[media:[a-zA-Z0-9_-]+\]\]|\[\[table:[a-zA-Z0-9_-]+\]\]|\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+\$)/g;

const INTENTIONAL_MULTILINE_RE = /\\begin\{(cases|matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|aligned|align\*?|gathered|array)\}/;

function analyzeOptionContent(text: string, mediaMap?: Record<string, ExamMediaItem>): {
  hasBlockContent: boolean;
  isPureMathExpr: boolean;
  parts: ExprPart[];
} {
  const src = String(text || '');
  if (!src.trim()) return { hasBlockContent: false, isPureMathExpr: false, parts: [] };

  let hasBlockContent = src.includes('\n');
  const rawTokens: Array<{ type: 'text' | 'inline_math' | 'display_math' | 'media' | 'table'; value: string }> = [];
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(src)) !== null) {
    if (m.index > last) {
      rawTokens.push({ type: 'text', value: src.slice(last, m.index) });
    }
    const tok = m[0];
    if (tok.startsWith('[[media:')) {
      const occId = tok.slice(8, -2);
      const item = mediaMap?.[occId];
      if (!item || item.kind !== 'formula') hasBlockContent = true;
      rawTokens.push({ type: 'media', value: tok });
    } else if (tok.startsWith('[[table:')) {
      hasBlockContent = true;
      rawTokens.push({ type: 'table', value: tok });
    } else if (tok.startsWith('$$')) {
      hasBlockContent = true;
      rawTokens.push({ type: 'display_math', value: tok });
    } else {
      if (INTENTIONAL_MULTILINE_RE.test(tok)) hasBlockContent = true;
      rawTokens.push({ type: 'inline_math', value: tok });
    }
    last = m.index + tok.length;
  }
  if (last < src.length) {
    rawTokens.push({ type: 'text', value: src.slice(last) });
  }

  // Detect whether text outside math is short math glue ("+ C", "= 0", "hoặc" etc. NOT long Vietnamese prose)
  const outsideText = rawTokens
    .filter((t) => t.type === 'text')
    .map((t) => t.value)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const hasMath = rawTokens.some(
    (t) =>
      t.type === 'inline_math' ||
      (t.type === 'media' && mediaMap?.[t.value.slice(8, -2)]?.kind === 'formula'),
  );
  const wordCountOutside = outsideText
    ? outsideText.split(/\s+/).filter((w) => /[a-zA-ZÀ-ỹ]{2,}/.test(w) && !/^(dx|dt|du|dy|dz|sin|cos|tan|cot|log|ln|lim)$/i.test(w)).length
    : 0;

  const isPureMathExpr = !hasBlockContent && hasMath && wordCountOutside === 0 && outsideText.length <= 24;

  // Group contiguous inline math tokens + short connector text (e.g. `=`, `+`, `−`, `+ C`)
  const parts: ExprPart[] = [];
  if (hasBlockContent) {
    return { hasBlockContent: true, isPureMathExpr: false, parts: [{ kind: 'block', raw: src }] };
  }

  const isMathGlue = (s: string): boolean => {
    const trimmed = s.trim();
    if (!trimmed) return true;
    // Allow short operators, punctuation, "+ C", "- C", "dx", single letters/digits, parens
    return /^[=+\-−×·÷/.,;:()[\]{}0-9a-zA-Zπ°'′\s]+$/.test(trimmed) && trimmed.length <= 14 && !/\b[a-zA-Z]{3,}\b/.test(trimmed);
  };

  let i = 0;
  while (i < rawTokens.length) {
    const cur = rawTokens[i];
    const curIsInlineMath =
      cur.type === 'inline_math' ||
      (cur.type === 'media' && mediaMap?.[cur.value.slice(8, -2)]?.kind === 'formula');

    if (curIsInlineMath) {
      let grouped = cur.value;
      let j = i + 1;
      while (j < rawTokens.length) {
        const nxt = rawTokens[j];
        const nxtIsMath =
          nxt.type === 'inline_math' ||
          (nxt.type === 'media' && mediaMap?.[nxt.value.slice(8, -2)]?.kind === 'formula');
        if (nxtIsMath) {
          grouped += nxt.value;
          j++;
        } else if (nxt.type === 'text' && isMathGlue(nxt.value)) {
          // Include trailing "+ C" or operator connector when followed by math or end-of-option
          const after = rawTokens[j + 1];
          const afterIsMath =
            after &&
            (after.type === 'inline_math' ||
              (after.type === 'media' && mediaMap?.[after.value.slice(8, -2)]?.kind === 'formula'));
          const endsWithConstC = /[+\-−]\s*[A-Z]\s*[.,;]?$/.test(nxt.value.trim());
          if (afterIsMath || endsWithConstC || j === rawTokens.length - 1) {
            grouped += nxt.value;
            j++;
          } else {
            break;
          }
        } else {
          break;
        }
      }
      parts.push({ kind: 'math_group', raw: grouped });
      i = j;
    } else {
      parts.push({ kind: 'text', raw: cur.value });
      i++;
    }
  }

  return { hasBlockContent: false, isPureMathExpr, parts };
}

const InlineMathChunk: React.FC<{
  raw: string;
  mediaMap?: Record<string, ExamMediaItem>;
  tableMap?: Record<string, ExamTableData>;
}> = ({ raw, mediaMap, tableMap }) => {
  // Fast path: render single $...$ with KaTeX nowrap
  const trimmed = raw.trim();
  if (/^\$(?:\\.|[^$\n])+\$$/.test(trimmed)) {
    const tex = trimmed.slice(1, -1).trim();
    try {
      const html = katex.renderToString(tex, {
        displayMode: false,
        throwOnError: false,
        strict: false,
        trust: false,
      });
      return <span className="dhm-nowrap-math" dangerouslySetInnerHTML={{ __html: html }} />;
    } catch {
      return <span className="dhm-nowrap-math">{tex}</span>;
    }
  }
  return (
    <span className="dhm-nowrap-math">
      <RichMathContent text={raw} mediaMap={mediaMap} tableMap={tableMap} enableLightbox={false} />
    </span>
  );
};

export interface UnifiedMcqOptionsProps {
  questionId: string;
  options: McqOption[];
  selectedKey?: string;
  onSelect: (key: string) => void;
  mediaMap?: Record<string, ExamMediaItem>;
  tableMap?: Record<string, ExamTableData>;
  compact?: boolean;
  /** Keep existing student image lightbox working when options contain graphs/images. */
  enableLightbox?: boolean;
}

/**
 * Unified student exam-taking & "Xem như học sinh" MCQ A–D option grid.
 * - Unselected: pure #FFFFFF bg, light gray border, uniform pill.
 * - Selected: #EAF3FF bg, #3981DF ~2px border (no layout shift), #2563EB pill + top-right checkmark.
 * - Dynamically measures REAL rendered widths via ResizeObserver + document.fonts.ready -> 4 / 2 / 1 cols.
 * - Keeps single math expressions intact on one line with horizontal touch scroll + swipe guard.
 */
export const UnifiedMcqOptions: React.FC<UnifiedMcqOptionsProps> = ({
  questionId,
  options,
  selectedKey,
  onSelect,
  mediaMap,
  tableMap,
  compact = false,
  enableLightbox = true,
}) => {
  const gridRef = useRef<HTMLDivElement>(null);
  const measureRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const exprRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [cols, setCols] = useState<number>(compact ? 4 : 1);
  const [overflowFlags, setOverflowFlags] = useState<boolean[]>([]);

  // Swipe-vs-tap guard so horizontal scrolling a long formula never accidentally picks an option
  const pointerRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const analyzed = useMemo(
    () => options.map((opt) => analyzeOptionContent(opt.text, mediaMap)),
    [options, mediaMap],
  );

  const hasAnyBlock = analyzed.some((a) => a.hasBlockContent);
  const groupName = `dhm_mcq_${questionId}`;

  const computeCols = useCallback(() => {
    const grid = gridRef.current;
    if (!grid || compact) return;
    const containerW = grid.clientWidth;
    if (containerW <= 0) return;

    const firstLabel = grid.firstElementChild as HTMLElement | null;
    if (!firstLabel) return;
    const pill = firstLabel.querySelector('.dhm-pill') as HTMLElement | null;
    const pickStyle = getComputedStyle(firstLabel);
    const gridStyle = getComputedStyle(grid);
    const gap = parseFloat(gridStyle.columnGap) || 12;
    const fixedW =
      (pill ? pill.offsetWidth : 36) +
      (parseFloat(pickStyle.columnGap) || 12) +
      (parseFloat(pickStyle.paddingLeft) || 14) +
      (parseFloat(pickStyle.paddingRight) || 14) +
      (parseFloat(pickStyle.borderLeftWidth) || 1.5) +
      (parseFloat(pickStyle.borderRightWidth) || 1.5) +
      6;

    // Measure actual rendered width of each option's content (after KaTeX + fonts + images load)
    const maxExprW = measureRefs.current.reduce((max, el, idx) => {
      if (!el) return max;
      const w = el.scrollWidth || el.getBoundingClientRect().width || 0;
      // For prose or block graphs, reserve reasonable reading width so options never crush awkwardly
      if (analyzed[idx]?.hasBlockContent) {
        return Math.max(max, Math.max(w, 260));
      }
      return Math.max(max, w);
    }, 0);

    let nextCols = 1;
    if (hasAnyBlock) {
      // Block graph/table options: never force 4 tight columns; use 2 only if comfortably wide
      nextCols = options.length >= 2 && containerW >= 560 ? 2 : 1;
    } else {
      const candidates = options.length <= 4 ? [4, 2, 1] : [2, 1];
      for (const n of candidates) {
        if (n === 4 && options.length !== 4) continue;
        if (containerW >= (fixedW + maxExprW) * n + gap * (n - 1)) {
          nextCols = n;
          break;
        }
      }
    }

    setCols((prev) => (prev === nextCols ? prev : nextCols));

    // Update horizontal overflow scroll cue per option box
    const nextFlags = exprRefs.current.map((el) =>
      Boolean(el && el.scrollWidth > el.clientWidth + 2),
    );
    setOverflowFlags((prev) => {
      if (prev.length === nextFlags.length && prev.every((v, i) => v === nextFlags[i])) return prev;
      return nextFlags;
    });
  }, [analyzed, compact, hasAnyBlock, options.length]);

  useLayoutEffect(() => {
    computeCols();
  }, [computeCols, options, mediaMap]);

  useEffect(() => {
    if (compact) return;
    let rafId = 0;
    const schedule = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => computeCols());
    };

    const grid = gridRef.current;
    let ro: ResizeObserver | null = null;
    if (grid && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(schedule);
      ro.observe(grid);
    }
    window.addEventListener('resize', schedule);
    window.addEventListener('load', schedule);
    if (document.fonts && typeof document.fonts.ready?.then === 'function') {
      document.fonts.ready.then(schedule).catch(() => {});
    }
    // Re-check once after formula/image caches paint
    const t = window.setTimeout(schedule, 160);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.clearTimeout(t);
      ro?.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('load', schedule);
    };
  }, [compact, computeCols]);

  const normalizedSelected = (selectedKey || '').toUpperCase();

  return (
    <div
      ref={gridRef}
      role="radiogroup"
      aria-label="Các phương án trả lời"
      className={`dhm-opt-grid mt-3.5 ${compact ? 'is-compact' : ''}`}
      style={{ '--dhm-cols': compact ? 4 : cols } as React.CSSProperties}
    >
      {options.map((opt, idx) => {
        const isSelected = normalizedSelected === opt.key.toUpperCase();
        const info = analyzed[idx];
        const hasOverflow = Boolean(overflowFlags[idx]);

        return (
          <label
            key={opt.key}
            className={`dhm-pick ${isSelected ? 'is-selected' : ''}`}
            onPointerDown={(e) => {
              pointerRef.current = { x: e.clientX, y: e.clientY, moved: false };
            }}
            onPointerMove={(e) => {
              const st = pointerRef.current;
              if (st && (Math.abs(e.clientX - st.x) > 8 || Math.abs(e.clientY - st.y) > 8)) {
                st.moved = true;
              }
            }}
            onClick={(e) => {
              if (pointerRef.current?.moved) {
                e.preventDefault();
                e.stopPropagation();
                pointerRef.current = null;
                return;
              }
              pointerRef.current = null;
            }}
          >
            <input
              type="radio"
              className="dhm-pick-input"
              name={groupName}
              value={opt.key}
              checked={isSelected}
              aria-label={`Phương án ${opt.key}`}
              onChange={() => onSelect(opt.key)}
            />
            <span className="dhm-pill" aria-hidden="true">
              {opt.key}
            </span>

            {!compact && (
              <span className="dhm-expr-wrap">
                <span
                  ref={(el) => {
                    exprRefs.current[idx] = el;
                  }}
                  className={`dhm-expr ${
                    info.isPureMathExpr ? 'is-single-math' : info.hasBlockContent ? '' : 'is-prose'
                  } ${hasOverflow ? 'has-overflow-right' : ''}`}
                  onLoad={() => computeCols()}
                >
                  <span
                    ref={(el) => {
                      measureRefs.current[idx] = el;
                    }}
                    className={info.isPureMathExpr ? 'dhm-measure-inner' : 'block min-w-0'}
                  >
                    {!opt.text.trim() ? (
                      <span className="text-xs italic text-slate-400">(Phương án trống)</span>
                    ) : info.hasBlockContent ? (
                      <RichMathContent
                        text={opt.text}
                        mediaMap={mediaMap}
                        tableMap={tableMap}
                        enableLightbox={enableLightbox}
                      />
                    ) : (
                      info.parts.map((part, pIdx) =>
                        part.kind === 'math_group' ? (
                          <InlineMathChunk
                            key={pIdx}
                            raw={part.raw}
                            mediaMap={mediaMap}
                            tableMap={tableMap}
                          />
                        ) : (
                          <React.Fragment key={pIdx}>{part.raw}</React.Fragment>
                        ),
                      )
                    )}
                  </span>
                </span>
                {hasOverflow && (
                  <span className="dhm-expr-cue" aria-hidden="true">
                    ›
                  </span>
                )}
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
};

export interface UnifiedTrueFalseRowsProps {
  questionId: string;
  subItems: TrueFalseSubItem[];
  /** Strict boolean map: `true` = Đúng, `false` = Sai, `undefined` = chưa trả lời! */
  tfValue?: Partial<Record<'a' | 'b' | 'c' | 'd', boolean>>;
  onSelect: (subKey: 'a' | 'b' | 'c' | 'd', val: boolean) => void;
  mediaMap?: Record<string, ExamMediaItem>;
  tableMap?: Record<string, ExamTableData>;
  compact?: boolean;
  enableLightbox?: boolean;
}

const CheckIconSvg: React.FC = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M3.2 8.1l3.1 3.3 6.4-7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * Unified student exam-taking & "Xem như học sinh" Part II True/False rows.
 * - Both "Đúng" and "Sai" use IDENTICAL neutral selection styling: #EAF3FF bg, #3981DF border,
 *   #2563EB circle with white checkmark. ZERO green/red/X hints!
 * - Strictly separates `false` (Sai) from `undefined` (unanswered).
 * - Each statement a–d is an independent radiogroup bound to `questionId + sub.key`.
 */
export const UnifiedTrueFalseRows: React.FC<UnifiedTrueFalseRowsProps> = ({
  questionId,
  subItems,
  tfValue,
  onSelect,
  mediaMap,
  tableMap,
  compact = false,
  enableLightbox = true,
}) => {
  return (
    <div className="dhm-tf-list mt-3">
      {subItems.map((sub) => {
        const current = tfValue?.[sub.key];
        const isTrueSelected = current === true;
        const isFalseSelected = current === false;
        const radioName = `dhm_tf_${questionId}_${sub.key}`;

        return (
          <div key={sub.key} className="dhm-tf-row">
            <div className="dhm-tf-text">
              <span className="dhm-tf-key">{sub.key})</span>
              <div className="dhm-tf-body">
                {!compact ? (
                  <RichMathContent
                    text={sub.text}
                    mediaMap={mediaMap}
                    tableMap={tableMap}
                    enableLightbox={enableLightbox}
                  />
                ) : (
                  <span className="text-slate-600 text-sm">Ý {sub.key}</span>
                )}
              </div>
            </div>

            <div
              className="dhm-tf-choice"
              role="radiogroup"
              aria-label={`Chọn Đúng hoặc Sai cho ý ${sub.key}`}
            >
              <label className={`dhm-pick ${isTrueSelected ? 'is-selected' : ''}`}>
                <input
                  type="radio"
                  className="dhm-pick-input"
                  name={radioName}
                  value="true"
                  checked={isTrueSelected}
                  aria-label={`Ý ${sub.key} chọn Đúng`}
                  onChange={() => onSelect(sub.key, true)}
                />
                <span className="dhm-tf-dot" aria-hidden="true">
                  <CheckIconSvg />
                </span>
                <span>Đúng</span>
              </label>

              <label className={`dhm-pick ${isFalseSelected ? 'is-selected' : ''}`}>
                <input
                  type="radio"
                  className="dhm-pick-input"
                  name={radioName}
                  value="false"
                  checked={isFalseSelected}
                  aria-label={`Ý ${sub.key} chọn Sai`}
                  onChange={() => onSelect(sub.key, false)}
                />
                <span className="dhm-tf-dot" aria-hidden="true">
                  <CheckIconSvg />
                </span>
                <span>Sai</span>
              </label>
            </div>
          </div>
        );
      })}
    </div>
  );
};
