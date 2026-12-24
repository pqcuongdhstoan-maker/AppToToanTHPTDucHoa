import { GoogleGenAI, Type } from '@google/genai';
import type { DifficultyLevel, GradeLevel, Question } from '../src/types.ts';
import { generateId } from './cryptoUtils.ts';

export interface AiExamGenerateRequest {
  grade: GradeLevel;
  topic: string;
  difficulty: DifficultyLevel;
  mcqCount: number;
  trueFalseCount: number;
  shortAnswerCount: number;
  essayCount: number;
  customInstructions?: string;
}

export interface AiExamGenerateResult {
  title: string;
  grade: GradeLevel;
  topic: string;
  difficulty: DifficultyLevel;
  questions: Question[];
}

export function buildTeacherPromptText(req: AiExamGenerateRequest): string {
  const parts = [
    `Hãy soạn 01 đề Toán THPT lớp ${req.grade} bằng tiếng Việt chuẩn chương trình GDPT 2018.`,
    `- Chủ đề trọng tâm: ${req.topic}`,
    `- Mức độ chung: ${req.difficulty}`,
    `- Cơ cấu câu hỏi:`,
    `  + Trắc nghiệm nhiều lựa chọn (A, B, C, D): ${req.mcqCount} câu`,
    `  + Trắc nghiệm đúng/sai (mỗi câu 4 ý a, b, c, d): ${req.trueFalseCount} câu`,
    `  + Trả lời ngắn (kết quả số hoặc biểu thức ngắn): ${req.shortAnswerCount} câu`,
    `  + Tự luận: ${req.essayCount} câu`,
  ];
  if (req.customInstructions?.trim()) {
    parts.push(`- Yêu cầu riêng của giáo viên: ${req.customInstructions.trim()}`);
  }
  parts.push(
    '- Viết công thức Toán bằng LaTeX đặt trong dấu $...$ (ví dụ: $x^2 - 4x + 3 = 0$, $\\int_0^1 x^2\\,dx$).',
    '- Kèm đầy đủ đáp án chính xác và lời giải chi tiết cho từng câu để giáo viên duyệt.',
    '- Không đảo thứ tự câu hoặc phương án.',
  );
  return parts.join('\n');
}

export const GEMINI_FALLBACK_ORDER = [
  'gemini-3-flash-preview',
  'gemini-3-pro-preview',
  'gemini-2.5-flash',
] as const;
export const DEFAULT_GEMINI_MODEL = GEMINI_FALLBACK_ORDER[0];

export interface GeminiCallOptions {
  /** API key supplied by the teacher's browser (takes priority over env). */
  apiKey?: string;
  /** Preferred model; remaining models are tried automatically on failure. */
  model?: string;
  /** Only primary admin may fall back to server GEMINI_API_KEY env var. */
  allowEnvFallback?: boolean;
}

function extractReadableApiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Lỗi không xác định từ Gemini.');
  // Unwrap nested JSON error body if the SDK serialized it into err.message
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: { code?: number; status?: string; message?: string } };
      if (parsed.error?.message) {
        const prefix = [parsed.error.code, parsed.error.status].filter(Boolean).join(' ');
        return prefix ? `${prefix}: ${parsed.error.message}` : parsed.error.message;
      }
    } catch {
      // keep raw message
    }
  }
  return raw;
}

function isAuthKeyError(msg: string): boolean {
  return /API_KEY_INVALID|API key not valid|invalid api key|PERMISSION_DENIED|UNAUTHENTICATED|\b401\b/i.test(msg);
}

const EXAM_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: 'Tên đề kiểm tra tiếng Việt' },
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: {
            type: Type.STRING,
            enum: ['mcq', 'true_false', 'short_answer', 'essay'],
          },
          prompt: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
                text: { type: Type.STRING },
              },
              required: ['key', 'text'],
            },
          },
          subItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING, enum: ['a', 'b', 'c', 'd'] },
                text: { type: Type.STRING },
                correct: { type: Type.BOOLEAN },
              },
              required: ['key', 'text', 'correct'],
            },
          },
          correctAnswer: { type: Type.STRING },
          solution: { type: Type.STRING },
          points: { type: Type.NUMBER },
          difficulty: {
            type: Type.STRING,
            enum: ['Nhận biết', 'Thông hiểu', 'Vận dụng', 'Vận dụng cao'],
          },
        },
        required: ['type', 'prompt', 'solution', 'points'],
      },
    },
  },
  required: ['title', 'questions'],
};

/**
 * Standalone teacher-only server-side Gemini generator.
 * NEVER sends student lists, names, classes, or scores.
 * Key priority: key sent by the user (localStorage on their browser) > GEMINI_API_KEY env.
 * On any API error the next model in the chain is tried immediately; if all fail the
 * readable error from the API is surfaced.
 */
export async function generateExamWithGemini(
  req: AiExamGenerateRequest,
  options: GeminiCallOptions = {},
): Promise<AiExamGenerateResult> {
  const envKey = options.allowEnvFallback === false ? '' : process.env.GEMINI_API_KEY;
  const apiKey =
    options.apiKey?.trim() || (envKey && envKey !== 'MY_GEMINI_API_KEY' ? envKey : '');
  if (!apiKey) {
    throw new Error(
      'Chưa có API key Gemini. Bấm "Settings (API Key)" trên thanh đầu trang để nhập key (lấy tại https://aistudio.google.com/api-keys). Hoặc bấm "Sao chép yêu cầu" để dùng ở công cụ AI riêng rồi dán kết quả vào mục "Dán đề AI".',
    );
  }

  const preferred = (GEMINI_FALLBACK_ORDER as readonly string[]).includes(options.model || '')
    ? (options.model as string)
    : DEFAULT_GEMINI_MODEL;
  const chain = [preferred, ...GEMINI_FALLBACK_ORDER.filter((m) => m !== preferred)];

  // Classic AIza... keys use Gemini Developer API; AQ.... keys may belong to either
  // Gemini Developer API (AI Studio) or Vertex AI Express Mode.
  const endpointModes: boolean[] = apiKey.startsWith('AQ.') ? [false, true] : [false];

  let lastMsg = 'Lỗi không xác định từ Gemini.';
  for (let modeIdx = 0; modeIdx < endpointModes.length; modeIdx += 1) {
    const useVertexExpress = endpointModes[modeIdx];
    const hasNextMode = modeIdx < endpointModes.length - 1;
    for (const model of chain) {
      try {
        return await generateWithModel(apiKey, model, req, useVertexExpress);
      } catch (err) {
        lastMsg = extractReadableApiError(err);
        if (isAuthKeyError(lastMsg)) {
          if (hasNextMode) {
            break; // Retry AQ. key against Vertex AI Express Mode
          }
          throw new Error(`API key Gemini không hợp lệ hoặc chưa được cấp quyền (${lastMsg}).`);
        }
      }
    }
  }
  throw new Error(lastMsg);
}

async function generateWithModel(
  apiKey: string,
  model: string,
  req: AiExamGenerateRequest,
  useVertexExpress = false,
): Promise<AiExamGenerateResult> {
  const ai = useVertexExpress
    ? new GoogleGenAI({ vertexai: true, apiKey })
    : new GoogleGenAI({ apiKey });
  const promptText = buildTeacherPromptText(req);

  const response = await ai.models.generateContent({
    model,
    contents: promptText,
    config: {
      systemInstruction:
        'Bạn là trợ lý chuyên môn Toán THPT Việt Nam dành riêng cho giáo viên soạn đề. ' +
        'Trả về JSON đúng cấu trúc yêu cầu, tiếng Việt chuẩn xác, công thức Toán dùng LaTeX đặt trong $...$, ' +
        'kiểm tra kỹ tính chính xác của đáp án và lời giải. Không chứa thông tin cá nhân hay học sinh.',
      responseMimeType: 'application/json',
      responseSchema: EXAM_RESPONSE_SCHEMA,
    },
  });

  const rawText = (response.text || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  if (!rawText) {
    throw new Error(`Model ${model} không trả về nội dung đề. Vui lòng thử lại.`);
  }

  const parsed = JSON.parse(rawText) as { title?: string; questions?: any[] };
  const totalCount = Math.max(1, (parsed.questions || []).length);
  const defaultPts = Math.round((10 / totalCount) * 100) / 100;

  const questions: Question[] = (parsed.questions || []).map((q, idx) => ({
    id: generateId('q_ai'),
    number: idx + 1,
    section:
      q.type === 'mcq'
        ? 'Phần I. Trắc nghiệm'
        : q.type === 'true_false'
          ? 'Phần II. Đúng / Sai'
          : q.type === 'short_answer'
            ? 'Phần III. Trả lời ngắn'
            : 'Phần IV. Tự luận',
    type: q.type,
    prompt: String(q.prompt || ''),
    options: q.type === 'mcq' ? q.options : undefined,
    subItems: q.type === 'true_false' ? q.subItems : undefined,
    correctAnswer: q.type === 'mcq' || q.type === 'short_answer' ? String(q.correctAnswer || '') : undefined,
    solution: String(q.solution || ''),
    points: typeof q.points === 'number' && q.points > 0 ? q.points : defaultPts,
    difficulty: (q.difficulty as DifficultyLevel) || req.difficulty,
    topic: req.topic,
    answerApproved: false, // Teacher MUST review and approve before grading!
  }));

  return {
    title: parsed.title || `Đề Toán ${req.grade} - ${req.topic}`,
    grade: req.grade,
    topic: req.topic,
    difficulty: req.difficulty,
    questions,
  };
}
