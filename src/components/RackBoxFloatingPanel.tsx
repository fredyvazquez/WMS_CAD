import React, { useEffect, useRef, useMemo } from 'react';
import { StickyNote } from 'lucide-react';
import { useStore } from '../store/useStore';
import type { Rack } from '../types';

interface RackBoxFloatingPanelProps {
  rack: Rack;
  isMinimized: boolean;
  onToggleMinimize: () => void;
}

export const RackBoxFloatingPanel: React.FC<RackBoxFloatingPanelProps> = ({
  rack,
  isMinimized,
  onToggleMinimize,
}) => {
  const searchQuery = useStore(state => state.searchQuery);
  const setSearchQuery = useStore(state => state.setSearchQuery);
  const setActiveRack = useStore(state => state.setActiveRack);
  const articles = useStore(state => state.articles);

  const containerRef = useRef<HTMLDivElement>(null);
  const matchedItemRef = useRef<HTMLButtonElement>(null);

  const articleMap = useMemo(() => {
    const map = new Map<string, any>();
    if (!articles) return map;
    for (let i = 0; i < articles.length; i++) {
      const art = articles[i];
      if (art && art.id) {
        map.set(art.id.trim().toUpperCase(), art);
      }
    }
    return map;
  }, [articles]);

  const codes = useMemo(() => {
    const set = new Set<string>();
    (rack.cells || []).forEach((c: any) => {
      const items = c.items && c.items.length > 0 ? c.items : (c.articleId ? [{ articleId: c.articleId }] : []);
      items.forEach((i: any) => {
        if (i.articleId) set.add(i.articleId);
      });
    });
    return Array.from(set);
  }, [rack.cells]);

  const q = (searchQuery || '').trim().toLowerCase();

  // Find primary matching code
  const primaryMatchCode = useMemo(() => {
    if (!q) return null;

    // First check exact code match
    const exactMatch = codes.find(code => code.toLowerCase() === q);
    if (exactMatch) return exactMatch;

    // Then check code prefix or includes
    const codeMatch = codes.find(code => code.toLowerCase().includes(q));
    if (codeMatch) return codeMatch;

    // Finally check description match
    const descMatch = codes.find(code => {
      const art = articleMap.get(code.trim().toUpperCase());
      return art?.description && art.description.toLowerCase().includes(q);
    });
    return descMatch || null;
  }, [q, codes, articleMap]);

  // Center matching article in the box view
  useEffect(() => {
    if (!primaryMatchCode || isMinimized) return;

    const timer = setTimeout(() => {
      if (matchedItemRef.current && containerRef.current) {
        const container = containerRef.current;
        const targetEl = matchedItemRef.current;

        const containerRect = container.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();

        const currentScrollTop = container.scrollTop;
        const relativeTop = targetRect.top - containerRect.top;
        const targetScrollTop = currentScrollTop + relativeTop - (container.clientHeight / 2) + (targetRect.height / 2);

        container.scrollTo({
          top: Math.max(0, targetScrollTop),
          behavior: 'smooth'
        });
      }
    }, 60);

    return () => clearTimeout(timer);
  }, [primaryMatchCode, isMinimized, rack.id]);

  return (
    <div className={`absolute right-4 bottom-4 w-72 sm:w-80 md:w-96 ${isMinimized ? 'h-auto' : 'max-h-72 md:max-h-[calc(100vh-6rem)]'} bg-slate-50 shadow-2xl border border-slate-200 rounded-xl pointer-events-auto flex flex-col z-20 overflow-hidden transition-all duration-300`}>
      <div 
        className="bg-slate-800 text-white p-2 md:p-3 font-bold text-sm flex justify-between items-center shadow-sm cursor-pointer select-none" 
        onClick={onToggleMinimize}
      >
        <span className="truncate pr-2">Caja: {rack.name}</span>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="bg-slate-700 px-2 py-0.5 rounded-full text-xs">{codes.length} art.</span>
          <span>{isMinimized ? '+' : '-'}</span>
        </div>
      </div>
      {!isMinimized && (
        <div ref={containerRef} className="p-2 md:p-3 overflow-y-auto flex-1 space-y-1.5 bg-slate-50">
          {rack.notes && (
            <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs mb-1.5 flex items-start gap-1.5 shadow-sm">
              <StickyNote size={13} className="text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="font-bold block text-[10px] text-amber-800">Nota del Rack:</span>
                <span className="text-[11px] leading-tight break-words">{rack.notes}</span>
              </div>
            </div>
          )}
          {codes.length === 0 ? (
            <div className="text-sm text-slate-400 italic text-center mt-2">Rack vacío</div>
          ) : (
            codes.map(code => {
              const art = articleMap.get(code.trim().toUpperCase());
              const isMatch = !!q && (
                code.toLowerCase().includes(q) || 
                !!(art?.description && art.description.toLowerCase().includes(q))
              );
              const isPrimary = code === primaryMatchCode;
              const matchedItemNote = (rack.cells || []).flatMap((c: any) => c.items || []).find((i: any) => i.articleId === code && i.notes)?.notes;

              return (
                <button 
                  key={code} 
                  ref={isPrimary ? matchedItemRef : undefined}
                  className={`w-full text-left text-xs md:text-sm border p-2 rounded-lg font-mono shadow-sm cursor-pointer transition-colors flex flex-col gap-1 ${
                    isPrimary 
                      ? 'bg-purple-100 border-purple-400 text-purple-900 font-bold ring-2 ring-purple-500 shadow-sm'
                      : isMatch 
                        ? 'bg-purple-100 border-purple-300 text-purple-800 font-medium' 
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50 hover:border-blue-200'
                  }`}
                  onClick={() => { 
                    setSearchQuery(code);
                    setActiveRack(rack.id); 
                  }}
                  title="Abrir vista frontal"
                >
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span className="font-bold">{code}</span>
                    {matchedItemNote && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-sans font-bold bg-amber-100 text-amber-900 border border-amber-300 px-1 py-0.2 rounded" title={matchedItemNote}>
                        <StickyNote size={8} /> {matchedItemNote}
                      </span>
                    )}
                  </div>
                  {art?.description && (
                    <span className="text-[11px] font-sans text-slate-600 break-words whitespace-normal leading-tight font-normal">
                      {art.description}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
