import React, { useState } from 'react';
import { CornerDownLeft, HelpCircle, X } from 'lucide-react';

interface InputBarProps {
  onSubmitCommand: (raw: string) => { ok: boolean; message?: string };
}

const EXAMPLES = [
  { cmd: 'A=(0,0)', desc: 'Đặt điểm A tại gốc tọa độ' },
  { cmd: 'P=(1,5;2,5)', desc: 'Tọa độ thập phân kiểu Việt Nam (dùng dấu ;)' },
  { cmd: 'y=2x+1', desc: 'Vẽ đồ thị đường thẳng' },
  { cmd: 'f(x)=x^2-4', desc: 'Vẽ hàm số parabol (tìm nghiệm / cực trị)' },
  { cmd: 'y=1/x', desc: 'Vẽ hàm phân thức (tự ngắt qua x = 0)' },
  { cmd: 'a=2', desc: 'Tạo thanh trượt tham số a' },
  { cmd: 'y=a*x^2', desc: 'Hàm số phụ thuộc thanh trượt a' },
  { cmd: '(-∞,2] ∩ (1,+∞)', desc: 'Giao hai khoảng trên trục số → (1; 2]' },
  { cmd: 'Midpoint(A,B)', desc: 'Dựng trung điểm của A và B' },
  { cmd: '(x-1)^2+(y+2)^2=9', desc: 'Vẽ đường tròn theo phương trình' },
];

const QUICK_SYMBOLS = ['π', '√(', '∞', '∩', '∪', '²', ';'];

export const InputBar: React.FC<InputBarProps> = ({ onSubmitCommand }) => {
  const [value, setValue] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    const res = onSubmitCommand(value.trim());
    if (res.ok) {
      setValue('');
      setFeedback(res.message ? { kind: 'ok', text: res.message } : null);
    } else {
      setFeedback({ kind: 'error', text: res.message || 'Không hiểu cú pháp nhập.' });
    }
  };

  return (
    <div className="relative bg-white border-b border-[#cbd5e1] px-2.5 py-1.5">
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label
          htmlFor="ve-hinh-input-bar"
          className="text-xs font-bold text-slate-700 whitespace-nowrap shrink-0"
        >
          Nhập:
        </label>
        <input
          id="ve-hinh-input-bar"
          type="text"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (feedback) setFeedback(null);
          }}
          placeholder="Nhập tọa độ A=(0,0), P=(1,5;2,5), hàm số f(x)=x^2-4, y=1/x, y=a*x^2, (-∞,2] ∩ (1,+∞)..."
          className="flex-1 min-w-0 h-7 px-2.5 rounded border border-slate-300 text-xs sm:text-[13px] font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-500/30"
          autoComplete="off"
          spellCheck={false}
        />

        <div className="hidden md:flex items-center gap-0.5 shrink-0">
          {QUICK_SYMBOLS.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => setValue((v) => `${v}${sym}`)}
              title={`Chèn ký hiệu ${sym}`}
              className="h-7 min-w-6 px-1.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              {sym}
            </button>
          ))}
        </div>

        <button
          type="submit"
          title="Thực thi lệnh (Enter)"
          className="h-7 px-2.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          <CornerDownLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Nhập</span>
        </button>

        <button
          type="button"
          onClick={() => setShowHelp((v) => !v)}
          aria-label="Hướng dẫn cú pháp ô nhập"
          title="Xem ví dụ cú pháp ô nhập"
          className={`w-7 h-7 rounded-full border flex items-center justify-center cursor-pointer shrink-0 ${
            showHelp
              ? 'border-blue-500 bg-blue-50 text-blue-700'
              : 'border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600'
          }`}
        >
          <HelpCircle className="w-4 h-4" />
        </button>
      </form>

      {feedback && (
        <div
          className={`mt-1 text-[11.5px] font-medium px-2 py-0.5 rounded flex items-center justify-between ${
            feedback.kind === 'error'
              ? 'bg-rose-50 text-rose-700 border border-rose-200'
              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="ml-2 cursor-pointer">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {showHelp && (
        <div className="absolute right-2 top-full mt-1 z-[85] w-[390px] max-w-[calc(100vw-16px)] rounded-xl bg-white border border-slate-300 shadow-xl p-3 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-extrabold text-slate-800">Hướng dẫn cú pháp ô Nhập (bấm để thử)</span>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="p-1 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-500 leading-snug">
            Khi tọa độ có số thập phân kiểu Việt Nam (dùng dấu phẩy), dùng dấu chấm phẩy <code className="font-mono font-bold text-slate-700">;</code> để tách hoành độ và tung độ, ví dụ <code className="font-mono font-bold text-blue-700">P=(1,5;2,5)</code>.
          </p>
          <div className="grid grid-cols-1 gap-1 max-h-56 overflow-y-auto">
            {EXAMPLES.map((ex) => (
              <button
                key={ex.cmd}
                type="button"
                onClick={() => {
                  setValue(ex.cmd);
                  setShowHelp(false);
                }}
                className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-blue-50 text-left cursor-pointer border border-transparent hover:border-blue-200"
              >
                <code className="font-mono font-bold text-blue-700 shrink-0">{ex.cmd}</code>
                <span className="text-[11px] text-slate-600 truncate">{ex.desc}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
