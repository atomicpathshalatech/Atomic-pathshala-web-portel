"use client";

import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  BookOpen,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  anchorHighlightToPdfIndex,
  buildPdfTextIndex,
  type HighlightCategory,
  type IndexedPdfBox,
  type PdfTextItemLike,
} from "@/lib/ncert/pdf-highlight-anchoring";
import {
  NcertHighlightCategoryBar,
  NcertPdfHighlightOverlay,
  type PdfOverlayHighlightItem,
} from "./NcertPdfHighlightOverlay";

interface Props {
  documentId: string;
  fileUrl?: string;
  pageNumber: number;
  totalPages: number;
  showHighlights?: boolean;
  onPageChange?: (newPage: number) => void;
}

/**
 * Pixels drawn per CSS pixel. At least 1.5 even on a plain (1×) laptop
 * screen: the page is then drawn finer than shown, so small textbook print
 * and Hindi matras stay crisp instead of soft. Capped to keep memory sane.
 */
function outputScale() {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  return Math.min(3, Math.max(1.5, dpr));
}

/** Rendered pages kept for instant flips — only the most recent few. */
const MAX_CACHED_PAGES = 8;
function trimCache(cache: Map<string, unknown>) {
  while (cache.size > MAX_CACHED_PAGES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Where pdf.js finds its CJK maps and the 14 standard PDF fonts. Served from
 * our own origin (copied into public/pdfjs by scripts/copy-pdf-worker.js at
 * install, matching the installed version) instead of a public CDN — a CDN
 * fetch per page made the reader slow on weak networks and left Hindi / fonts
 * the PDF doesn't embed blank or boxed when the CDN was slow or blocked. */
const PDF_ASSET_BASE = "/pdfjs";

export function NcertOriginalPageViewer({
  documentId,
  fileUrl,
  pageNumber,
  totalPages,
  showHighlights = false,
  onPageChange,
}: Props) {
  const [scale, setScale] = useState<number>(1.25);
  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Smart Highlights overlay state (anchored directly onto original PDF canvas)
  const [rawHighlights, setRawHighlights] = useState<Omit<PdfOverlayHighlightItem, "rects" | "anchored">[]>([]);
  const [highlightsLoading, setHighlightsLoading] = useState<boolean>(false);
  const [pageTextIndex, setPageTextIndex] = useState<{ fullNormText: string; boxes: IndexedPdfBox[] } | null>(null);
  const [visibleCategories, setVisibleCategories] = useState<Record<HighlightCategory, boolean>>({
    PYQ_ASKED: true,
    PREDICTION_2027: true,
    CORE_CONCEPT: true,
    FIGURE_TABLE: true,
  });
  const [openHighlightId, setOpenHighlightId] = useState<string | null>(null);
  const highlightsCacheRef = useRef<Map<string, Omit<PdfOverlayHighlightItem, "rects" | "anchored">[]>>(new Map());
  const textIndexCacheRef = useRef<Map<string, { fullNormText: string; boxes: IndexedPdfBox[] }>>(new Map());

  // Transition state
  const [displayedPage, setDisplayedPage] = useState<number>(pageNumber);
  const [isTransitioning, setIsTransitioning] = useState<boolean>(false);
  const [turnDirection, setTurnDirection] = useState<"next" | "prev">("next");

  // Dual canvas refs for seamless double buffering
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Scrollable viewing stage — pinch/wheel zoom gestures are captured here,
  // scoped to just this PDF area (see gesture useEffect below).
  const stageRef = useRef<HTMLDivElement | null>(null);
  // Latest scale, readable from native event listeners without re-binding them on every render.
  const scaleRef = useRef<number>(scale);

  // PDF.js references
  const pdfDocRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const prevPageRef = useRef<number>(pageNumber);

  // In-memory page image cache for instant flip
  const pageCacheRef = useRef<Map<string, { canvas: HTMLCanvasElement; width: number; height: number }>>(new Map());

  // The file streamed through our server — the "open in new tab" link and the
  // fallback when the direct storage link can't be read from the browser.
  // (fileUrl is no longer needed here: the route resolves the file itself.)
  void fileUrl;
  const pdfUrl = `/api/ncert/document/${documentId}/pdf`;
  // Scale the visible size was last drawn at; a zoom shows the canvas
  // stretched at once and redraws it sharp a moment later.
  const renderedScaleRef = useRef<number>(scale);

  // Helper to render a specific page directly to a canvas
  const renderDirect = useCallback(
    async (doc: any, pageNum: number, currentScale: number, targetCanvas: HTMLCanvasElement | null) => {
      if (!doc || !targetCanvas) return;

      // Pinch/wheel zoom can request many scale changes per second — cancel
      // whatever was mid-render on this canvas so two renders never race to
      // draw onto it (previously only an issue in theory, since the +/-
      // buttons couldn't be clicked fast enough to trigger it).
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // no-op
        }
      }

      // A cached copy at this scale (the page was preloaded): show it at once.
      const cached = pageCacheRef.current.get(`${pageNum}_${currentScale}`);
      const ctx = targetCanvas.getContext("2d");
      if (!ctx) return;
      const dpr = outputScale();
      if (cached) {
        targetCanvas.width = cached.width;
        targetCanvas.height = cached.height;
        targetCanvas.style.width = `${cached.width / dpr}px`;
        targetCanvas.style.height = `${cached.height / dpr}px`;
        ctx.drawImage(cached.canvas, 0, 0);
        if (targetCanvas === activeCanvasRef.current) renderedScaleRef.current = currentScale;
        const textCacheKey = `${documentId}:${pageNum}`;
        if (textIndexCacheRef.current.has(textCacheKey)) {
          setPageTextIndex(textIndexCacheRef.current.get(textCacheKey) || null);
        } else {
          try {
            const p = await doc.getPage(pageNum);
            const tc = await p.getTextContent();
            const unscaled = p.getViewport({ scale: 1.0 });
            const idx = buildPdfTextIndex((tc?.items || []) as PdfTextItemLike[], unscaled);
            textIndexCacheRef.current.set(textCacheKey, idx);
            setPageTextIndex(idx);
          } catch {
            // Non-fatal
          }
        }
        return;
      }

      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: currentScale * dpr });

      // Extract & cache unscaled PDF text-item coordinates for Smart Highlight anchoring
      const textCacheKey = `${documentId}:${pageNum}`;
      if (!textIndexCacheRef.current.has(textCacheKey)) {
        try {
          const textContent = await page.getTextContent();
          const unscaled = page.getViewport({ scale: 1.0 });
          const idx = buildPdfTextIndex(
            (textContent?.items || []) as PdfTextItemLike[],
            unscaled
          );
          textIndexCacheRef.current.set(textCacheKey, idx);
          setPageTextIndex(idx);
        } catch {
          // Non-fatal: PDF canvas still renders cleanly
        }
      } else {
        setPageTextIndex(textIndexCacheRef.current.get(textCacheKey) || null);
      }

      // Draw off-screen, then swap in one step — the visible page never
      // goes blank or half-drawn while a new size renders.
      const work = document.createElement("canvas");
      work.width = viewport.width;
      work.height = viewport.height;
      const workCtx = work.getContext("2d");
      if (!workCtx) return;

      const task = page.render({ canvasContext: workCtx, viewport });
      renderTaskRef.current = task;
      try {
        await task.promise;
      } catch (err: any) {
        if (err?.name !== "RenderingCancelledException") throw err;
        return;
      }

      targetCanvas.width = viewport.width;
      targetCanvas.height = viewport.height;
      targetCanvas.style.width = `${viewport.width / dpr}px`;
      targetCanvas.style.height = `${viewport.height / dpr}px`;
      ctx.drawImage(work, 0, 0);
      if (targetCanvas === activeCanvasRef.current) renderedScaleRef.current = currentScale;
      pageCacheRef.current.set(`${pageNum}_${currentScale}`, { canvas: work, width: work.width, height: work.height });
      trimCache(pageCacheRef.current);
    },
    []
  );

  // Background Preloader
  const preloadPage = useCallback(async (doc: any, pageNum: number, currentScale: number) => {
    if (!doc || pageNum < 1 || pageNum > doc.numPages) return;
    const cacheKey = `${pageNum}_${currentScale}`;
    if (pageCacheRef.current.has(cacheKey)) return;

    try {
      const page = await doc.getPage(pageNum);
      const offscreen = document.createElement("canvas");
      const ctx = offscreen.getContext("2d");
      if (!ctx) return;

      const viewport = page.getViewport({ scale: currentScale * outputScale() });
      offscreen.width = viewport.width;
      offscreen.height = viewport.height;

      await page.render({ canvasContext: ctx, viewport }).promise;
      pageCacheRef.current.set(cacheKey, {
        canvas: offscreen,
        width: viewport.width,
        height: viewport.height,
      });
      trimCache(pageCacheRef.current);
    } catch {
      // Preloading error ignored
    }
  }, []);

  // Calculate optimal fit-to-screen scale so the whole A4 page is visible cleanly
  const calculateFitScale = useCallback((page: any) => {
    if (!containerRef.current || !page) return 1.0;
    const container = containerRef.current;
    const availWidth = Math.max(280, container.clientWidth - 28);
    const availHeight = Math.max(380, container.clientHeight - 72);
    const unscaled = page.getViewport({ scale: 1.0 });
    const scaleX = availWidth / unscaled.width;
    const scaleY = availHeight / unscaled.height;
    const fit = Math.min(scaleX, scaleY);
    return Math.max(0.6, Math.min(2.0, Number(fit.toFixed(2))));
  }, []);

  // 1. Initial Load of PDF Document
  useEffect(() => {
    let isCancelled = false;
    setInitialLoading(true);
    setError(null);

    async function loadPdfDocument() {
      try {
        const pdfjsLib = await import("pdfjs-dist");
        pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const assets = PDF_ASSET_BASE;
        const open = (url: string) =>
          pdfjsLib.getDocument({
            url,
            cMapUrl: `${assets}/cmaps/`,
            cMapPacked: true,
            standardFontDataUrl: `${assets}/standard_fonts/`,
            // Fetch only the parts of the file the shown pages need (byte
            // ranges) rather than the whole chapter before page 1 appears.
            disableAutoFetch: true,
            // Without this pdf.js keeps the first, whole-file request
            // streaming in the background alongside the ranges — a 35 MB
            // chapter was downloaded in full anyway. With it, that request
            // is dropped as soon as the server confirms ranges.
            disableStream: true,
            rangeChunkSize: 256 * 1024,
          }).promise;

        // Direct storage link first — but only when the browser may read it
        // in parts. Chapter PDFs run to 35 MB; if storage doesn't let the
        // page see Content-Range (its CORS settings), pdf.js would pull the
        // whole file, and our own ranged streaming route is faster.
        let doc: any;
        // Versioned streaming URL (long browser cache); the plain route if
        // the lookup fails.
        let streamUrl = pdfUrl;
        try {
          const res = await fetch(`${pdfUrl}?as=url`);
          const json = res.ok ? await res.json() : null;
          if (typeof json?.streamUrl === "string") streamUrl = json.streamUrl;
          if (!json?.url) throw new Error("no direct link");
          const probe = await fetch(json.url, { headers: { Range: "bytes=0-0" } });
          probe.body?.cancel().catch(() => {});
          if (probe.status !== 206 || !probe.headers.get("content-range")) {
            throw new Error("direct link can't be read in parts");
          }
          doc = await open(json.url);
        } catch (directErr) {
          if (isCancelled) return;
          console.info("[NcertOriginalPageViewer] streaming through the site:", directErr instanceof Error ? directErr.message : directErr);
          doc = await open(streamUrl);
        }
        if (!isCancelled) {
          pdfDocRef.current = doc;
          const page = await doc.getPage(pageNumber);
          const autoScale = calculateFitScale(page);
          setScale(autoScale);

          await renderDirect(doc, pageNumber, autoScale, activeCanvasRef.current);
          setDisplayedPage(pageNumber);
          setInitialLoading(false);

          // Preload the pages on either side in the background
          if (pageNumber < (totalPages || doc.numPages)) {
            preloadPage(doc, pageNumber + 1, autoScale);
          }
          if (pageNumber > 1) {
            preloadPage(doc, pageNumber - 1, autoScale);
          }
        }
      } catch (err: any) {
        if (!isCancelled) {
          console.warn("[NcertOriginalPageViewer] PDF Load error:", err);
          setError("Could not load original NCERT PDF file.");
          setInitialLoading(false);
        }
      }
    }

    loadPdfDocument();

    return () => {
      isCancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
      }
    };
  }, [pdfUrl, documentId, calculateFitScale]);

  // 2. Handle Smooth Page Transitions when pageNumber changes
  useEffect(() => {
    if (!pdfDocRef.current || initialLoading) return;
    if (pageNumber === displayedPage) return;

    const direction = pageNumber > prevPageRef.current ? "next" : "prev";
    setTurnDirection(direction);
    prevPageRef.current = pageNumber;

    let isSubscribed = true;

    async function executePageTurn() {
      const doc = pdfDocRef.current;
      if (!doc) return;

      try {
        const bufferCanvas = bufferCanvasRef.current;
        const activeCanvas = activeCanvasRef.current;
        if (!bufferCanvas || !activeCanvas) return;

        // Render target page on buffer canvas first while active canvas remains visible
        await renderDirect(doc, pageNumber, scale, bufferCanvas);

        if (!isSubscribed) return;

        // Trigger smooth hardware-accelerated page turn animation
        setIsTransitioning(true);

        setTimeout(() => {
          if (!isSubscribed) return;
          // Copy buffer canvas contents to active canvas seamlessly
          const activeCtx = activeCanvas.getContext("2d");
          if (activeCtx) {
            activeCanvas.width = bufferCanvas.width;
            activeCanvas.height = bufferCanvas.height;
            activeCanvas.style.width = bufferCanvas.style.width;
            activeCanvas.style.height = bufferCanvas.style.height;
            activeCtx.drawImage(bufferCanvas, 0, 0);
            renderedScaleRef.current = scale;
          }

          setDisplayedPage(pageNumber);
          setIsTransitioning(false);

          // Preload the next two pages in the reading direction
          for (const step of [1, 2]) {
            const target = direction === "next" ? pageNumber + step : pageNumber - step;
            if (target >= 1 && target <= (totalPages || doc.numPages)) {
              preloadPage(doc, target, scale);
            }
          }
        }, 160); // matches the CSS transition below
      } catch (err) {
        console.error("[NcertOriginalPageViewer] Page turn error:", err);
        setIsTransitioning(false);
        setDisplayedPage(pageNumber);
      }
    }

    executePageTurn();

    return () => {
      isSubscribed = false;
    };
  }, [pageNumber, scale, initialLoading, renderDirect, totalPages, preloadPage, displayedPage]);

  // 3. Zoom: stretch the drawn page to the new size at once (smooth during a
  // pinch), then redraw it sharp once the zoom has paused — instead of a
  // full re-render on every step, which made pinching stutter.
  useEffect(() => {
    if (!pdfDocRef.current || initialLoading || isTransitioning) return;
    const canvas = activeCanvasRef.current;
    if (canvas && canvas.width > 0 && renderedScaleRef.current !== scale) {
      const ratio = scale / renderedScaleRef.current;
      const dpr = outputScale();
      canvas.style.width = `${(canvas.width / dpr) * ratio}px`;
      canvas.style.height = `${(canvas.height / dpr) * ratio}px`;
    }
    const timer = setTimeout(() => {
      if (pdfDocRef.current) {
        renderDirect(pdfDocRef.current, displayedPage, scale, activeCanvasRef.current);
      }
    }, 140);
    return () => clearTimeout(timer);
  }, [scale, displayedPage, initialLoading, isTransitioning, renderDirect]);

  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  // 4. Pinch-to-zoom, double-tap-to-zoom, and trackpad/ctrl+wheel zoom —
  // scoped to the PDF stage only. These use native (non-passive) listeners
  // because React's synthetic wheel/touch handlers are passive by default,
  // so calling preventDefault() inside a React onWheel/onTouchMove handler
  // is silently ignored — which is exactly why, before this, a two-finger
  // trackpad pinch or a mobile pinch fell through to the BROWSER's own
  // page-wide zoom instead of zooming just this PDF page.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const clampScale = (s: number) => Math.max(0.6, Math.min(3, Number(s.toFixed(2))));
    let rafId: number | null = null;
    let pendingScale: number | null = null;

    const flushScale = () => {
      rafId = null;
      if (pendingScale != null) {
        setScale(pendingScale);
        pendingScale = null;
      }
    };

    const queueScale = (next: number) => {
      pendingScale = clampScale(next);
      if (rafId == null) {
        rafId = requestAnimationFrame(flushScale);
      }
    };

    // Trackpad pinch is reported by browsers as `wheel` events with
    // ctrlKey=true — intercepting only that (not plain scroll) keeps normal
    // two-finger scrolling of the page untouched. Wheel events fire far less
    // often than touchmove, so this commits straight to `setScale` (no rAF
    // queue) for an immediately-responsive zoom instead of waiting a frame.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.01);
      setScale(clampScale(scaleRef.current * factor));
    };

    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    const touchDistance = (touches: TouchList) => {
      const a = touches[0];
      const b = touches[1];
      if (!a || !b) return 0;
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinchStartDist = touchDistance(e.touches);
        pinchStartScale = scaleRef.current;
      } else if (e.touches.length === 1) {
        const touch = e.touches[0];
        if (!touch) return;
        const now = Date.now();
        const isDoubleTap =
          now - lastTapTime < 320 && Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) < 40;
        if (isDoubleTap) {
          e.preventDefault();
          const target = scaleRef.current > 1.35 ? 1.0 : Math.min(2.2, scaleRef.current + 0.85);
          setScale(clampScale(target));
          lastTapTime = 0;
        } else {
          lastTapTime = now;
          lastTapX = touch.clientX;
          lastTapY = touch.clientY;
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        const factor = touchDistance(e.touches) / pinchStartDist;
        queueScale(pinchStartScale * factor);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchStartDist = 0;
    };

    stage.addEventListener("wheel", onWheel, { passive: false });
    stage.addEventListener("touchstart", onTouchStart, { passive: false });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd, { passive: false });
    stage.addEventListener("touchcancel", onTouchEnd, { passive: false });

    return () => {
      if (rafId != null) cancelAnimationFrame(rafId);
      stage.removeEventListener("wheel", onWheel);
      stage.removeEventListener("touchstart", onTouchStart);
      stage.removeEventListener("touchmove", onTouchMove);
      stage.removeEventListener("touchend", onTouchEnd);
      stage.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);

  // Fullscreen toggle
  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Fetch approved Smart Highlights for the active page when overlay is enabled
  useEffect(() => {
    setOpenHighlightId(null);
    if (!showHighlights) return;
    const key = `${documentId}:${displayedPage}`;
    const cached = highlightsCacheRef.current.get(key);
    if (cached) {
      setRawHighlights(cached);
      return;
    }
    let alive = true;
    setHighlightsLoading(true);
    fetch(`/api/ncert/chapter/${documentId}/page/${displayedPage}/highlights`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!alive) return;
        const list = Array.isArray(json?.highlights) ? json.highlights : [];
        highlightsCacheRef.current.set(key, list);
        setRawHighlights(list);
      })
      .catch(() => {
        if (alive) setRawHighlights([]);
      })
      .finally(() => {
        if (alive) setHighlightsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [documentId, displayedPage, showHighlights]);

  const anchoredHighlights = useMemo<PdfOverlayHighlightItem[]>(() => {
    if (!showHighlights || rawHighlights.length === 0) return [];
    return rawHighlights.map((hl) => {
      if (!pageTextIndex) {
        return { ...hl, rects: [], anchored: false };
      }
      const res = anchorHighlightToPdfIndex(hl.quote, pageTextIndex);
      return { ...hl, rects: res.rects, anchored: res.anchored };
    });
  }, [showHighlights, rawHighlights, pageTextIndex]);

  const toggleCategory = useCallback((cat: HighlightCategory) => {
    setVisibleCategories((prev) => ({ ...prev, [cat]: !prev[cat] }));
  }, []);

  return (
    <div
      ref={containerRef}
      className={`flex flex-col h-full bg-slate-900 overflow-hidden select-none relative ${
        isFullscreen ? "p-0" : ""
      }`}
    >
      {/* 1. TOP VIEWER TOOLBAR */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-950 px-3 text-xs text-slate-300">
        {/* Left: Book Badge */}
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-950/80 border border-emerald-800/80 text-emerald-400 font-semibold text-[11px]">
            <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
            <span>Official NCERT Textbook</span>
          </span>
          <span className="hidden sm:inline-block text-[11px] text-slate-400 font-medium">
            Page {displayedPage} of {totalPages || 1}
          </span>
        </div>

        {/* Center / Right: Zoom & Navigation Controls */}
        <div className="flex items-center gap-1">
          {/* Quick Page Prev/Next inside Toolbar */}
          {onPageChange && (
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 mr-2">
              <button
                type="button"
                disabled={displayedPage <= 1 || isTransitioning}
                onClick={() => onPageChange(displayedPage - 1)}
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-all"
                title="Previous Page (Smooth Flip)"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-mono text-[11px] font-bold text-slate-300">
                {displayedPage} / {totalPages || 1}
              </span>
              <button
                type="button"
                disabled={displayedPage >= (totalPages || 1) || isTransitioning}
                onClick={() => onPageChange(displayedPage + 1)}
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-all"
                title="Next Page (Smooth Flip)"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Zoom Controls */}
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.75, Number((s - 0.2).toFixed(2))))}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
            title="Zoom out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <span className="font-mono text-[11px] font-semibold px-1 text-slate-400 w-11 text-center">
            {Math.round(scale * 100)}%
          </span>

          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.2).toFixed(2))))}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
            title="Zoom in"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={async () => {
              if (pdfDocRef.current) {
                try {
                  const page = await pdfDocRef.current.getPage(displayedPage);
                  const fit = calculateFitScale(page);
                  setScale(fit);
                } catch {
                  setScale(1.0);
                }
              }
            }}
            className="px-2 py-1 text-[11px] font-medium text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors"
            title="Fit to page"
          >
            Fit
          </button>

          <div className="h-4 w-px bg-slate-800 mx-1" />

          {/* Open Original PDF in New Window */}
          <a
            href={pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
            title="Open Original PDF in New Tab"
          >
            <ExternalLink className="w-4 h-4" />
          </a>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* 1b. SMART HIGHLIGHTS CATEGORY & FILTER BAR (when enabled) */}
      {showHighlights && (
        <NcertHighlightCategoryBar
          items={anchoredHighlights}
          visibleCategories={visibleCategories}
          onToggleCategory={toggleCategory}
          loading={highlightsLoading}
        />
      )}

      {/* 2. MAIN BOOK VIEWING WORKSPACE WITH SMOOTH 3D PAGE-FLIP CONTAINER */}
      <div
        ref={stageRef}
        className="flex-1 overflow-auto flex justify-center items-start p-3 sm:p-6 bg-slate-900/90 relative"
        style={{ touchAction: "pan-x pan-y" }}
      >
        {/* Initial PDF Loading State */}
        {initialLoading && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/90 backdrop-blur-sm space-y-3">
            <div className="flex items-center gap-2.5 text-emerald-400 font-bold text-sm">
              <span className="material-symbols-outlined animate-spin text-2xl">
                progress_activity
              </span>
              <span>Loading Original NCERT Book...</span>
            </div>
            <p className="text-xs text-slate-400">Loading high-resolution textbook pages</p>
          </div>
        )}

        {/* Error Fallback */}
        {error && !initialLoading && (
          <div className="p-8 text-center max-w-md bg-slate-950 rounded-2xl border border-rose-900/60 shadow-xl space-y-3 my-12 text-slate-200">
            <span className="material-symbols-outlined text-rose-500 text-4xl">
              warning
            </span>
            <p className="text-sm font-semibold">{error}</p>
            <button
              onClick={() => {
                if (pdfDocRef.current) {
                  renderDirect(pdfDocRef.current, pageNumber, scale, activeCanvasRef.current);
                }
              }}
              className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-colors"
            >
              Retry Loading PDF
            </button>
          </div>
        )}

        {/* Dual-Canvas Page-Turn Stage */}
        <div
          className="relative max-w-full perspective-1000 transition-all duration-300 flex flex-col items-center"
          style={{ perspective: "1200px" }}
        >
          {/* Active / Current Page Canvas Container */}
          <div
            onClick={() => setOpenHighlightId(null)}
            className={`relative bg-white shadow-[0_20px_50px_rgba(0,0,0,0.5)] rounded-sm border border-slate-700/80 overflow-visible transition-all duration-150 ease-out origin-center ${
              isTransitioning
                ? turnDirection === "next"
                  ? "opacity-40 scale-[0.98] -translate-x-3 rotate-y-[-6deg]"
                  : "opacity-40 scale-[0.98] translate-x-3 rotate-y-[6deg]"
                : "opacity-100 scale-100 translate-x-0 rotate-y-0"
            }`}
          >
            {/* Book Spine Shadow Overlay for authentic textbook depth */}
            <div className="absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/10 via-black/5 to-transparent pointer-events-none z-10" />
            <div className="absolute inset-y-0 right-0 w-3 bg-gradient-to-l from-black/10 via-black/5 to-transparent pointer-events-none z-10" />

            <canvas ref={activeCanvasRef} className="block mx-auto" />

            {showHighlights && (
              <NcertPdfHighlightOverlay
                items={anchoredHighlights}
                visibleCategories={visibleCategories}
                openId={openHighlightId}
                onSelectId={setOpenHighlightId}
              />
            )}
          </div>

          {/* Buffer Canvas (Hidden offscreen during render, used for seamless double buffering) */}
          <canvas ref={bufferCanvasRef} className="hidden" />

          {/* Bottom Page Indicator Badge */}
          <div className="mt-3 flex items-center gap-2 text-[11px] font-semibold text-slate-400 bg-slate-950/90 px-3.5 py-1.5 rounded-full border border-slate-800 shadow-md">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span>Original NCERT Page {displayedPage} of {totalPages || 1}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
