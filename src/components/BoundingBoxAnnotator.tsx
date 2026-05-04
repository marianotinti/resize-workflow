import React, { useEffect, useRef, useState } from 'react';
import { X, Trash, Scissors, ArrowRight, Type } from 'lucide-react';
import type { UserBoundingBox, SegmentationMode } from '../types/layers';

interface NormalizedBox {
  id: string;
  label: string;
  // Normalized 0-1 coordinates relative to the source image
  x: number;
  y: number;
  w: number;
  h: number;
  mode: SegmentationMode;
  path?: { x: number; y: number }[];
}

interface BoundingBoxAnnotatorProps {
  imageDataUrl: string;
  onSubmit: (boxes: UserBoundingBox[]) => void;
  onCancel: () => void;
}

const MIN_BOX_SIZE = 0.01; // 1% of image dimension

const BoundingBoxAnnotator: React.FC<BoundingBoxAnnotatorProps> = ({ imageDataUrl, onSubmit, onCancel }) => {
  const [boxes, setBoxes] = useState<NormalizedBox[]>([]);
  const [draftBox, setDraftBox] = useState<NormalizedBox | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [activeMode, setActiveMode] = useState<SegmentationMode>('shaped');

  const wrapperRef = useRef<HTMLDivElement>(null);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);
  const currentPathRef = useRef<{ x: number; y: number }[]>([]);
  const draftPolygonRef = useRef<SVGPolygonElement>(null);
  const isDrawingPolyRef = useRef(false);

  const getNormalizedPoint = (clientX: number, clientY: number) => {
    const el = wrapperRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-box-id]')) return;
    const p = getNormalizedPoint(e.clientX, e.clientY);
    if (!p) return;
    
    if (!isDrawingPolyRef.current) {
      isDrawingPolyRef.current = true;
      currentPathRef.current = [p, p]; // Start point and cursor preview
      if (draftPolygonRef.current) {
        draftPolygonRef.current.style.display = 'block';
      }
    } else {
      // Add point before the cursor preview
      const path = currentPathRef.current;
      path.splice(path.length - 1, 0, p);
    }
    setSelectedId(null);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const p = getNormalizedPoint(e.clientX, e.clientY);
    if (!p) return;
    
    if (isDrawingPolyRef.current) {
      const path = currentPathRef.current;
      path[path.length - 1] = p; // Update preview cursor point
      if (draftPolygonRef.current) {
        const pts = path.map(pt => `${pt.x * 100},${pt.y * 100}`).join(' ');
        draftPolygonRef.current.setAttribute('points', pts);
      }
    }
  };

  const finalizePolygon = () => {
    if (!isDrawingPolyRef.current) return;
    const path = currentPathRef.current.slice(0, -1); // Remove cursor preview point
    if (path.length > 2) {
      const xs = path.map(pt => pt.x);
      const ys = path.map(pt => pt.y);
      const newBox: NormalizedBox = {
        id: `box-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label: `Caja ${boxes.length + 1}`,
        x: Math.min(...xs),
        y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys),
        mode: activeMode,
        path: path,
      };
      setBoxes((prev) => [...prev, newBox]);
      setSelectedId(newBox.id);
    }
    isDrawingPolyRef.current = false;
    currentPathRef.current = [];
    if (draftPolygonRef.current) {
      draftPolygonRef.current.setAttribute('points', '');
      draftPolygonRef.current.style.display = 'none';
    }
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    if (isDrawingPolyRef.current) {
      e.preventDefault();
      finalizePolygon();
    }
  };

  // Keyboard support to cancel polygon
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isDrawingPolyRef.current) {
        isDrawingPolyRef.current = false;
        currentPathRef.current = [];
        if (draftPolygonRef.current) {
          draftPolygonRef.current.setAttribute('points', '');
          draftPolygonRef.current.style.display = 'none';
        }
      } else if (e.key === 'Enter' && isDrawingPolyRef.current) {
        finalizePolygon();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [boxes.length, activeMode]);

  useEffect(() => {
    const onUp = () => {
      // Logic for handling global mouse up if necessary
    };
    window.addEventListener('mouseup', onUp);
    return () => window.removeEventListener('mouseup', onUp);
  }, [draftBox, boxes.length]);

  const updateBox = (id: string, updates: Partial<NormalizedBox>) => {
    setBoxes((prev) => prev.map((b) => (b.id === id ? { ...b, ...updates } : b)));
  };

  const deleteBox = (id: string) => {
    setBoxes((prev) => prev.filter((b) => b.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const handleSubmit = () => {
    if (!naturalSize || boxes.length === 0) return;
    const userBoxes: UserBoundingBox[] = boxes.map((b) => {
      const pxBox = [
        Math.round(b.x * naturalSize.w),
        Math.round(b.y * naturalSize.h),
        Math.round((b.x + b.w) * naturalSize.w),
        Math.round((b.y + b.h) * naturalSize.h),
      ] as [number, number, number, number];
      
      return {
        id: b.id,
        label: b.label || 'box',
        bbox: pxBox,
        mode: b.mode,
        path: b.path ? b.path.map(p => ({
          x: Math.round(p.x * naturalSize.w),
          y: Math.round(p.y * naturalSize.h)
        })) : undefined
      };
    });
    onSubmit(userBoxes);
  };

  const renderedBoxes = draftBox ? [...boxes, draftBox] : boxes;

  return (
    <div className="fixed inset-0 z-50 bg-[#000000] flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between py-6 px-12 border-b border-[#33333326] shrink-0">
        <div className="flex flex-col gap-1">
          <h2 className="text-[24px] font-bold font-manrope text-white">Marcá los Elementos</h2>
          <p className="text-[#8a8a8a] font-inter text-sm">
            Click y arrastrá sobre la imagen para dibujar una caja por cada elemento que quieras editar como capa.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-full bg-[#141414] border border-[#33333326] text-[#8a8a8a] hover:text-white hover:bg-[#1f1f1f] transition-colors cursor-pointer"
          >
            <span className="text-[12px] font-bold uppercase tracking-wider">Cancelar</span>
          </button>
          <button
            onClick={handleSubmit}
            disabled={boxes.length === 0}
            className="flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-[#ceabff] to-[#a371f7] text-black font-bold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Scissors className="w-4 h-4" />
            <span className="text-[12px] font-bold uppercase tracking-wider">
              Segmentar {boxes.length > 0 ? `(${boxes.length})` : ''}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            onClick={onCancel}
            className="w-10 h-10 rounded-full bg-[#141414] border border-[#33333326] flex items-center justify-center hover:bg-[#1f1f1f] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 flex min-h-0">
        {/* Image area */}
        <div className="flex-1 flex items-center justify-center p-8 bg-[#0a0a0a] relative overflow-hidden select-none">
          <div
            ref={wrapperRef}
            className="relative cursor-crosshair shadow-2xl"
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onDoubleClick={handleDoubleClick}
          >
            <img
              src={imageDataUrl}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
              }}
              className="block max-h-[calc(100vh-220px)] max-w-[calc(100vw-380px)] pointer-events-none"
            />
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
              {renderedBoxes.filter(b => b.path).map((box) => {
                const isSelected = selectedId === box.id;
                const isDraft = box.id === 'draft';
                const pointsStr = box.path!.map(p => `${p.x * 100},${p.y * 100}`).join(' ');
                return (
                  <polygon
                    key={`poly-${box.id}`}
                    points={pointsStr}
                    fill={isSelected ? 'rgba(206,171,255,0.2)' : isDraft ? 'rgba(206,171,255,0.15)' : 'rgba(206,171,255,0.1)'}
                    stroke={isSelected || isDraft ? '#CEABFF' : 'rgba(206,171,255,0.7)'}
                    strokeWidth="0.4"
                    strokeDasharray={isDraft ? "1,1" : "none"}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              <polygon
                ref={draftPolygonRef}
                points=""
                fill="rgba(206,171,255,0.15)"
                stroke="#CEABFF"
                strokeWidth="0.4"
                strokeDasharray="1,1"
                vectorEffect="non-scaling-stroke"
                style={{ display: 'none' }}
              />
            </svg>
            {renderedBoxes.map((box) => {
              const isSelected = selectedId === box.id;
              const isDraft = box.id === 'draft';
              const isLasso = !!box.path;
              
              return (
                <div
                  key={box.id}
                  data-box-id={box.id}
                  onMouseDown={(e) => {
                    if (isDraft) return;
                    e.stopPropagation();
                    setSelectedId(box.id);
                  }}
                  className={`absolute transition-colors ${
                    isDraft
                      ? 'pointer-events-none'
                      : 'cursor-pointer'
                  } ${
                    !isLasso ? (
                      isDraft
                        ? 'border-2 border-[#CEABFF] bg-[#CEABFF]/15 border-dashed'
                        : isSelected
                        ? 'border-2 border-[#CEABFF] bg-[#CEABFF]/20'
                        : 'border-2 border-[#CEABFF]/70 bg-[#CEABFF]/10 hover:border-[#CEABFF]'
                    ) : '' // Lasso visuals are handled by SVG, just need the interaction box
                  }`}
                  style={{
                    left: `${box.x * 100}%`,
                    top: `${box.y * 100}%`,
                    width: `${box.w * 100}%`,
                    height: `${box.h * 100}%`,
                  }}
                >
                  {!isDraft && (
                    <span
                      className={`absolute -top-6 left-0 text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap ${
                        isSelected ? 'bg-[#CEABFF] text-black' : 'bg-[#CEABFF]/80 text-black'
                      }`}
                    >
                      {box.label}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Side panel: box list */}
        <div className="w-[340px] shrink-0 border-l border-[#33333326] bg-[#101010] flex flex-col">
          <div className="px-4 py-4 border-b border-[#33333326] flex flex-col gap-3">
            <div className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider">
              Flujo de Segmentación
            </div>
            
            {/* Paso 1: Textos */}
            <div 
              onClick={() => setActiveMode('text')}
              className={`flex flex-col gap-1.5 p-3 rounded-md transition-colors border cursor-pointer ${
                activeMode === 'text'
                  ? 'bg-[#1f1430] border-[#CEABFF]'
                  : 'bg-[#141414] border-[#33333326] hover:bg-[#1a1a1a]'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={`flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-bold ${activeMode === 'text' ? 'bg-[#CEABFF] text-black' : 'bg-[#333] text-white'}`}>1</span>
                <Type className={`w-3.5 h-3.5 ${activeMode === 'text' ? 'text-[#CEABFF]' : 'text-[#8a8a8a]'}`} />
                <span className={`text-[11px] font-bold ${activeMode === 'text' ? 'text-white' : 'text-[#8a8a8a]'}`}>Paso 1: Textos (Lazo)</span>
              </div>
              <p className={`text-[10px] leading-relaxed pl-6 ${activeMode === 'text' ? 'text-[#a0a0a0]' : 'text-[#555]'}`}>
                Textos sin contenedor sueltos sobre el AD
              </p>
            </div>

            {/* Paso 2: Siluetas */}
            <div 
              onClick={() => setActiveMode('shaped')}
              className={`flex flex-col gap-1.5 p-3 rounded-md transition-colors border cursor-pointer ${
                activeMode === 'shaped'
                  ? 'bg-[#1f1430] border-[#CEABFF]'
                  : 'bg-[#141414] border-[#33333326] hover:bg-[#1a1a1a]'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={`flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-bold ${activeMode === 'shaped' ? 'bg-[#CEABFF] text-black' : 'bg-[#333] text-white'}`}>2</span>
                <Scissors className={`w-3.5 h-3.5 ${activeMode === 'shaped' ? 'text-[#CEABFF]' : 'text-[#8a8a8a]'}`} />
                <span className={`text-[11px] font-bold ${activeMode === 'shaped' ? 'text-white' : 'text-[#8a8a8a]'}`}>Paso 2: Siluetas (Lazo)</span>
              </div>
              <p className={`text-[10px] leading-relaxed pl-6 ${activeMode === 'shaped' ? 'text-[#a0a0a0]' : 'text-[#555]'}`}>
                Botones con sombra, productos, sujetos. Usa Alpha Matting neuronal para preservar sombras, brillos y transparencias. Seleccioná el contorno con el lazo poligonal.
              </p>
            </div>
          </div>
          
          <div className="px-4 py-3 border-b border-[#33333326]">
            <div className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider">
              Cajas dibujadas ({boxes.length})
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {boxes.length === 0 && (
              <div className="text-[#555] text-[12px] text-center py-12 px-4">
                Dibujá tu primera caja sobre la imagen.
              </div>
            )}
            {boxes.map((box, i) => {
              const isSelected = selectedId === box.id;
              return (
                <div
                  key={box.id}
                  onClick={() => setSelectedId(box.id)}
                  className={`flex flex-col gap-2 p-3 rounded-md cursor-pointer transition-colors mb-1 ${
                    isSelected
                      ? 'bg-[#1f1430] border border-[#CEABFF]'
                      : 'hover:bg-[#1a1a1a] border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[#8a8a8a] text-[10px] font-mono shrink-0 w-5">{i + 1}</span>
                    <input
                      type="text"
                      value={box.label}
                      onChange={(e) => updateBox(box.id, { label: e.target.value })}
                      onClick={(e) => e.stopPropagation()}
                      className="flex-1 bg-transparent border-b border-transparent focus:border-[#CEABFF] outline-none text-[12px] text-white font-medium pb-0.5"
                      placeholder="Nombre..."
                    />
                    <button
                      onClick={(e) => { e.stopPropagation(); deleteBox(box.id); }}
                      className="p-1 hover:bg-red-500/20 rounded text-[#8a8a8a] hover:text-red-400 transition-colors"
                      title="Eliminar"
                    >
                      <Trash className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex gap-1.5 pl-7">
                    <div className="text-[10px] text-[#8a8a8a] uppercase font-bold tracking-wider py-1 px-1 flex items-center gap-1">
                      {box.mode === 'shaped' ? <Scissors className="w-3 h-3" /> : <Type className="w-3 h-3" />}
                      {box.mode === 'shaped' ? 'Modo: Silueta' : 'Modo: Texto'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="px-4 py-3 border-t border-[#33333326] bg-[#0a0a0a]">
            <p className="text-[#555] text-[10px] leading-relaxed">
              <span className="text-[#a0a0a0] font-bold">Silueta</span> (default): SAM 3.1 + edge-aware refinement. Para logos, badges, iconos, vectores UI, tarjetas, banners — cualquier elemento con bordes definidos.
              <br />
              <span className="text-[#a0a0a0] font-bold">Texto</span>: para letras flotando sobre foto compleja (donde Silueta corta el fondo junto con las letras). Inpinta la zona y extrae solo lo que difiere — letras con anti-aliasing perfecto, sin halo.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BoundingBoxAnnotator;
