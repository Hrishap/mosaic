"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { centerOffset, fitScale } from "./stageMath";
import css from "./Stage.module.css";

const ScaleContext = createContext(1);
const RectContext = createContext<() => { left: number; top: number }>(() => ({ left: 0, top: 0 }));

export const useStageScale = () => useContext(ScaleContext);
export const useStageRect = () => useContext(RectContext);

type Viewport = { w: number; h: number; ready: boolean };

// First render uses the design size so server and client markup match; real size lands after mount.
export function useViewport(): Viewport {
  const [vp, setVp] = useState<Viewport>({ w: 1440, h: 900, ready: false });
  useEffect(() => {
    const read = () => setVp({ w: window.innerWidth, h: window.innerHeight, ready: true });
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return vp;
}

export function Stage({ viewport, children }: { viewport: Viewport; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const scale = fitScale(viewport.w, viewport.h);
  const { left, top } = centerOffset(viewport.w, viewport.h, scale);
  const getRect = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    return { left: r?.left ?? 0, top: r?.top ?? 0 };
  }, []);
  return (
    <ScaleContext.Provider value={scale}>
      <RectContext.Provider value={getRect}>
        <div ref={ref} tabIndex={-1} className={css.stage} data-stage-scale={scale} style={{ left, top, transform: `scale(${scale})`, visibility: viewport.ready ? "visible" : "hidden" }}>
          {children}
        </div>
      </RectContext.Provider>
    </ScaleContext.Provider>
  );
}
