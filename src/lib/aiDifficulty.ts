import type { DifficultyLevel, Question } from '../types';

export const ALL_DIFFICULTY_VALUE = 'Tất cả các mức độ' as const;

export type AiDifficultyLevel = typeof ALL_DIFFICULTY_VALUE | DifficultyLevel;

export const BASE_DIFFICULTY_ORDER: readonly DifficultyLevel[] = [
  'Nhận biết',
  'Thông hiểu',
  'Vận dụng',
  'Vận dụng cao',
];

export const AI_DIFFICULTY_LEVELS: readonly AiDifficultyLevel[] = [
  ALL_DIFFICULTY_VALUE,
  ...BASE_DIFFICULTY_ORDER,
];

export function isAllDifficulty(val: unknown): val is typeof ALL_DIFFICULTY_VALUE {
  return String(val ?? '').trim() === ALL_DIFFICULTY_VALUE;
}

export function sanitizeAiDifficulty(
  val: unknown,
  fallback: AiDifficultyLevel = 'Thông hiểu',
): AiDifficultyLevel {
  const s = String(val ?? '').trim();
  if (s === ALL_DIFFICULTY_VALUE) return ALL_DIFFICULTY_VALUE;
  if ((BASE_DIFFICULTY_ORDER as readonly string[]).includes(s)) {
    return s as DifficultyLevel;
  }
  return fallback;
}

export function normalizeQuestionDifficulty(
  val: unknown,
  fallback: DifficultyLevel = 'Thông hiểu',
): DifficultyLevel {
  const s = String(val ?? '').trim();
  if ((BASE_DIFFICULTY_ORDER as readonly string[]).includes(s)) {
    return s as DifficultyLevel;
  }
  return fallback;
}

export interface DifficultyAllocation {
  mode: 'all' | 'single';
  selected: AiDifficultyLevel;
  totalQuestions: number;
  counts: Record<DifficultyLevel, number>;
  source: 'even' | 'explicit_counts' | 'explicit_ratios' | 'manual_inputs' | 'single';
  warnings: string[];
  conflicts: string[];
  missingLevels: DifficultyLevel[];
}

function emptyCounts(): Record<DifficultyLevel, number> {
  return {
    'Nhận biết': 0,
    'Thông hiểu': 0,
    'Vận dụng': 0,
    'Vận dụng cao': 0,
  };
}

function foldVi(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits `total` evenly across the 4 levels with remainder distributed
 * strictly in order: Nhận biết -> Thông hiểu -> Vận dụng -> Vận dụng cao.
 * Example: 10 -> { NB: 3, TH: 3, VD: 2, VDC: 2 }.
 */
export function splitEvenlyAcrossLevels(total: number): Record<DifficultyLevel, number> {
  const n = Math.max(0, Math.floor(total));
  const counts = emptyCounts();
  const base = Math.floor(n / 4);
  const rem = n % 4;
  BASE_DIFFICULTY_ORDER.forEach((lvl, idx) => {
    counts[lvl] = base + (idx < rem ? 1 : 0);
  });
  return counts;
}

/**
 * Largest-remainder rounding so integer counts always sum strictly to `total`.
 */
function distributeByRatios(total: number, weights: Record<DifficultyLevel, number>): Record<DifficultyLevel, number> {
  const n = Math.max(0, Math.floor(total));
  const counts = emptyCounts();
  const sumW = BASE_DIFFICULTY_ORDER.reduce((s, lvl) => s + Math.max(0, weights[lvl] || 0), 0);
  if (n === 0 || sumW <= 0) return counts;

  const exact = BASE_DIFFICULTY_ORDER.map((lvl, idx) => {
    const raw = (n * Math.max(0, weights[lvl] || 0)) / sumW;
    const fl = Math.floor(raw);
    return { lvl, idx, fl, rem: raw - fl };
  });

  let assigned = 0;
  for (const row of exact) {
    counts[row.lvl] = row.fl;
    assigned += row.fl;
  }
  const left = n - assigned;
  const orderByRem = [...exact].sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.idx - b.idx));
  for (let i = 0; i < left; i++) {
    counts[orderByRem[i].lvl] += 1;
  }
  return counts;
}

interface ParsedExplicitSpec {
  explicitCounts: Partial<Record<DifficultyLevel, number>>;
  explicitPercents: Partial<Record<DifficultyLevel, number>>;
  ratioTuple: number[] | null;
}

function parseExplicitDifficultySpec(text: string): ParsedExplicitSpec {
  const folded = foldVi(text);
  const explicitCounts: Partial<Record<DifficultyLevel, number>> = {};
  const explicitPercents: Partial<Record<DifficultyLevel, number>> = {};
  let ratioTuple: number[] | null = null;

  if (!folded) return { explicitCounts, explicitPercents, ratioTuple };

  // Mask matched spans so "van dung cao" is never double-matched as "van dung".
  let work = folded;

  const levelPatterns: Array<{ lvl: DifficultyLevel; reStr: string }> = [
    { lvl: 'Vận dụng cao', reStr: '(?:van\\s+dung\\s+cao|\\bvdc\\b)' },
    { lvl: 'Nhận biết', reStr: '(?:nhan\\s+biet|\\bnb\\b)' },
    { lvl: 'Thông hiểu', reStr: '(?:thong\\s+hieu|\\bth\\b)' },
    { lvl: 'Vận dụng', reStr: '(?:van\\s+dung|\\bvd\\b)' },
  ];

  // 1. Percentages: "40% nhận biết" or "nhận biết 40%" / "nb: 30%"
  for (const { lvl, reStr } of levelPatterns) {
    const beforeRe = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*%\\s*(?:cau\\s*)?${reStr}`, 'i');
    const afterRe = new RegExp(`${reStr}\\s*(?:\\(\\s*)?[:=\\-]?\\s*(\\d+(?:[.,]\\d+)?)\\s*%`, 'i');
    const mBefore = work.match(beforeRe);
    const mAfter = !mBefore ? work.match(afterRe) : null;
    const hit = mBefore || mAfter;
    if (hit) {
      const val = Number(String(hit[1]).replace(',', '.'));
      if (Number.isFinite(val) && val >= 0) {
        explicitPercents[lvl] = val;
        work = work.replace(hit[0], ' '.repeat(hit[0].length));
      }
    }
  }

  // 2. Counts: "3 câu nhận biết", "3 nhận biết", "nhận biết: 3 câu", "nb 3"
  for (const { lvl, reStr } of levelPatterns) {
    if (explicitPercents[lvl] !== undefined) continue;
    const beforeRe = new RegExp(`(\\d+)\\s*(?:cau\\s+)?${reStr}`, 'i');
    const afterRe = new RegExp(`${reStr}\\s*[:=\\-]?\\s*(\\d+)\\s*(?:cau\\b)?`, 'i');
    const mBefore = work.match(beforeRe);
    const mAfter = !mBefore ? work.match(afterRe) : null;
    const hit = mBefore || mAfter;
    if (hit) {
      const val = Number(hit[1]);
      if (Number.isInteger(val) && val >= 0 && val <= 500) {
        explicitCounts[lvl] = val;
        work = work.replace(hit[0], ' '.repeat(hit[0].length));
      }
    }
  }

  // 3. Ratio tuple: "tỉ lệ 4:3:2:1", "tỉ lệ 40-30-20-10", "phân bổ 3, 3, 2, 2"
  const tupleMatch = folded.match(
    /(?:ti\s*le|phan\s*bo|co\s*cau|muc\s*do)\D{0,24}(\d+(?:[.,]\d+)?)\s*[:/\-–,]\s*(\d+(?:[.,]\d+)?)\s*[:/\-–,]\s*(\d+(?:[.,]\d+)?)\s*[:/\-–,]\s*(\d+(?:[.,]\d+)?)/i,
  );
  if (tupleMatch) {
    const vals = [tupleMatch[1], tupleMatch[2], tupleMatch[3], tupleMatch[4]].map((x) =>
      Number(x.replace(',', '.')),
    );
    if (vals.every((v) => Number.isFinite(v) && v >= 0) && vals.some((v) => v > 0)) {
      ratioTuple = vals;
    }
  }

  return { explicitCounts, explicitPercents, ratioTuple };
}

export function sanitizeManualDifficultyCounts(
  raw: unknown,
): Record<DifficultyLevel, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const hasAny = BASE_DIFFICULTY_ORDER.some((lvl) => obj[lvl] !== undefined && obj[lvl] !== null && obj[lvl] !== '');
  if (!hasAny) return undefined;
  const out = emptyCounts();
  for (const lvl of BASE_DIFFICULTY_ORDER) {
    const val = Number(obj[lvl]);
    out[lvl] = Number.isFinite(val) ? Math.max(0, Math.min(500, Math.floor(val))) : 0;
  }
  return out;
}

/**
 * Computes exact per-level allocation across the 4 real difficulty levels.
 * NEVER changes totalQuestions and NEVER treats "Tất cả các mức độ" as a 5th level.
 */
export function computeDifficultyAllocation(
  totalQuestions: number,
  selected: AiDifficultyLevel,
  instructionText = '',
  manualCounts?: Partial<Record<DifficultyLevel, number>> | null,
): DifficultyAllocation {
  const n = Math.max(0, Math.floor(Number(totalQuestions) || 0));
  const warnings: string[] = [];
  const conflicts: string[] = [];

  if (!isAllDifficulty(selected)) {
    const singleLvl = normalizeQuestionDifficulty(selected, 'Thông hiểu');
    const counts = emptyCounts();
    counts[singleLvl] = n;
    return {
      mode: 'single',
      selected: singleLvl,
      totalQuestions: n,
      counts,
      source: 'single',
      warnings,
      conflicts,
      missingLevels: BASE_DIFFICULTY_ORDER.filter((l) => counts[l] === 0),
    };
  }

  // Teacher manually entered per-level counts in the UI boxes (highest priority!)
  const sanitizedManual = sanitizeManualDifficultyCounts(manualCounts);
  if (sanitizedManual) {
    const manualSum = BASE_DIFFICULTY_ORDER.reduce((s, lvl) => s + sanitizedManual[lvl], 0);
    if (manualSum !== n) {
      conflicts.push(
        `Tổng số câu thầy nhập thủ công (${manualSum} câu) chưa khớp tổng số câu cấu hình (${n} câu). Vui lòng điều chỉnh để tổng bằng ${n} câu (hệ thống không tự đổi tổng số câu hay thang điểm).`,
      );
    }
    const missingLevels = BASE_DIFFICULTY_ORDER.filter((l) => sanitizedManual[l] === 0);
    if (manualSum === n && n > 0 && missingLevels.length > 0) {
      warnings.push(
        `Mức chưa có câu theo số thầy nhập: ${missingLevels.join(', ')}.`,
      );
    }
    return {
      mode: 'all',
      selected: ALL_DIFFICULTY_VALUE,
      totalQuestions: n,
      counts: sanitizedManual,
      source: 'manual_inputs',
      warnings,
      conflicts,
      missingLevels,
    };
  }

  const { explicitCounts, explicitPercents, ratioTuple } = parseExplicitDifficultySpec(instructionText);
  const countKeys = Object.keys(explicitCounts) as DifficultyLevel[];
  const pctKeys = Object.keys(explicitPercents) as DifficultyLevel[];

  let counts = splitEvenlyAcrossLevels(n);
  let source: DifficultyAllocation['source'] = 'even';

  if (countKeys.length > 0 && pctKeys.length > 0) {
    conflicts.push(
      'Chỉ dẫn đang ghi lẫn cả số câu lẫn tỉ lệ % theo mức độ. Hãy thống nhất một cách ghi (hoặc số câu cụ thể, hoặc tỉ lệ %) để tránh mâu thuẫn.',
    );
  }

  if (countKeys.length > 0) {
    source = 'explicit_counts';
    const specifiedSum = countKeys.reduce((s, k) => s + (explicitCounts[k] || 0), 0);
    const unspecified = BASE_DIFFICULTY_ORDER.filter((k) => explicitCounts[k] === undefined);

    if (specifiedSum > n) {
      conflicts.push(
        `Tổng số câu theo mức độ giáo viên ghi (${specifiedSum} câu) vượt quá tổng số câu cấu hình (${n} câu). Vui lòng điều chỉnh số câu trong mô tả hoặc cơ cấu phần (hệ thống không tự đổi tổng số câu hay thang điểm).`,
      );
      counts = splitEvenlyAcrossLevels(n);
      source = 'even';
    } else if (unspecified.length === 0 && specifiedSum !== n) {
      conflicts.push(
        `Tổng số câu theo mức độ giáo viên ghi (${specifiedSum} câu) chưa khớp tổng số câu cấu hình (${n} câu). Vui lòng điều chỉnh lại cho khớp.`,
      );
      counts = splitEvenlyAcrossLevels(n);
      source = 'even';
    } else {
      const next = emptyCounts();
      for (const k of countKeys) next[k] = explicitCounts[k] || 0;
      const remaining = n - specifiedSum;
      if (remaining > 0 && unspecified.length > 0) {
        const base = Math.floor(remaining / unspecified.length);
        const rem = remaining % unspecified.length;
        unspecified.forEach((k, idx) => {
          next[k] = base + (idx < rem ? 1 : 0);
        });
      }
      counts = next;
    }
  } else if (pctKeys.length > 0) {
    const pctSum = pctKeys.reduce((s, k) => s + (explicitPercents[k] || 0), 0);
    if (pctSum > 100.5 || (pctKeys.length === 4 && Math.abs(pctSum - 100) > 0.5)) {
      conflicts.push(
        `Tổng tỉ lệ % mức độ giáo viên ghi là ${Math.round(pctSum * 10) / 10}%, không bằng 100%. Vui lòng điều chỉnh lại tỉ lệ.`,
      );
    } else {
      const weights = emptyCounts();
      const unspecified = BASE_DIFFICULTY_ORDER.filter((k) => explicitPercents[k] === undefined);
      for (const k of pctKeys) weights[k] = explicitPercents[k] || 0;
      const remPct = Math.max(0, 100 - pctSum);
      if (remPct > 0 && unspecified.length > 0) {
        for (const k of unspecified) weights[k] = remPct / unspecified.length;
      }
      counts = distributeByRatios(n, weights);
      source = 'explicit_ratios';
    }
  } else if (ratioTuple) {
    const sumT = ratioTuple.reduce((s, v) => s + v, 0);
    const looksLikeCounts =
      ratioTuple.every((v) => Number.isInteger(v)) &&
      sumT === n &&
      Math.max(...ratioTuple) <= n;
    if (looksLikeCounts) {
      const next = emptyCounts();
      BASE_DIFFICULTY_ORDER.forEach((lvl, idx) => {
        next[lvl] = ratioTuple[idx];
      });
      counts = next;
      source = 'explicit_counts';
    } else {
      const weights = emptyCounts();
      BASE_DIFFICULTY_ORDER.forEach((lvl, idx) => {
        weights[lvl] = ratioTuple[idx];
      });
      counts = distributeByRatios(n, weights);
      source = 'explicit_ratios';
    }
  }

  const missingLevels = BASE_DIFFICULTY_ORDER.filter((l) => counts[l] === 0);
  if (n > 0 && n < 4) {
    warnings.push(
      `Đề chỉ có ${n} câu nên chưa thể đủ cả 4 mức độ (Nhận biết, Thông hiểu, Vận dụng, Vận dụng cao). Hệ thống sẽ phân bổ trên ${n} mức khác nhau: ${BASE_DIFFICULTY_ORDER.filter((l) => counts[l] > 0).join(', ')}.`,
    );
  } else if (n >= 4 && source === 'even' && missingLevels.length > 0) {
    warnings.push(`Chưa phân bổ đủ mức độ: ${missingLevels.join(', ')}.`);
  }

  return {
    mode: 'all',
    selected: ALL_DIFFICULTY_VALUE,
    totalQuestions: n,
    counts,
    source,
    warnings,
    conflicts,
    missingLevels,
  };
}

export function formatAllocationSummary(counts: Record<DifficultyLevel, number>): string {
  return BASE_DIFFICULTY_ORDER.map((l) => `${l}: ${counts[l]}`).join(' · ');
}

export function buildDifficultyPromptInstruction(
  alloc: DifficultyAllocation,
  partCounts?: { mcq: number; true_false: number; short_answer: number; essay: number },
): string {
  if (alloc.mode === 'single') {
    return `- Mức độ chung: ${alloc.selected} (gán đúng mức "${alloc.selected}" cho từng câu hỏi).`;
  }

  const lines: string[] = [
    `- Mức độ chung: ${ALL_DIFFICULTY_VALUE} (PHỐI HỢP 4 MỨC TRONG CÙNG 01 ĐỀ — KHÔNG coi "${ALL_DIFFICULTY_VALUE}" là mức thứ 5, KHÔNG nhân tổng số câu lên 4 lần!).`,
    `  + Mỗi câu hỏi BẮT BUỘC có trường "difficulty" thuộc ĐÚNG MỘT trong 4 giá trị: "Nhận biết", "Thông hiểu", "Vận dụng", "Vận dụng cao".`,
  ];

  if (alloc.totalQuestions > 0) {
    const srcNote = alloc.source === 'manual_inputs' ? ' (theo số câu giáo viên nhập thủ công — bắt buộc bám đúng)' : '';
    lines.push(
      `  + Mục tiêu phân bổ cho TOÀN ĐỀ (${alloc.totalQuestions} câu)${srcNote}: ${formatAllocationSummary(alloc.counts)}.`,
    );
  } else {
    lines.push(
      `  + Chia đều nhất có thể cho cả 4 mức độ theo thứ tự phần dư Nhận biết → Thông hiểu → Vận dụng → Vận dụng cao (nếu giáo viên không nêu tỉ lệ riêng).`,
    );
  }

  if (partCounts) {
    const activeParts = [
      partCounts.mcq > 0 ? `Phần I=${partCounts.mcq}` : '',
      partCounts.true_false > 0 ? `Phần II=${partCounts.true_false}` : '',
      partCounts.short_answer > 0 ? `Phần III=${partCounts.short_answer}` : '',
      partCounts.essay > 0 ? `Phần IV=${partCounts.essay}` : '',
    ].filter(Boolean);
    if (activeParts.length > 0) {
      lines.push(
        `  + Tôn trọng đồng thời số câu từng phần (${activeParts.join(', ')}), phạm vi bài học, thời lượng và thang điểm; bố trí câu dễ hơn ở đầu mỗi phần và tăng dần độ khó.`,
      );
    }
  }

  lines.push(
    `  + Đánh giá mức độ theo ĐÚNG YÊU CẦU TƯ DUY của bài toán (Nhận biết: nhắc lại/nhận diện trực tiếp; Thông hiểu: áp dụng 1 bước/biến đổi quen thuộc; Vận dụng: phối hợp nhiều bước/bài toán gắn thực tiễn; Vận dụng cao: tư duy tổng hợp/biện luận/tối ưu khó). Tuyệt đối KHÔNG gắn nhãn giả cho đủ số lượng.`,
  );

  for (const w of alloc.warnings) {
    lines.push(`  + Lưu ý: ${w}`);
  }
  return lines.join('\n');
}

/**
 * Classifies existing source questions WITHOUT mutating them,
 * for reporting actual distribution & missing levels in Mode B keep_original.
 */
export function summarizeQuestionDifficultyDistribution(questions: Question[]): {
  counts: Record<DifficultyLevel, number>;
  missingLevels: DifficultyLevel[];
  estimatedCount: number;
} {
  const counts = emptyCounts();
  let estimatedCount = 0;

  for (const q of questions || []) {
    if (q.difficulty && (BASE_DIFFICULTY_ORDER as readonly string[]).includes(q.difficulty)) {
      counts[q.difficulty as DifficultyLevel] += 1;
    } else {
      estimatedCount += 1;
      const guessed = estimateQuestionCognitiveLevel(q);
      counts[guessed] += 1;
    }
  }

  const missingLevels = BASE_DIFFICULTY_ORDER.filter((l) => counts[l] === 0);
  return { counts, missingLevels, estimatedCount };
}

/**
 * Lightweight heuristic cognitive-demand classifier (used ONLY when a source question
 * lacks an explicit difficulty tag, never mutating the question).
 */
export function estimateQuestionCognitiveLevel(q: Question): DifficultyLevel {
  const txt = foldVi(`${q.prompt || ''} ${q.solution || ''}`);
  if (/tham so m|gia tri lon nhat.*nho nhat|toi uu|cuc tri chua tham so|bat dang thuc|co bao nhieu gia tri nguyen|tinh tong tat ca/.test(txt)) {
    return q.type === 'essay' ? 'Vận dụng cao' : 'Vận dụng';
  }
  if (q.type === 'essay') return 'Vận dụng';
  if (q.type === 'short_answer') {
    if (/quang duong|van toc|loi nhuan|chi phi|the tich|khoang cach|thuc te/.test(txt)) return 'Vận dụng';
    return 'Thông hiểu';
  }
  if (q.type === 'true_false') return 'Thông hiểu';
  if (/khang dinh nao sau day|menh de nao sau day|cong thuc nao|tap xac dinh|dao ham cua ham so|nguyen ham cua ham so|bang bien thien|tiem can/.test(txt)) {
    if (/tham so|chua m|thuc te|van toc|quang duong|khoang cach/.test(txt)) return 'Vận dụng';
    if ((q.solution || '').length < 180) return 'Nhận biết';
  }
  return (q.solution || '').length > 280 ? 'Vận dụng' : 'Thông hiểu';
}

export interface AllocationMismatchReport {
  matched: boolean;
  actualCounts: Record<DifficultyLevel, number>;
  targetCounts: Record<DifficultyLevel, number>;
  excessLevels: Array<{ level: DifficultyLevel; extra: number }>;
  deficitLevels: Array<{ level: DifficultyLevel; need: number }>;
  repairableIndices: Array<{ index: number; fromLevel: DifficultyLevel; toLevel: DifficultyLevel }>;
}

/**
 * Compares generated questions against target difficulty counts and proposes
 * targeted repair slots ONLY among newly generated, unlocked, unapproved questions.
 */
export function findAllocationRepairs(
  questions: Question[],
  targetCounts: Record<DifficultyLevel, number>,
): AllocationMismatchReport {
  const actualCounts = emptyCounts();
  for (const q of questions) {
    const d = normalizeQuestionDifficulty(q.difficulty, 'Thông hiểu');
    actualCounts[d] += 1;
  }

  const excessLevels: Array<{ level: DifficultyLevel; extra: number }> = [];
  const deficitLevels: Array<{ level: DifficultyLevel; need: number }> = [];
  for (const lvl of BASE_DIFFICULTY_ORDER) {
    const diff = actualCounts[lvl] - targetCounts[lvl];
    if (diff > 0) excessLevels.push({ level: lvl, extra: diff });
    else if (diff < 0) deficitLevels.push({ level: lvl, need: -diff });
  }

  const repairableIndices: Array<{ index: number; fromLevel: DifficultyLevel; toLevel: DifficultyLevel }> = [];
  if (excessLevels.length > 0 && deficitLevels.length > 0) {
    const defQueue: DifficultyLevel[] = [];
    for (const d of deficitLevels) {
      for (let i = 0; i < d.need; i++) defQueue.push(d.level);
    }
    const extraLeft: Record<DifficultyLevel, number> = emptyCounts();
    for (const e of excessLevels) extraLeft[e.level] = e.extra;

    // Pick candidates from the back so early questions stay stable; NEVER touch locked/approved/source questions.
    for (let idx = questions.length - 1; idx >= 0 && defQueue.length > 0; idx--) {
      const q = questions[idx];
      if (q.aiMeta?.locked || q.answerApproved || q.aiMeta?.isNewGenerated === false) continue;
      const lvl = normalizeQuestionDifficulty(q.difficulty, 'Thông hiểu');
      if (extraLeft[lvl] > 0) {
        const toLevel = defQueue.shift()!;
        extraLeft[lvl] -= 1;
        repairableIndices.push({ index: idx, fromLevel: lvl, toLevel });
      }
    }
  }

  return {
    matched: excessLevels.length === 0 && deficitLevels.length === 0,
    actualCounts,
    targetCounts,
    excessLevels,
    deficitLevels,
    repairableIndices,
  };
}
