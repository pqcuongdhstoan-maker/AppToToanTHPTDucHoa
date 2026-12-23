import React, { useEffect, useRef, useState } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { TOOL_GROUPS, VIEW_TOOLS, type ToolGroupDef } from '../catalog';
import { ToolIcon } from '../icons/ToolIcons';

interface ToolbarProps {
  activeToolId: string;
  onSelectTool: (toolId: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  labelLang: 'orig' | 'vi';
  onToggleLabelLang: () => void;
  openGroupKey: string | null;
  setOpenGroupKey: (key: string | null) => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  activeToolId,
  onSelectTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  labelLang,
  onToggleLabelLang,
  openGroupKey,
  setOpenGroupKey,
}) => {
  // Remember the most recently selected tool in each group (matching GeoGebra behavior)
  const [groupLastTool, setGroupLastTool] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const g of TOOL_GROUPS) map[g.key] = g.items[0].id;
    map.view = VIEW_TOOLS[0].id;
    return map;
  });

  const [dropdownPos, setDropdownPos] = useState<{ left: number; top: number }>({ left: 8, top: 54 });
  const barRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Sync groupLastTool when activeToolId changes externally
  useEffect(() => {
    for (const g of TOOL_GROUPS) {
      if (g.items.some((it) => it.id === activeToolId)) {
        setGroupLastTool((prev) => (prev[g.key] === activeToolId ? prev : { ...prev, [g.key]: activeToolId }));
        return;
      }
    }
    if (VIEW_TOOLS.some((vt) => vt.id === activeToolId)) {
      setGroupLastTool((prev) => (prev.view === activeToolId ? prev : { ...prev, view: activeToolId }));
    }
  }, [activeToolId]);

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!openGroupKey) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (barRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      setOpenGroupKey(null);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [openGroupKey, setOpenGroupKey]);

  const openMenuFor = (groupKey: string, btnEl: HTMLElement) => {
    if (openGroupKey === groupKey) {
      setOpenGroupKey(null);
      return;
    }
    const rect = btnEl.getBoundingClientRect();
    const menuWidth = 285;
    const clampedLeft = Math.max(6, Math.min(rect.left, window.innerWidth - menuWidth - 8));
    setDropdownPos({ left: clampedLeft, top: rect.bottom + 3 });
    setOpenGroupKey(groupKey);
  };

  const handleGroupPrimaryClick = (groupKey: string, defaultToolId: string, btnEl: HTMLElement) => {
    const lastId = groupLastTool[groupKey] || defaultToolId;
    const isAlreadyInGroup =
      groupKey === 'view'
        ? VIEW_TOOLS.some((v) => v.id === activeToolId)
        : TOOL_GROUPS.find((g) => g.key === groupKey)?.items.some((it) => it.id === activeToolId);

    onSelectTool(lastId);
    if (isAlreadyInGroup) {
      openMenuFor(groupKey, btnEl);
    } else {
      setOpenGroupKey(null);
    }
  };

  const pickTool = (groupKey: string, toolId: string) => {
    setGroupLastTool((prev) => ({ ...prev, [groupKey]: toolId }));
    onSelectTool(toolId);
    setOpenGroupKey(null);
  };

  const activeGroupObj: ToolGroupDef | null =
    openGroupKey && openGroupKey !== 'view'
      ? TOOL_GROUPS.find((g) => g.key === openGroupKey) || null
      : null;

  return (
    <div
      ref={barRef}
      className="relative bg-[#f4f5f7] border-b border-[#cbd5e1] px-2 py-1.5 flex items-center justify-between gap-2 select-none"
      role="toolbar"
      aria-label="Thanh công cụ vẽ hình"
    >
      {/* Horizontally swipeable row of square ~42px buttons matching Screenshot 01 */}
      <div className="flex items-center gap-1 overflow-x-auto pb-0.5 min-w-0 flex-1 no-scrollbar">
        {TOOL_GROUPS.map((group) => {
          const shownToolId = groupLastTool[group.key] || group.items[0].id;
          const isActive = group.items.some((it) => it.id === activeToolId);
          const isOpen = openGroupKey === group.key;
          const shownItem = group.items.find((it) => it.id === shownToolId) || group.items[0];
          const isCustomStart = group.key === 'oxy';

          return (
            <React.Fragment key={group.key}>
              {isCustomStart && (
                <div className="w-[1px] h-8 bg-slate-300 mx-1 shrink-0" aria-hidden="true" />
              )}
              <div className="relative shrink-0">
                <button
                  type="button"
                  data-tool-group={group.key}
                  aria-label={`${group.title}: ${shownItem.label} (${shownItem.vi})`}
                  aria-expanded={isOpen}
                  aria-haspopup="menu"
                  title={`${shownItem.label} — ${shownItem.vi}\n${shownItem.hint}`}
                  onClick={(e) => handleGroupPrimaryClick(group.key, group.items[0].id, e.currentTarget)}
                  className={`relative w-[42px] h-[42px] rounded-[5px] bg-white flex items-center justify-center transition cursor-pointer ${
                    isActive
                      ? 'border-2 border-[#1d3b9b] ring-2 ring-[#60a5fa]/60 shadow-xs'
                      : 'border border-[#bfc7d1] hover:border-[#64748b] hover:bg-[#f8fafc]'
                  }`}
                >
                  <ToolIcon toolId={shownToolId} size={28} />
                  {/* Small dropdown arrow at bottom-right corner matching Screenshot 01 */}
                  <span
                    role="button"
                    tabIndex={-1}
                    aria-label={`Mở danh sách công cụ ${group.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const parentBtn = e.currentTarget.parentElement as HTMLElement;
                      openMenuFor(group.key, parentBtn);
                    }}
                    className="absolute right-[1px] bottom-[1px] w-[14px] h-[14px] flex items-end justify-end p-[1.5px] rounded-br-[3px] hover:bg-slate-200/80"
                  >
                    <svg width="9" height="8" viewBox="0 0 9 8" aria-hidden="true">
                      <polygon
                        points="1,1.5 8,1.5 4.5,7"
                        fill={isOpen ? '#dc2626' : '#e2e8f0'}
                        stroke={isOpen ? '#7f1d1d' : '#475569'}
                        strokeWidth="1"
                      />
                    </svg>
                  </span>
                </button>
              </div>
            </React.Fragment>
          );
        })}

        {/* 4-way Move Graphics View button (right after S.Đồ, matching Screenshot 01) */}
        <div className="relative shrink-0">
          {(() => {
            const shownId = groupLastTool.view || 'view-pan';
            const isActive = VIEW_TOOLS.some((v) => v.id === activeToolId);
            const isOpen = openGroupKey === 'view';
            const shown = VIEW_TOOLS.find((v) => v.id === shownId) || VIEW_TOOLS[0];
            return (
              <button
                type="button"
                data-tool-group="view"
                aria-label={`Vùng nhìn: ${shown.label} (${shown.vi})`}
                aria-expanded={isOpen}
                aria-haspopup="menu"
                title={`${shown.label} — ${shown.vi}\n${shown.hint}`}
                onClick={(e) => handleGroupPrimaryClick('view', 'view-pan', e.currentTarget)}
                className={`relative w-[42px] h-[42px] rounded-[5px] bg-white flex items-center justify-center transition cursor-pointer ${
                  isActive
                    ? 'border-2 border-[#1d3b9b] ring-2 ring-[#60a5fa]/60 shadow-xs'
                    : 'border border-[#bfc7d1] hover:border-[#64748b] hover:bg-[#f8fafc]'
                }`}
              >
                <ToolIcon toolId={shownId} size={28} />
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label="Mở danh sách công cụ vùng nhìn"
                  onClick={(e) => {
                    e.stopPropagation();
                    const parentBtn = e.currentTarget.parentElement as HTMLElement;
                    openMenuFor('view', parentBtn);
                  }}
                  className="absolute right-[1px] bottom-[1px] w-[14px] h-[14px] flex items-end justify-end p-[1.5px] rounded-br-[3px] hover:bg-slate-200/80"
                >
                  <svg width="9" height="8" viewBox="0 0 9 8" aria-hidden="true">
                    <polygon
                      points="1,1.5 8,1.5 4.5,7"
                      fill={isOpen ? '#dc2626' : '#e2e8f0'}
                      stroke={isOpen ? '#7f1d1d' : '#475569'}
                      strokeWidth="1"
                    />
                  </svg>
                </span>
              </button>
            );
          })()}
        </div>
      </div>

      {/* Right side: Label toggle + Undo / Redo matching Screenshot 01 top-right */}
      <div className="flex items-center gap-1 shrink-0 pl-1 border-l border-slate-300">
        <button
          type="button"
          onClick={onToggleLabelLang}
          title="Chuyển đổi hiển thị nhãn gốc theo ảnh mẫu hoặc tiếng Việt"
          className="h-8 px-2 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap"
        >
          {labelLang === 'orig' ? 'Nhãn gốc' : 'Tiếng Việt'}
        </button>
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Hoàn tác (Ctrl+Z)"
          title="Hoàn tác (Ctrl+Z)"
          className="w-8 h-8 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-slate-700 cursor-pointer"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Làm lại (Ctrl+Y)"
          title="Làm lại (Ctrl+Y)"
          className="w-8 h-8 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-slate-700 cursor-pointer"
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>

      {/* Vertical Dropdown Menu (viewport-clamped & scrollable, matching Screenshots 01..15) */}
      {openGroupKey && (
        <div
          ref={dropdownRef}
          role="menu"
          style={{ left: `${dropdownPos.left}px`, top: `${dropdownPos.top}px` }}
          className="fixed z-[90] w-[285px] max-w-[calc(100vw-16px)] max-h-[70vh] overflow-y-auto bg-[#fafafa] border border-[#94a3b8] rounded-[4px] shadow-[0_8px_24px_rgba(15,23,42,0.18)] py-1"
        >
          <div className="px-2.5 py-1 text-[11px] font-bold text-slate-500 bg-slate-100/90 border-b border-slate-200 flex items-center justify-between">
            <span>{activeGroupObj ? activeGroupObj.title : 'Vùng đồ họa & Hiển thị'}</span>
            <span className="text-[10px] font-semibold text-slate-400">
              {activeGroupObj ? `${activeGroupObj.items.length} lệnh` : `${VIEW_TOOLS.length} lệnh`}
            </span>
          </div>

          {activeGroupObj
            ? activeGroupObj.items.map((item) => {
                const selected = activeToolId === item.id;
                return (
                  <React.Fragment key={item.id}>
                    {item.dividerBefore && (
                      <div className="my-1 mx-2 h-[1px] bg-slate-200" role="separator" />
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      data-tool-id={item.id}
                      onClick={() => pickTool(activeGroupObj.key, item.id)}
                      title={`${item.label} — ${item.vi}\n${item.hint}`}
                      className={`w-full px-2 py-1.5 flex items-center gap-2.5 text-left transition cursor-pointer ${
                        selected
                          ? 'bg-[#dbeafe] text-[#1e3a8a]'
                          : 'hover:bg-[#eef2ff] text-slate-900'
                      }`}
                    >
                      <span className="w-8 h-8 rounded-[3px] border border-slate-300 bg-white flex items-center justify-center shrink-0">
                        <ToolIcon toolId={item.id} size={24} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium leading-tight truncate">
                          {labelLang === 'orig' ? item.label : item.vi}
                        </span>
                        <span className="block text-[10.5px] text-slate-500 leading-tight truncate mt-0.5">
                          {labelLang === 'orig' ? item.vi : item.label}
                        </span>
                      </span>
                    </button>
                  </React.Fragment>
                );
              })
            : VIEW_TOOLS.map((vt) => {
                const selected = activeToolId === vt.id;
                return (
                  <button
                    key={vt.id}
                    type="button"
                    role="menuitem"
                    data-tool-id={vt.id}
                    onClick={() => pickTool('view', vt.id)}
                    title={`${vt.label} — ${vt.vi}\n${vt.hint}`}
                    className={`w-full px-2 py-1.5 flex items-center gap-2.5 text-left transition cursor-pointer ${
                      selected
                        ? 'bg-[#dbeafe] text-[#1e3a8a]'
                        : 'hover:bg-[#eef2ff] text-slate-900'
                    }`}
                  >
                    <span className="w-8 h-8 rounded-[3px] border border-slate-300 bg-white flex items-center justify-center shrink-0">
                      <ToolIcon toolId={vt.id} size={24} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium leading-tight truncate">
                        {labelLang === 'orig' ? vt.label : vt.vi}
                      </span>
                      <span className="block text-[10.5px] text-slate-500 leading-tight truncate mt-0.5">
                        {labelLang === 'orig' ? vt.vi : vt.label}
                      </span>
                    </span>
                  </button>
                );
              })}
        </div>
      )}
    </div>
  );
};
