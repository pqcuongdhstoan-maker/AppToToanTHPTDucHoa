/**
 * Shared types for the upgraded AI Exam Generator, Deterministic Math Figure Engine,
 * Independent Math Verification Engine, Multi-Format Source Reader, and Word (.docx) Exporter.
 */

import type { DifficultyLevel, Exam, GradeLevel, Question, QuestionType, SectionKey, TfScoringMode } from '../types';
import type { AiDifficultyLevel } from './aiDifficulty';

export type AiCreationMode = 'prompt' | 'source';
export type SourceUsageMode = 'keep_original' | 'similar' | 'structure_new';
export type AiPipelineStage =
  | 'idle'
  | 'reading_files'      // Đọc tệp
  | 'recognizing'        // Nhận diện
  | 'drafting_questions' // Soạn câu
  | 'rendering_figures'  // Dựng hình
  | 'verifying'          // Kiểm tra
  | 'ready_for_review'   // Chờ duyệt
  | 'error'
  | 'cancelled';

export const AI_PIPELINE_LABELS: Record<AiPipelineStage, string> = {
  idle: 'Sẵn sàng',
  reading_files: 'Đọc tệp',
  recognizing: 'Nhận diện',
  drafting_questions: 'Soạn câu',
  rendering_figures: 'Dựng hình',
  verifying: 'Kiểm tra',
  ready_for_review: 'Chờ duyệt',
  error: 'Đã dừng do lỗi',
  cancelled: 'Đã hủy',
};

// =============================================================================
// Deterministic Mathematical Figure Specifications
// =============================================================================

export interface VariationMilestone {
  xValue: number | null; // null for -inf / +inf
  xLabel: string;        // e.g. '-∞', '-1', '1', '+∞'
  kind: 'neg_inf' | 'pos_inf' | 'root' | 'excluded' | 'non_diff' | 'endpoint';
  derivMark?: '0' | '||' | '|' | '';
  /** Value at this milestone (for continuous/defined points) */
  yValue?: number | null;
  yLabel?: string;
  /** Left & right limits when kind === 'excluded' (vertical asymptote) */
  yLeftLabel?: string;
  yRightLabel?: string;
  yLeftNum?: number | null;
  yRightNum?: number | null;
  /** Relative vertical level in f(x) row: 'high' | 'mid' | 'low' */
  yLevel?: 'high' | 'mid' | 'low';
  yLeftLevel?: 'high' | 'mid' | 'low';
  yRightLevel?: 'high' | 'mid' | 'low';
}

export interface VariationTableSpec {
  kind: 'variation_table';
  funcExpr?: string;          // e.g. 'x^3 - 3*x' or '(x+1)/(x-1)'
  varName?: string;           // default 'x'
  funcLabel?: string;         // default 'f(x)' or 'y'
  derivLabel?: string;        // default "f'(x)" or "y'"
  domain?: [number | null, number | null];
  domainExcluded?: number[];  // vertical asymptotes / holes -> double vertical bar ||
  nonDiffPoints?: number[];   // in domain but non-differentiable -> single vertical bar |
  showRows?: Array<'x' | 'deriv' | 'func'>;
  /** Optional explicit milestones (computed automatically if funcExpr is provided) */
  milestones?: VariationMilestone[];
  /** Signs on open intervals between milestones ('+' | '-' | '0') */
  intervalSigns?: Array<'+' | '-' | '0'>;
  caption?: string;
}

export interface GraphFunctionItem {
  expr: string;
  label?: string;
  color?: string;
  domain?: [number, number];
  excludedX?: number[];
  style?: 'solid' | 'dashed';
  isDerivative?: boolean;
}

export interface GraphPointMark {
  x: number;
  y: number;
  label?: string;
  showCoords?: boolean;
  hollow?: boolean;
  showProjection?: boolean;
  role?: 'intercept' | 'extremum' | 'vertex' | 'given' | 'solution_only';
  labelOffset?: [number, number];
}

export interface FunctionGraphSpec {
  kind: 'function_graph';
  functions: GraphFunctionItem[];
  xRange?: [number, number];
  yRange?: [number, number];
  asymptotes?: {
    vertical?: number[];
    horizontal?: number[];
    oblique?: Array<{ a: number; b: number }>;
  };
  points?: GraphPointMark[];
  hideAnswerLabels?: boolean;
  showGrid?: boolean;
  showTicks?: boolean;
  tickStepX?: number;
  tickStepY?: number;
  equalAspect?: boolean;
  caption?: string;
}

export interface Geo2DPointSpec {
  id: string;
  x: number;
  y: number;
  label?: string;
  showCoords?: boolean;
  labelOffset?: [number, number];
  role?: 'main' | 'solution_only';
}

export interface Geo2DSegmentSpec {
  from: string;
  to: string;
  style?: 'solid' | 'dashed';
  label?: string;
  role?: 'main' | 'solution_only';
}

export interface Geo2DCircleSpec {
  center: string;
  radius: number;
  style?: 'solid' | 'dashed';
  label?: string;
  role?: 'main' | 'solution_only';
}

export interface Geometry2DSpec {
  kind: 'geometry_2d';
  points: Geo2DPointSpec[];
  segments?: Geo2DSegmentSpec[];
  polygons?: Array<{ vertices: string[]; fill?: string; style?: 'solid' | 'dashed'; role?: 'main' | 'solution_only' }>;
  circles?: Geo2DCircleSpec[];
  rightAngles?: Array<{ a: string; vertex: string; b: string; role?: 'main' | 'solution_only' }>;
  angleMarks?: Array<{ a: string; vertex: string; b: string; label?: string; role?: 'main' | 'solution_only' }>;
  showAxes?: boolean;
  showGrid?: boolean;
  xRange?: [number, number];
  yRange?: [number, number];
  caption?: string;
}

export interface Geo3DVertexSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  label?: string;
  labelOffset?: [number, number];
  role?: 'main' | 'solution_only';
}

export interface Geo3DEdgeSpec {
  from: string;
  to: string;
  visibility?: 'auto' | 'solid' | 'dashed';
  label?: string;
  role?: 'main' | 'solution_only';
}

export interface Geometry3DSpec {
  kind: 'geometry_3d';
  vertices: Geo3DVertexSpec[];
  faces?: string[][];
  edges?: Geo3DEdgeSpec[];
  rightAngles?: Array<{ a: string; vertex: string; b: string; role?: 'main' | 'solution_only' }>;
  angleMarks?: Array<{ a: string; vertex: string; b: string; label?: string; role?: 'main' | 'solution_only' }>;
  yawDeg?: number;
  pitchDeg?: number;
  solidMeta?: {
    kind:
      | 'pyramid_perp'
      | 'pyramid_regular'
      | 'prism_right'
      | 'prism_oblique'
      | 'tetrahedron'
      | 'cube'
      | 'box'
      | 'custom';
    baseShape?: 'square' | 'rectangle' | 'triangle' | 'right_triangle' | 'rhombus' | 'parallelogram' | 'trapezoid';
    baseSide?: number;
    baseWidth?: number;
    baseDepth?: number;
    height?: number;
    altitudeFoot?: string; // e.g. 'A' for SA ⊥ (ABCD), 'H' for regular pyramid center
  };
  caption?: string;
}

export type MathFigureSpec =
  | VariationTableSpec
  | FunctionGraphSpec
  | Geometry2DSpec
  | Geometry3DSpec;

export type FigureTargetSlot =
  | 'prompt'
  | 'solution'
  | 'option_A'
  | 'option_B'
  | 'option_C'
  | 'option_D';

export interface QuestionFigureAttachment {
  id: string;
  occId: string; // matches [[media:<occId>]] in prompt/option/solution
  target: FigureTargetSlot;
  origin: 'computed' | 'source_original' | 'source_rebuilt';
  spec?: MathFigureSpec;
  svgMediaId?: string;
  pngMediaId?: string;
  originalMediaId?: string;
  widthPt: number;
  heightPt: number;
  caption?: string;
  customLabelOffsets?: Record<string, [number, number]>;
  viewOverride?: {
    xRange?: [number, number];
    yRange?: [number, number];
    yawDeg?: number;
    pitchDeg?: number;
  };
}

// =============================================================================
// Independent Mathematical Verification Types
// =============================================================================

export type VerificationStatus = 'verified' | 'needs_teacher_confirm' | 'error';

export interface VerificationCheckItem {
  id: string;
  category: 'algebra' | 'calculus' | 'geometry' | 'options' | 'figure' | 'formula' | 'source_conflict' | 'points';
  passed: boolean;
  severity: 'info' | 'warning' | 'error';
  message: string;
  computedValue?: string;
  expectedValue?: string;
}

export interface QuestionVerificationResult {
  status: VerificationStatus;
  manuallyConfirmed?: boolean;
  confirmedNote?: string;
  checkedAt: string;
  contentHash: string;
  checks: VerificationCheckItem[];
  summary: string;
}

export interface QuestionSourceProvenance {
  sourceFileId: string;
  sourceFileName: string;
  sourceKind: 'docx' | 'pdf' | 'image';
  pageNumber?: number;
  blockRange?: [number, number];
  cropMediaId?: string;
  originalTextSnippet?: string;
  usageMode: SourceUsageMode | 'prompt_new';
  originLabel?: string; // e.g. 'Câu gốc' | 'Câu tương tự · Mới' | 'Tạo mới theo cấu trúc' | 'AI soạn mới'
  uncertainSpans?: Array<{ text: string; reason: string }>;
  aiProposedSolution?: boolean;
  sourceAnswerConflict?: {
    sourceAnswer: string;
    computedAnswer: string;
    detail: string;
    resolvedByTeacher?: 'source' | 'computed' | 'custom';
  };
}

export interface AiQuestionMetadata {
  figureSpec?: MathFigureSpec;
  solutionFigureSpec?: MathFigureSpec;
  optionFigureSpecs?: Partial<Record<'A' | 'B' | 'C' | 'D', MathFigureSpec>>;
  figures?: QuestionFigureAttachment[];
  verification?: QuestionVerificationResult;
  provenance?: QuestionSourceProvenance;
  locked?: boolean;
  isNewGenerated?: boolean;
}

// =============================================================================
// Source Document Ingestion & Structure Analysis Types
// =============================================================================

export interface SourceCropRegion {
  id: string;
  pageNumber: number; // 1 for image files
  x: number;          // 0..1 normalized
  y: number;
  w: number;
  h: number;
  label?: string;
}

export interface IngestedSourceFile {
  id: string;
  filename: string;
  kind: 'docx' | 'pdf' | 'image';
  mimeType: string;
  sizeBytes: number;
  status: 'ok' | 'warning' | 'error';
  errorMessage?: string;
  warnings: string[];
  pageCount: number;
  selectedPages: number[];
  rotateDeg?: number;
  cropRegions?: SourceCropRegion[];
  previewMediaIds: string[]; // per-page or image preview mediaId (owner-scoped)
  /** Extracted questions if deterministically parsed (DOCX or text PDF) or OCR-recognized */
  extractedQuestions: Question[];
  selectedQuestionIds: string[];
  mediaMap: Record<string, any>;
  tableMap?: Record<string, any>;
  wordStats?: {
    ommlCount: number;
    mathTypeTotal: number;
    equation3Count: number;
    imageCount: number;
    boundaryStatus?: string;
  };
  rawTextSummary?: string;
  contentHash?: string;
  hasScannedPages?: boolean;
  piiScrubbedCount?: number;
}

export interface SourceScopePrecheckResult {
  totalSelectedQuestions: number;
  inScopeCount: number;
  outOfScopeCount: number;
  uncertainCount: number;
  inScopeQuestionIds: string[];
  outOfScopeQuestionIds: string[];
  uncertainQuestionIds: string[];
  perLessonCounts: Array<{ lessonId: string; label: string; count: number }>;
  conflictWarnings: string[];
  shortageWarnings: string[];
}

export interface SourceStructureBlueprint {
  detectedTitle: string;
  grade: GradeLevel;
  durationMinutes: number;
  topics: string[];
  sections: Array<{
    key: SectionKey;
    title: string;
    questionType: QuestionType;
    enabled: boolean;
    count: number;
    pointsPerQuestion: number;
    figureCount: number;
  }>;
  difficultyDistribution: Record<DifficultyLevel, number>;
  figureRatioPercent: number;
  totalQuestions: number;
  totalPoints: number;
  restrictToSourceKnowledge: boolean;
  aiInferredNotes: string[];
  shortageWarnings: string[];
}

// =============================================================================
// Word (.docx) Export & Formula Statistics Types
// =============================================================================

export type DocxExportVariant = 'student' | 'teacher' | 'answer_key';
export type DocxFormulaMode = 'mathtype_ole' | 'omml' | 'preserve_mathtype_ole';

export interface FormulaInventory {
  ommlCount: number;
  mathTypeOleCount: number;
  equation3OleCount: number;
  convertedToOmmlCount: number;
  mathTypeOleGeneratedCount?: number;
  mathTypeOlePreservedCount?: number;
  mathTypeOleFailedCount?: number;
  totalFormulaCount?: number;
  unprocessedCount: number;
  unprocessedDetails: Array<{
    questionId: string;
    questionLabel: string;
    fieldLabel?: string;
    occId?: string;
    format: 'mathtype_ole' | 'equation3_ole' | 'latex_error' | 'mathtype_unsupported';
    reason: string;
    rawSnippet?: string;
  }>;
}

export interface DocxExportOptions {
  variant: DocxExportVariant;
  formulaMode: DocxFormulaMode;
  convertVerifiedLegacyToOmml?: boolean;
  schoolName?: string;
  examTitle?: string;
  subjectName?: string;
  gradeLabel?: string;
  durationMinutes?: number;
  examCode?: string;
  allowDraftWithWarnings?: boolean;
}

export interface AiDraftSourceFileRef {
  id: string;
  filename: string;
  kind: 'docx' | 'pdf' | 'image';
  sizeBytes: number;
  pageCount: number;
  previewMediaIds: string[];
  extractedCount: number;
  status: 'ok' | 'warning' | 'error';
  missingFromStorage?: boolean;
}

export interface AiExamDraft {
  id: string;
  ownerKey: string;
  title: string;
  mode: AiCreationMode;
  sourceUsageMode?: SourceUsageMode;
  grade: GradeLevel;
  topic: string;
  lessonIds?: string[];
  scopeDetails?: string;
  sourceDescription?: string;
  sourceFileRefs?: AiDraftSourceFileRef[];
  difficulty: AiDifficultyLevel;
  manualDifficultyCounts?: Record<DifficultyLevel, number>;
  durationMinutes: number;
  maxScore: number;
  tfScoringMode?: TfScoringMode;
  autoFigures: boolean;
  exam: Partial<Exam>;
  createdAt: string;
  updatedAt: string;
}
