"use client";

import React, { useEffect, useRef } from "react";

export interface DraggableStagePollBoxProps {
  stageWidth: number;
  stageHeight: number;
  pos: { x: number; y: number } | null;
  setPos: React.Dispatch<React.SetStateAction<{ x: number; y: number } | null>>;
  children: React.ReactNode;
}

export function DraggableStagePollBox({
  stageWidth,
  stageHeight,
  pos,
  setPos,
  children,
}: DraggableStagePollBoxProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const clampPos = (x: number, y: number) => {
    const w = boxRef.current?.offsetWidth ?? 264;
    const h = boxRef.current?.offsetHeight ?? 240;
    const maxX = Math.max(8, stageWidth - w - 8);
    const maxY = Math.max(8, stageHeight - h - 8);
    return {
      x: Math.max(8, Math.min(maxX, x)),
      y: Math.max(8, Math.min(maxY, y)),
    };
  };

  // Initialize at Lower Center of presentation area, and re-clamp on resize/state transition
  useEffect(() => {
    if (!stageWidth || !stageHeight) return;
    const w = boxRef.current?.offsetWidth ?? 264;
    const h = boxRef.current?.offsetHeight ?? 240;

    if (!pos) {
      const initX = Math.max(8, Math.round((stageWidth - w) / 2));
      const initY = Math.max(8, stageHeight - h - 14);
      setPos({ x: initX, y: initY });
    } else {
      const clamped = clampPos(pos.x, pos.y);
      if (clamped.x !== pos.x || clamped.y !== pos.y) {
        setPos(clamped);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageWidth, stageHeight, pos?.x, pos?.y]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (
      target.closest("button") ||
      target.closest("input") ||
      target.closest("textarea") ||
      target.closest("select") ||
      target.closest("a")
    ) {
      return;
    }
    if (!target.closest('[data-poll-drag-handle="true"]')) {
      return;
    }
    e.stopPropagation();
    const currentX = pos?.x ?? Math.max(8, Math.round((stageWidth - 264) / 2));
    const currentY = pos?.y ?? Math.max(8, stageHeight - 250);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: currentX,
      origY: currentY,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos(clampPos(dragRef.current.origX + dx, dragRef.current.origY + dy));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      e.stopPropagation();
      dragRef.current = null;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  const fallbackX = Math.max(8, Math.round((stageWidth - 264) / 2));
  const fallbackY = Math.max(8, stageHeight - 250);

  return (
    <div
      ref={boxRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        position: "absolute",
        left: `${pos ? pos.x : fallbackX}px`,
        top: `${pos ? pos.y : fallbackY}px`,
        zIndex: 45,
        touchAction: "none",
      }}
      className="select-none"
    >
      {children}
    </div>
  );
}
