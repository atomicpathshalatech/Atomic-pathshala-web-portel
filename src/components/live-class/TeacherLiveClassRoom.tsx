"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useBackNavigation, useBlockBrowserBack } from "@/lib/navigation/useBackNavigation";
import { registerBackGuard } from "@/lib/navigation/back-guards";
import {
  CanvasEngine,
  type StrokeObject,
  type CanvasTool,
  TEXT_FONT_SCALE,
  VIRTUAL_WIDTH,
  VIRTUAL_HEIGHT,
  ERASER_SIZES,
} from "@/lib/canvas/canvas-engine";
import { BoardSaveQueue } from "@/lib/whiteboard/board-save-queue";
import { openStageLink, STAGE_LINK_PING_MS, type BoardView, type StageLinkMessage } from "@/lib/live-class/stage-link";
import {
  SHAPE_DEFS,
  CHEM_SUBCATEGORY_LABELS,
  CHEM_SUBCATEGORY_ORDER,
  type ShapeCategory,
  type ChemSubcategory,
} from "@/lib/canvas/shapes/registry";
import { getPusherClient } from "@/lib/realtime/pusher-client";
import { sessionChannel, teacherChannel, WB_EVENTS } from "@/lib/realtime/events";
import { VideoStrip } from "@/components/live-class/VideoStrip";
import { LeaderboardPopup, YouTubeBadge, isPublishedLeaderboard, type PublishedLeaderboard } from "@/components/live-class/LeaderboardPopup";
import type { TeacherConnectedStudent } from "@/components/live-class/LiveVideoCallModal";
import { MessagesPanel } from "@/components/live-class/MessagesPanel";
import { YoutubeChatPump } from "@/components/live-class/YoutubeChatPump";
import { ParticipantsPanel } from "@/components/live-class/ParticipantsPanel";
import { Simulation3DModal } from "@/components/live-class/Simulation3DModal";
import { ScienceLabsModal } from "@/components/live-class/ScienceLabsModal";
import { PreFlightSetupWizard, type PreFlightConfig } from "@/components/live-class/PreFlightSetupWizard";
import { TeacherPostClassModal } from "@/components/live-class/TeacherPostClassModal";
import { SlideTemplatesModal } from "@/components/live-class/SlideTemplatesModal";
import { CanvasCursor, type CanvasCursorHandle } from "@/components/live-class/CanvasCursor";
import { backupBaseKey, getHydratedObjects } from "@/lib/whiteboard/board-backup";
import { BoardHistory, type BoardHistoryOps, type BoardStep, type SlideSnapshot as BoardSlideSnapshot } from "@/lib/whiteboard/board-history";
import { PageThumbnail } from "@/components/live-class/PageThumbnail";
import { playHandRaiseChime, playCallConnectedChime, unlockAudioForNotifications } from "@/lib/live-class/live-sound-effects";
import { extractYouTubeVideoId } from "@/lib/live-class/youtube-url";
import { StagePreview } from "@/components/live-class/StagePreview";
import { getDesktopBridge, type DesktopEncoderStatus } from "@/lib/desktop/bridge";
import { isAndroid, isNativeApp } from "@/lib/platform";
import {
  startNativeLiveService,
  updateNativeLiveServiceStatus,
  stopNativeLiveService,
  triggerCloudStageStreaming,
  stopCloudStageStreaming,
} from "@/lib/platform/live-stream-service";
import { DesktopClassStreamer } from "@/lib/live-class/desktop-streamer";
import { formatFreeCameraLayout, isBrandedTemplate, toStagePoll, type StagePoll } from "@/lib/live-class/stage-compositor";
import { loadSavedChroma, saveChroma, type ChromaSettings } from "@/lib/live-class/chroma-key";
import { ChromaKeyPanel } from "@/components/live-class/ChromaKeyPanel";
import { BroadcastQuizCanvasOverlay } from "@/components/live-class/BroadcastQuizCanvasOverlay";
import { TeacherPollCreationModal } from "@/components/live-class/TeacherPollCreationModal";
import { TeacherPollControlPanel } from "@/components/live-class/TeacherPollControlPanel";
import { DraggableStagePollBox } from "@/components/live-class/DraggableStagePollBox";
import { WhiteboardDiagnosticsHUD } from "@/components/live-class/WhiteboardDiagnosticsHUD";
import { whiteboardPerf } from "@/lib/whiteboard/whiteboard-perf";

// Size (px) of the floating self-camera bubble — draggable & resizable (120px to 400px)
const DEFAULT_FLOAT_CAM_SIZE = 180;

type WhiteboardPage = { id: string; pageNumber: number; objects: StrokeObject[]; background: string; version?: number };
type LivePhase = "SCHEDULED" | "PREPARING" | "LIVE" | "ENDED" | (string & {});
type WhiteboardSession = {
  id: string;
  title: string;
  status: "ACTIVE" | "ENDED";
  livePhase: LivePhase;
  activePageNumber: number;
  chatEnabled: boolean;
  handRaiseEnabled: boolean;
  videoTransport?: "LIVEKIT" | "YOUTUBE" | "BOTH";
  youtubeVideoId?: string | null;
  youtubeIngestUrl?: string | null;
  youtubeStreamKey?: string | null;
  presentationUrl?: string | null;
  presentationName?: string | null;
  presentationType?: "PDF" | "PPTX" | string | null;
  classroomTheme?: "LIGHT" | "DARK" | string;
  cameraShape?: "SQUARE" | "CIRCULAR" | string;
  cameraPosition?: string;
  recordingStatus?: "NONE" | "RECORDING" | "SAVED" | "FAILED";
  recordingStorageKey?: string | null;
  pdfStatus?: "NONE" | "GENERATING" | "READY" | "FAILED";
  pptxStatus?: "NONE" | "GENERATING" | "READY" | "FAILED";
  pdfStorageKey?: string | null;
  pptxStorageKey?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  actualStartedAt?: string | null;
  actualEndedAt?: string | null;
  totalExtendedMinutes?: number;
  pages: WhiteboardPage[];
};
type HandRaiseQueueItem = {
  id: string;
  studentId: string;
  studentName: string;
  raisedAt: string;
  requestType?: "CHAT" | "AUDIO" | "VIDEO";
  status?: "PENDING" | "APPROVED" | "REJECTED" | "RESOLVED";
  liveKitGranted?: boolean;
  // A photographed doubt attached to a CHAT-type raise — see
  // handlePickDoubt/HandRaisePanel.
  imageUrl?: string | null;
};

type QuizOption = { key: string; label: string };
/** Live tally; youtubeResponses = answers typed in the YouTube chat (already inside the counts). */
type QuizMetricsView = { counts: Record<string, number>; totalResponses: number; youtubeResponses?: number };

type ActiveQuiz = {
  id: string;
  questionText: string | null;
  options: QuizOption[];
  timeLimitSec: number;
  status: "ACTIVE" | "REVEALED" | "CLOSED";
  correctOption?: string | null;
  startedAt?: string | null;
};

// WhiteboardPage.background is untyped at the DB level (a free string), so
// this list can grow without a migration — see the comment on the column
// in prisma/schema.prisma. "blank"/undefined falls through to the same
// plain-white default "light" already meant.
type SlideTheme =
  | "atomic_white"
  | "atomic_dark"
  | "atomic_ruled"
  | "grid"
  | "dark"
  | "light"
  | "coordinate"
  | "ruled"
  | "dotted"
  | (string & {});

// Shape definitions themselves live in one authoritative registry
// (src/lib/canvas/shapes/registry.ts), imported below — this file only
// renders whatever categories/subcategories/ids that registry defines.
// This used to be a locally-defined SUBJECT_SHAPES map where ~28
// distinct, uniquely-labeled buttons all pointed at only 5 real `id`
// values (e.g. "Benzene Ring", "Star", and "DNA Helix" all had
// `id: "circle"`) — clicking one drew whichever of the 5 generic
// primitives that id happened to alias, not the shape the label promised.

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.1;

// Reference list shown in the Shortcuts tab — kept as one array so the
// displayed list can never drift from what's actually wired in the keydown
// handler below (every entry here corresponds to a real branch there, not
// an aspirational one).
const SHORTCUTS: { label: string; combo: string }[] = [
  { label: "Undo", combo: "Ctrl+Z" },
  { label: "Redo", combo: "Ctrl+Y" },
  { label: "Add page", combo: "Shift+N" },
  { label: "Clear page", combo: "Shift+C" },
  { label: "Toggle Messages", combo: "Shift+M" },
  { label: "Toggle Questions", combo: "Shift+Q" },
  { label: "Full screen", combo: "F (from More menu)" },
];

// The board now genuinely supports a dark slide, so white is a real,
// visible ink color again (previously excluded — see git history — from
// back when the canvas was always a white background).
const PEN_COLORS = ["#ef4444", "#3b82f6", "#22c55e", "#eab308", "#ffffff"];
export const PEN_PALETTE_COLORS = [
  "#000000", "#ef4444", "#f97316", "#eab308",
  "#22c55e", "#06b6d4", "#3b82f6", "#8b5cf6",
  "#ec4899", "#15803d", "#64748b", "#ffffff",
];

export const PEN_STYLES = [
  { id: "hard", label: "Hard-tipped", icon: "edit" },
  { id: "fountain", label: "Fountain", icon: "ink_pen" },
  { id: "chisel", label: "Chisel", icon: "border_color" },
  { id: "art", label: "Art", icon: "brush" },
  { id: "graphite", label: "Graphite", icon: "gesture" },
  { id: "magic", label: "Magic", icon: "auto_awesome" },
] as const;

export type PenStyleId = typeof PEN_STYLES[number]["id"];

/** Highlighter presets — Small / Medium / Large / Extra Large (stroke size; the drawn band is ~3.5× this). */
const HIGHLIGHTER_SIZES = [
  { label: "Small", size: 4 },
  { label: "Medium", size: 8 },
  { label: "Large", size: 14 },
  { label: "Extra Large", size: 22 },
];
const HIGHLIGHT_COLORS = ["#facc15", "#4ade80", "#60a5fa", "#f87171", "#c084fc", "#fb923c"];
export const LEFT_BAR_COLORS = [
  "#000000", "#ef4444", "#f97316", "#eab308",
  "#22c55e", "#06b6d4", "#3b82f6", "#8b5cf6",
  "#ec4899", "#ffffff",
];
const SIZE_PRESETS: { label: string; value: number }[] = [
  { label: "S", value: 2 },
  { label: "M", value: 5 },
  { label: "L", value: 9 },
];

// WhiteboardPage.background is "blank" (default)/"light"/"dark"/"grid"/
// "coordinate"/"dotted" for a theme keyword, or an uploaded storage URL
// (see the pages/[pageId]/background route) — anything that looks like a
// URL is treated as an image.
function isBackgroundImageUrl(background: string | undefined): background is string {
  return typeof background === "string" && /^https?:\/\//.test(background);
}

function slideBackgroundStyle(background: string | undefined): React.CSSProperties {
  switch (background) {
    case "atomic_white":
      return {
        backgroundColor: "#ffffff",
        backgroundImage:
          "linear-gradient(to bottom, #fff7ed 0px, #fff7ed 36px, #ea580c 36px, #ea580c 38px, transparent 38px)",
      };
    case "atomic_dark":
      return {
        backgroundColor: "#0d0f17",
        backgroundImage:
          "linear-gradient(to bottom, #171924 0px, #171924 36px, #ea580c 36px, #ea580c 38px, transparent 38px)",
      };
    case "atomic_ruled":
      return {
        backgroundColor: "#ffffff",
        backgroundImage:
          "linear-gradient(to bottom, #fff7ed 0px, #fff7ed 36px, #ea580c 36px, #ea580c 38px, transparent 38px), repeating-linear-gradient(to bottom, transparent, transparent 27px, #e2e8f0 27px, #e2e8f0 28px)",
        backgroundPosition: "0 0, 0 38px",
      };
    case "ruled":
    case "notebook":
      return {
        backgroundColor: "#ffffff",
        backgroundImage: "repeating-linear-gradient(to bottom, transparent, transparent 27px, #e2e8f0 27px, #e2e8f0 28px)",
      };
    case "dark":
      return { backgroundColor: "#1a1b23" };
    case "grid":
      return {
        backgroundColor: "#ffffff",
        backgroundImage:
          "linear-gradient(#9ca3af 1px, transparent 1px), linear-gradient(90deg, #9ca3af 1px, transparent 1px)",
        backgroundSize: "20px 20px",
      };
    case "coordinate":
      return {
        backgroundColor: "#ffffff",
        backgroundImage:
          "linear-gradient(#d1d5db 1px, transparent 1px), linear-gradient(90deg, #d1d5db 1px, transparent 1px)",
        backgroundSize: "20px 20px",
        backgroundPosition: "center center",
      };
    case "dotted":
      return {
        backgroundColor: "#ffffff",
        backgroundImage: "radial-gradient(#9ca3af 1.5px, transparent 1.5px)",
        backgroundSize: "20px 20px",
      };
    case "black":
      return { backgroundColor: "#000000" };
    case "blank":
      return { backgroundColor: "#f8fafc" };
    case "light":
    default:
      return { backgroundColor: "#ffffff" };
  }
}


type SlideSnapshot = BoardSlideSnapshot<StrokeObject>;

const TEACHER_APP_NEEDED =
  "Class started, but nothing is being sent: open this class in the Atomic Pathshala Teacher app (team sidebar → Download App) — it sends the class to YouTube.";

async function getJson(url: string) {
  const res = await fetch(url);
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error ?? "Request failed");
  return json.data;
}

async function postJson(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error ?? "Request failed");
  return json.data;
}

async function patchJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error ?? "Request failed");
  return json.data;
}

async function deleteJson(url: string) {
  const res = await fetch(url, { method: "DELETE" });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error ?? "Request failed");
  return json.data;
}

function formatHms(totalSec: number) {
  const isNeg = totalSec < 0;
  const abs = Math.abs(totalSec);
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${isNeg ? "-" : ""}${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatDurationFriendly(totalSec: number) {
  const abs = Math.abs(totalSec);
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

type SettingsTab = "audio" | "chatpoll" | "broadcast" | "shortcuts";
type PopupId = "pen" | "highlight" | "eraser" | "shapes" | "pages" | "zoom" | "more" | "pollMenu" | null;

export function TeacherLiveClassRoom({
  batchScheduleId,
  scheduleTitle,
  batchName,
  currentUserId,
  endsAt,
  classMode = null,
  scheduledYoutubeUrl = null,
}: {
  batchScheduleId: string;
  scheduleTitle: string;
  batchName: string;
  currentUserId: string;
  endsAt: string;
  /** Chosen when the class was scheduled: APP_ONLY | APP_AND_YOUTUBE (null: the teacher chooses at Start). */
  classMode?: string | null;
  /** The public YouTube link put on the schedule (App + YouTube classes) — Start uses it. */
  scheduledYoutubeUrl?: string | null;
}) {
  const router = useRouter();
  whiteboardPerf.recordReactRender();
  const containerRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingObjectsRef = useRef<StrokeObject[] | null>(null);
  // The slide those pending strokes belong to. A save always goes to THIS
  // slide — never to "whichever slide is on screen when the save runs": a
  // save that ran just after a slide change wrote the previous slide's
  // strokes onto the new one (slides looked copied / strokes jumped slides).
  const pendingPageIdRef = useRef<string | null>(null);
  // The slide whose objects are in the canvas engine right now.
  const enginePageIdRef = useRef<string | null>(null);
  const currentPageIdRef = useRef<string | null>(null);
  // Every slide with unsaved ink, and the one save request in flight
  // (src/lib/whiteboard/board-save-queue.ts).
  const saveQueueRef = useRef<BoardSaveQueue<StrokeObject> | null>(null);
  const latestPagesRef = useRef<WhiteboardPage[]>([]);
  const activePageNumberRef = useRef(1);
  const pageSwitchSeqRef = useRef(0);
  // Slides whose ink came back from this device's backup and still has to be saved.
  const recoveredInkRef = useRef(new Map<string, StrokeObject[]>());
  // Board history (src/lib/whiteboard/board-history.ts), and each slide's own
  // ink undo steps while that slide is not on the board.
  const boardHistoryRef = useRef(new BoardHistory<StrokeObject>());
  const slideInkHistoryRef = useRef(new Map<string, { undo: StrokeObject[][]; redo: StrokeObject[][] }>());
  const engineLoadedPageRef = useRef<string | null>(null);
  const activeQuizIdRef = useRef<string | null>(null);
  // The canvas engine (and its onCommit closure) is created once per
  // session and persists across page switches — it must always call the
  // LATEST flushAutosave, not the one captured when the engine was built,
  // or a page switch would keep autosaving strokes to the old page. A ref
  // kept in sync via the effect below solves that without recreating the
  // engine (and losing pointer-capture state) on every page change.
  const flushAutosaveRef = useRef<() => Promise<void>>(async () => {});
  const backgroundFileInputRef = useRef<HTMLInputElement>(null);
  // useMediaDeviceSelect needs <LiveKitRoom> context, which VideoStrip owns;
  // this empty container lives inside the Settings modal (outside that
  // provider), and VideoStrip portals its real device-picker fields into it
  // — see the comment on VideoStrip's settingsPortalRef prop.
  // Deliberately `useRef<HTMLDivElement>(null)` (not `<HTMLDivElement | null>`)
  // — that's the overload that returns RefObject<HTMLDivElement> instead of
  // MutableRefObject<HTMLDivElement | null>, which is what the `ref` prop
  // on a plain <div> actually accepts.
  const settingsPortalRef = useRef<HTMLDivElement>(null);

  const [wbSession, setWbSession] = useState<WhiteboardSession | null>(null);
  const isCameraCircle = wbSession?.cameraShape === "CIRCULAR";
  const [loadError, setLoadError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);

  const [tool, setTool] = useState<CanvasTool>("pen");
  const [penStyle, setPenStyle] = useState<PenStyleId>("hard");
  const [eraserRadius, setEraserRadius] = useState<number>(26); // "M"
  const [selectionCount, setSelectionCount] = useState(0);
  const [clipboardCount, setClipboardCount] = useState(0);
  const [color, setColor] = useState<string>(PEN_PALETTE_COLORS[0] ?? "#ef4444");
  const [size, setSize] = useState(0.8);
  // The pen and the highlighter each keep their own colour and thickness.
  // They used to share one, so picking a highlighter colour (or another
  // tool's size) silently changed the pen.
  const inkMemoryRef = useRef<{ pen: { color: string; size: number }; highlighter: { color: string; size: number } }>({
    pen: { color: PEN_PALETTE_COLORS[0] ?? "#ef4444", size: 0.8 },
    highlighter: { color: "#eab308", size: 8 },
  });
  const prevInkGroupRef = useRef<"pen" | "highlighter" | null>("pen");
  // Cursor-following pen-dot / eraser-size-circle overlay (Live Board spec
  // Parts 6-7). Pure UI state — virtual (1920x1080) coordinates, same space
  // as everything else on this canvas — rendered as a plain absolutely
  // positioned div alongside the canvas, never drawn through the canvas
  // engine's ctx. That's what keeps it out of undo history, out of the
  // exported PDF, and out of the persisted board state: none of those read
  // from anything but the canvas engine's own `objects` array, which this
  // never touches.
  const cursorRef = useRef<CanvasCursorHandle>(null);
  // Read inside the canvas engine's onTextRequested callback (bound once
  // per session in the canvas-lifecycle effect below), which needs the
  // CURRENT color/size, not a stale one captured when the engine was
  // constructed — same reason rightTabRef exists for the Pusher handler
  // further down this file.
  const colorRef = useRef(color);
  useEffect(() => {
    colorRef.current = color;
  }, [color]);
  const sizeRef = useRef(size);
  useEffect(() => {
    sizeRef.current = size;
  }, [size]);
  // Text tool's on-canvas entry overlay. `id: null` = creating a brand-new
  // text object; a non-null id = re-editing an existing one opened via
  // double-click with the select tool (see handleCanvasDoubleClick).
  const [textEditor, setTextEditor] = useState<{
    id: string | null;
    x: number;
    y: number;
    text: string;
    fontSizePx: number;
    color: string;
  } | null>(null);
  const [canUndoRedo, setCanUndoRedo] = useState({ canUndo: false, canRedo: false });
  const syncUndoRedoState = useCallback(() => {
    const u = Boolean(boardHistoryRef.current?.canUndo || engineRef.current?.canUndo());
    const r = Boolean(boardHistoryRef.current?.canRedo || engineRef.current?.canRedo());
    setCanUndoRedo((prev) => (prev.canUndo === u && prev.canRedo === r ? prev : { canUndo: u, canRedo: r }));
  }, []);
  const setUndoRedoTick = useCallback(() => syncUndoRedoState(), [syncUndoRedoState]);
  const [zoom, setZoom] = useState(1);
  // Zoom enlarges only what is on the slide (its image + the ink), inside a
  // board frame that keeps its size: the ink through the canvas engine's view
  // (redrawn sharp at every zoom, the pen keeping its on-screen width) and the
  // slide image through the same transform in CSS. panOffset is the
  // screen-space shift in board px (a drag moves the content 1:1).
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [panModeActive, setPanModeActive] = useState(false);
  const panDragRef = useRef<{ x: number; y: number } | null>(null);
  // Below lg the right panel slides in over the canvas rather than holding
  // a fixed column open on a phone. On desktop, teachers can also collapse
  // the right panel anytime to give the whiteboard maximum writeable area.
  const [panelOpen, setPanelOpen] = useState(false);
  const [desktopPanelCollapsed, setDesktopPanelCollapsed] = useState(false);
  const mainCanvasContainerRef = useRef<HTMLElement | null>(null);
  const [stageDimensions, setStageDimensions] = useState<{ width: number; height: number }>({ width: 960, height: 540 });

  const computeStage = useCallback(() => {
    const el = mainCanvasContainerRef.current;
    if (!el) return;
    const { clientWidth, clientHeight } = el;
    if (clientWidth <= 0 || clientHeight <= 0) return;
    // 16:9 board using the full available container area with minimal 2px margin
    const availW = Math.max(200, clientWidth - 4);
    const availH = Math.max(150, clientHeight - 4);
    let w = availW;
    let h = Math.round(w * (9 / 16));
    if (h > availH) {
      h = availH;
      w = Math.round(h * (16 / 9));
    }
    setStageDimensions((prev) =>
      prev.width === w && prev.height === h ? prev : { width: w, height: h }
    );
  }, []);

  const setMainCanvasRef = useCallback((node: HTMLElement | null) => {
    mainCanvasContainerRef.current = node;
    if (node) {
      const { clientWidth, clientHeight } = node;
      if (clientWidth > 0 && clientHeight > 0) {
        const availW = Math.max(200, clientWidth - 4);
        const availH = Math.max(150, clientHeight - 4);
        let w = availW;
        let h = Math.round(w * (9 / 16));
        if (h > availH) {
          h = availH;
          w = Math.round(h * (16 / 9));
        }
        setStageDimensions({ width: w, height: h });
      }
    }
  }, []);

  useEffect(() => {
    computeStage();
    const raf1 = requestAnimationFrame(computeStage);
    const raf2 = requestAnimationFrame(() => requestAnimationFrame(computeStage));
    const t1 = window.setTimeout(computeStage, 80);
    const t2 = window.setTimeout(computeStage, 200);
    const t3 = window.setTimeout(computeStage, 500);

    let ro: ResizeObserver | null = null;
    if (mainCanvasContainerRef.current) {
      ro = new ResizeObserver(computeStage);
      ro.observe(mainCanvasContainerRef.current);
    }
    window.addEventListener("resize", computeStage);

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.removeEventListener("resize", computeStage);
      ro?.disconnect();
    };
  }, [computeStage, starting, Boolean(wbSession), panelOpen, desktopPanelCollapsed]);
  const [uploadingBackground, setUploadingBackground] = useState(false);
  // Surfaces real progress/errors for "load the uploaded presentation onto
  // the board as pages" — deliberately visible state, not console.error,
  // per the no-silent-failures requirement for this feature.
  const [pdfLoadState, setPdfLoadState] = useState<{
    loading: boolean;
    progress: string | null;
    error: string | null;
  }>({ loading: false, progress: null, error: null });
  // handleLoadPresentationPdf has 5 call sites (an auto-trigger on mount
  // plus several manual buttons/menu items) with no mutual exclusion - if
  // it were ever invoked twice close together (a remount racing a manual
  // click, a double-click, StrictMode's dev-only double-invoke), each call
  // independently creates a full new set of pages via its own for-loop,
  // duplicating the whole presentation rather than reusing what the first
  // call already created. This ref is a simple in-flight guard against
  // exactly that - the actual observed "PDF loads page-by-page again"
  // symptom.
  const pdfConversionInFlightRef = useRef(false);
  // Throttles the laser-pointer broadcast (see engine.onLaserUpdate below) —
  // pointermove fires far more often than students need to see a smooth
  // remote laser trail; ~12/sec is plenty and keeps the request volume sane.
  const laserBroadcastThrottleRef = useRef(0);

  // Floating self-camera position — used when the teacher's own Material &
  // Setup camera shape is Circular (see isCameraCircle below). <VideoStrip>
  // stays mounted in exactly one stable wrapper regardless of this setting;
  // only that wrapper's own CSS switches between docked-in-panel and a
  // fixed-position draggable circular bubble, so toggling the camera shape
  // (which can arrive mid-class from the wizard) never remounts the video
  // and drops the LiveKit connection.
  const [floatCamSize, setFloatCamSize] = useState<number>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("atomic_teacher_floating_cam_size");
        if (saved) {
          const s = parseInt(saved, 10);
          if (!isNaN(s) && s >= 120 && s <= 400) return s;
        }
      } catch {
        // ignore
      }
    }
    return DEFAULT_FLOAT_CAM_SIZE;
  });
  const floatCamResizingRef = useRef(false);
  const floatCamResizeStartRef = useRef({ startX: 0, startY: 0, startSize: 180 });

  // Camera layout mode: on the PPT/Whiteboard slide canvas by default
  const [cameraDocked, setCameraDocked] = useState<boolean>(false);
  const [cameraHidden, setCameraHidden] = useState<boolean>(false);
  // Emergency mic mute for the CLASS STREAM (what students hear).
  const [streamMicMuted, setStreamMicMuted] = useState<boolean>(false);
  // Green screen: full settings (saved on this device), applied to the class
  // video AND the teacher's own preview — see ChromaKeyPanel.
  const [chromaSettings, setChromaSettings] = useState<ChromaSettings>(() => loadSavedChroma());
  const [chromaPanelOpen, setChromaPanelOpen] = useState(false);
  const chromaKeyEnabled = chromaSettings.enabled;
  const updateChroma = useCallback((next: ChromaSettings) => {
    setChromaSettings(next);
    saveChroma(next);
  }, []);

  // Toggle Camera Shortcut (Ctrl + X / Cmd + X)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x") {
        const target = e.target as HTMLElement;
        if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        setCameraHidden((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const toggleChromaKey = useCallback(() => setChromaPanelOpen(true), []);

  const [floatCamPos, setFloatCamPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("atomic_teacher_floating_cam_pos");
        if (saved) {
          const parsed = JSON.parse(saved);
          if (typeof parsed.x === "number" && typeof parsed.y === "number") {
            return parsed;
          }
        }
      } catch {
        // ignore
      }
    }
    return { x: 0, y: 16 };
  });
  const floatCamDraggingRef = useRef(false);
  const floatCamDragOffsetRef = useRef({ x: 0, y: 0 });
  const stageContainerRef = useRef<HTMLDivElement>(null);
  // Stage preview (the composed class video): always offered in the desktop
  // app; in a browser only with ?stagePreview=1 (for testing).
  const [stagePreviewAvailable, setStagePreviewAvailable] = useState(false);
  const [stagePreviewOpen, setStagePreviewOpen] = useState(false);
  useEffect(() => {
    setStagePreviewAvailable(
      Boolean(getDesktopBridge()) || new URLSearchParams(window.location.search).has("stagePreview")
    );
  }, []);

  function clampToStage(x: number, y: number, size = floatCamSize): { x: number; y: number } {
    const maxX = Math.max(8, stageDimensions.width - size - 8);
    const maxY = Math.max(8, stageDimensions.height - size - 8);
    return {
      x: Math.min(Math.max(x, 8), maxX),
      y: Math.min(Math.max(y, 8), maxY),
    };
  }

  useEffect(() => {
    setFloatCamPos((prev) => {
      if (prev.x > 0 && prev.y > 0 && prev.x < stageDimensions.width) {
        return clampToStage(prev.x, prev.y, floatCamSize);
      }
      return {
        x: Math.max(8, stageDimensions.width - floatCamSize - 16),
        y: 16,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageDimensions.width, stageDimensions.height, floatCamSize]);

  // Once per class going live: the bubble the teacher sees is the one students see.
  const cameraLayoutSentRef = useRef<string | null>(null);
  useEffect(() => {
    if (wbSession?.livePhase !== "LIVE" || !wbSession.id || cameraLayoutSentRef.current === wbSession.id) return;
    if (cameraDocked || cameraHidden) return;
    cameraLayoutSentRef.current = wbSession.id;
    pushCameraLayout(floatCamPos, floatCamSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wbSession?.livePhase, wbSession?.id, isCameraCircle, cameraDocked, cameraHidden]);

  // The bubble's layout is shared with the class video (stage/OBS/YouTube):
  // sent when a drag or resize ends, as fractions of the board.
  function pushCameraLayout(pos: { x: number; y: number }, size: number) {
    const id = wbSession?.id;
    const { width, height } = stageDimensions;
    if (!id || width <= 0 || height <= 0) return;
    const layout = formatFreeCameraLayout(pos.x / width, pos.y / height, size / height);
    setWbSession((prev) => (prev ? { ...prev, cameraPosition: layout } : prev));
    fetch(`/api/whiteboard/sessions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cameraLayout: layout }),
    }).catch(() => undefined);
  }

  function handleFloatCamPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button") || target.closest("[data-resize-handle]")) return;
    floatCamDraggingRef.current = true;
    const stageRect = stageContainerRef.current?.getBoundingClientRect();
    const camRect = e.currentTarget.getBoundingClientRect();
    if (!stageRect) return;
    floatCamDragOffsetRef.current = {
      x: e.clientX - camRect.left,
      y: e.clientY - camRect.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleFloatCamPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!floatCamDraggingRef.current || !stageContainerRef.current) return;
    const stageRect = stageContainerRef.current.getBoundingClientRect();
    const rawX = e.clientX - stageRect.left - floatCamDragOffsetRef.current.x;
    const rawY = e.clientY - stageRect.top - floatCamDragOffsetRef.current.y;
    setFloatCamPos(clampToStage(rawX, rawY));
  }

  function handleFloatCamPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!floatCamDraggingRef.current) return;
    floatCamDraggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setFloatCamPos((pos) => {
      try {
        localStorage.setItem("atomic_teacher_floating_cam_pos", JSON.stringify(pos));
      } catch {
        // ignore
      }
      return pos;
    });
    pushCameraLayout(floatCamPos, floatCamSize);
  }

  function handleFloatCamResizePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (e.button !== 0) return;
    floatCamResizingRef.current = true;
    floatCamResizeStartRef.current = { startX: e.clientX, startY: e.clientY, startSize: floatCamSize };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleFloatCamResizePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!floatCamResizingRef.current) return;
    const deltaX = e.clientX - floatCamResizeStartRef.current.startX;
    const deltaY = e.clientY - floatCamResizeStartRef.current.startY;
    const delta = Math.max(deltaX, deltaY);
    const maxAllowed = Math.min(450, Math.floor(stageDimensions.width * 0.5));
    const newSize = Math.min(maxAllowed, Math.max(120, Math.round(floatCamResizeStartRef.current.startSize + delta)));
    setFloatCamSize(newSize);
    setFloatCamPos((pos) => clampToStage(pos.x, pos.y, newSize));
  }

  function handleFloatCamResizePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!floatCamResizingRef.current) return;
    floatCamResizingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    try {
      localStorage.setItem("atomic_teacher_floating_cam_size", String(floatCamSize));
    } catch {
      // ignore
    }
    pushCameraLayout(floatCamPos, floatCamSize);
  }

  const [openPopup, setOpenPopup] = useState<PopupId>(null);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [sim3dOpen, setSim3dOpen] = useState(false);
  const [scienceLabsOpen, setScienceLabsOpen] = useState(false);
  const [shapeSubjectTab, setShapeSubjectTab] = useState<ShapeCategory>("general");
  const [chemSubcategory, setChemSubcategory] = useState<ChemSubcategory>("bonds");
  const [pollOpen, setPollOpen] = useState(false);
  const [pollStagePos, setPollStagePos] = useState<{ x: number; y: number } | null>(null);
  // "Class Status": everything that must be working, in one place.
  const [statusOpen, setStatusOpen] = useState(false);
  const [goLiveOpen, setGoLiveOpen] = useState(false);
  const [headerMoreOpen, setHeaderMoreOpen] = useState(false);
  const [appChannelInfo, setAppChannelInfo] = useState<{
    configured: boolean;
    verified: boolean;
    channelId: string | null;
    channelTitle: string | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/team/live-class/delivery-options")
      .then((r) => r.json())
      .then((json) => {
        if (active && json?.success && json?.data?.appChannel) {
          setAppChannelInfo(json.data.appChannel);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  // The leaderboard the teacher just published — the teacher sees the same popup as the students.
  const [shownLeaderboard, setShownLeaderboard] = useState<PublishedLeaderboard | null>(null);
  const [pollModalTab, setPollModalTab] = useState<"quiz" | "ranks">("quiz");
  const [pollType, setPollType] = useState<"mcq4" | "yesno">("mcq4");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("audio");
  const [togglingChat, setTogglingChat] = useState(false);
  const [togglingHandRaise, setTogglingHandRaise] = useState(false);

  const [saveState, setSaveState] = useState<"saved" | "saving" | "offline">("saved");
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [showPostClassModal, setShowPostClassModal] = useState(false);
  const [startingClass, setStartingClass] = useState(false);
  const [startClassError, setStartClassError] = useState<string | null>(null);
  const [recordingWarning, setRecordingWarning] = useState<string | null>(null);
  const [youtubeSimulcastWarning, setYoutubeSimulcastWarning] = useState<string | null>(null);
  const [obsBroadcastUrl, setObsBroadcastUrl] = useState<string | null>(null);
  const [showObsStreamInfo, setShowObsStreamInfo] = useState(false);
  const [loadingStreamKey, setLoadingStreamKey] = useState(false);
  const [copiedKeyField, setCopiedKeyField] = useState<string | null>(null);
  const [streamKeyVisible, setStreamKeyVisible] = useState(false);
  // The teacher's own YouTube stream, entered during the class (see sendToOwnYoutube).
  const [ownKey, setOwnKey] = useState("");
  const [ownLink, setOwnLink] = useState("");
  const [ownKeyBusy, setOwnKeyBusy] = useState(false);
  const [ownKeyMessage, setOwnKeyMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [slideTemplatesOpen, setSlideTemplatesOpen] = useState(false);
  const [manualObsYtLink, setManualObsYtLink] = useState("");
  const [savingManualObsYt, setSavingManualObsYt] = useState(false);
  const [manualObsYtMsg, setManualObsYtMsg] = useState<string | null>(null);

  // Universal Navigation & Leave Handling
  const { goBack } = useBackNavigation({ fallbackHref: "/team/my-schedule" });
  const [confirmingLeave, setConfirmingLeave] = useState(false);

  useBlockBrowserBack(wbSession?.livePhase === "LIVE");

  const handleLeaveClass = useCallback(async () => {
    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
    try {
      await flushAutosaveRef.current?.();
    } catch {}
    setConfirmingLeave(false);
    goBack();
  }, [goBack]);

  const onBackClick = useCallback(() => {
    if (wbSession?.livePhase === "LIVE") {
      setConfirmingLeave(true);
    } else {
      handleLeaveClass();
    }
  }, [wbSession?.livePhase, handleLeaveClass]);

  useEffect(() => {
    return registerBackGuard(async () => {
      if (confirmingLeave) {
        setConfirmingLeave(false);
        return true;
      }
      if (confirmingEnd) {
        setConfirmingEnd(false);
        return true;
      }
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      if (showObsStreamInfo) {
        setShowObsStreamInfo(false);
        return true;
      }
      if (slideTemplatesOpen) {
        setSlideTemplatesOpen(false);
        return true;
      }
      if (sim3dOpen) {
        setSim3dOpen(false);
        return true;
      }
      if (scienceLabsOpen) {
        setScienceLabsOpen(false);
        return true;
      }
      if (stagePreviewOpen) {
        setStagePreviewOpen(false);
        return true;
      }
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
          return true;
        } catch {}
      }
      if (wbSession?.livePhase === "LIVE") {
        setConfirmingLeave(true);
        return true;
      }
      return false;
    }, 10);
  }, [
    confirmingLeave,
    confirmingEnd,
    settingsOpen,
    showObsStreamInfo,
    slideTemplatesOpen,
    sim3dOpen,
    scienceLabsOpen,
    stagePreviewOpen,
    wbSession?.livePhase,
  ]);

  useEffect(() => {
    if (wbSession?.youtubeVideoId && !manualObsYtLink) {
      setManualObsYtLink(`https://www.youtube.com/watch?v=${wbSession.youtubeVideoId}`);
    }
  }, [wbSession?.youtubeVideoId, manualObsYtLink]);

  const handleSaveManualObsYt = async () => {
    const raw = manualObsYtLink.trim();
    if (!raw) return;
    const extracted = extractYouTubeVideoId(raw);
    if (!extracted) {
      setManualObsYtMsg("Please enter a valid YouTube link or 11-character video ID.");
      return;
    }
    setSavingManualObsYt(true);
    setManualObsYtMsg(null);
    try {
      const res = await fetch(`/api/team/live-class/${batchScheduleId}/broadcast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          youtubeVideoId: extracted,
          videoTransport: "YOUTUBE",
          livePhase: wbSession?.livePhase || "PREPARING",
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setManualObsYtMsg("YouTube stream linked successfully! Students will watch this stream.");
        setWbSession((prev) =>
          prev ? { ...prev, youtubeVideoId: extracted, videoTransport: "YOUTUBE" } : prev
        );
        setYoutubeSimulcastWarning(null);
      } else {
        setManualObsYtMsg(data.error || "Failed to link YouTube stream.");
      }
    } catch {
      setManualObsYtMsg("Network error linking YouTube stream.");
    } finally {
      setSavingManualObsYt(false);
    }
  };

  const copyToClipboard = (text: string, fieldId: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedKeyField(fieldId);
      setTimeout(() => {
        setCopiedKeyField((curr) => (curr === fieldId ? null : curr));
      }, 2000);
    }
  };

  const fetchStreamKey = useCallback(async () => {
    if (!batchScheduleId) return;
    setLoadingStreamKey(true);
    try {
      const data = await postJson(`/api/team/live-class/${batchScheduleId}/stream-key`, {});
      if (data?.whiteboardSession) {
        setWbSession((prev) => (prev ? { ...prev, ...data.whiteboardSession } : data.whiteboardSession));
      }
      if (data?.obsBroadcastUrl) {
        setObsBroadcastUrl(data.obsBroadcastUrl);
      }
    } catch (err) {
      console.warn("Could not load stream key:", err);
    } finally {
      setLoadingStreamKey(false);
    }
  }, [batchScheduleId]);

  // Load the OBS panel's data once per mount. The stream key only exists
  // after Start Class (the class leases its own stream slot then), so an
  // empty key before that is expected — it must not trigger refetching.
  useEffect(() => {
    if ((wbSession?.videoTransport === "YOUTUBE" || wbSession?.videoTransport === "BOTH") && !obsBroadcastUrl) {
      fetchStreamKey();
    }
  }, [wbSession?.videoTransport, obsBroadcastUrl, fetchStreamKey]);

  // YouTube health gate for App YouTube classes: after Start Class the class
  // waits (YOUTUBE_CONNECTING) until YouTube actually receives the stream
  // from OBS; students see it live only then. Only this teacher client polls
  // the server — students never touch the YouTube API.
  const [youtubeGate, setYoutubeGate] = useState<{
    state: string;
    streamStatus: string | null;
    healthStatus: string | null;
    error?: string | null;
  } | null>(null);
  const youtubeGateActive =
    youtubeGate?.state === "STARTING" || youtubeGate?.state === "YOUTUBE_CONNECTING" || youtubeGate?.state === "YOUTUBE_ACTIVE";

  useEffect(() => {
    if (!batchScheduleId || !youtubeGateActive) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/team/live-class/${batchScheduleId}/stream-status`, { cache: "no-store" });
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || !json.success) {
          setYoutubeGate((prev) => (prev ? { ...prev, error: json.error || "Could not check the YouTube stream." } : prev));
          return;
        }
        const d = json.data;
        setYoutubeGate({ state: d.state, streamStatus: d.streamStatus ?? null, healthStatus: d.healthStatus ?? null, error: null });
        if (d.state === "LIVE") {
          setYoutubeSimulcastWarning(null);
          void updateNativeLiveServiceStatus("🔴 Live on YouTube — Broadcasting to Students");
        }
        if (d.embedBlocked) {
          setYoutubeSimulcastWarning(
            "YouTube kept embedding OFF for this class, so students can't watch inside the app (they only get a 'watch on YouTube' button). Fix: YouTube Studio → this live video → Details → Show more → tick 'Allow embedding' → Save; students then tap Retry."
          );
        }
      } catch {
        // transient — keep polling
      }
    };
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [batchScheduleId, youtubeGateActive]);

  // ---- Built-in encoder (Atomic Pathshala Teacher desktop app) -----------
  // In the desktop app the class is sent to YouTube automatically: stage
  // compositor → local encoder → this class's own stream slot. No OBS, no
  // key to copy. In a browser this stays off and the OBS panel is used.
  // Either the app's offscreen stage window (current app) or, on an older
  // app build, a streamer running inside this page.
  const desktopStreamerRef = useRef<{ running: boolean; stop: () => Promise<void>; offscreen?: boolean } | null>(null);
  const stageInfoRef = useRef<{ background?: string; cameraShape?: string | null; cameraPosition?: string | null }>({});
  // The open poll, drawn into the class video (kept current below).
  const stagePollRef = useRef<StagePoll | null>(null);
  const [desktopStream, setDesktopStream] = useState<(DesktopEncoderStatus & { warnings?: string[] }) | null>(null);
  const [desktopStreamError, setDesktopStreamError] = useState<string | null>(null);

  const readStageSources = useCallback(() => {
    const container = stageContainerRef.current;
    const bgColor = container ? getComputedStyle(container).backgroundColor : null;
    const bg = stageInfoRef.current.background;
    return {
      boardLayers: [baseCanvasRef.current, activeCanvasRef.current].filter((c): c is HTMLCanvasElement => Boolean(c)),
      backgroundColor: bgColor && bgColor !== "rgba(0, 0, 0, 0)" ? bgColor : "#ffffff",
      backgroundImageUrl: bg && /^https?:\/\//.test(bg) ? bg : null,
      backgroundTemplate: bg && !/^https?:\/\//.test(bg) ? bg : null,
      cameraShape: stageInfoRef.current.cameraShape === "SQUARE" ? ("SQUARE" as const) : ("CIRCULAR" as const),
      cameraPosition: stageInfoRef.current.cameraPosition || "UPPER_RIGHT",
      showCamera: true,
      poll: stagePollRef.current,
      view: stageViewRef.current,
    };
  }, []);

  /** Starts the built-in encoder for this class. Returns false when it can't (browser, no encoder, no stream slot). */
  const startDesktopStreaming = useCallback(async (): Promise<boolean> => {
    const bridge = getDesktopBridge();
    if (!bridge || !batchScheduleId) return false;
    if (desktopStreamerRef.current?.running) return true;
    try {
      const probe = await bridge.encoder.probe();
      if (!probe.available) {
        setDesktopStreamError(probe.reason || "The built-in encoder isn't available on this computer.");
        return false;
      }
      const creds = await postJson(`/api/team/live-class/${batchScheduleId}/stream-key`, {});
      if (!creds?.serverUrl || !creds?.streamKey) return false;

      // Preferred: the stage runs in the app's hidden offscreen window, which
      // Windows can't pause when this window is minimised or covered (a
      // paused page = "No data" on YouTube). It mirrors the board exactly
      // like the OBS stage page, with this PC's camera + mic.
      const stageUrl = typeof creds.obsBroadcastUrl === "string" ? new URL(creds.obsBroadcastUrl) : null;
      if (bridge.stage && stageUrl) {
        const unsubscribe = bridge.encoder.onStatus((status) => setDesktopStream(status));
        await bridge.stage.open({ stagePath: stageUrl.pathname + stageUrl.search, serverUrl: creds.serverUrl, streamKey: creds.streamKey });
        const stage = bridge.stage;
        desktopStreamerRef.current = {
          running: true,
          offscreen: true,
          stop: async () => {
            unsubscribe();
            await stage.close();
          },
        };
        setDesktopStream((prev) => prev ?? { state: "starting" });
        setDesktopStreamError(null);
        return true;
      }

      const streamer = new DesktopClassStreamer(bridge, readStageSources, (status) => setDesktopStream(status));
      desktopStreamerRef.current = streamer;
      await streamer.start({ serverUrl: creds.serverUrl, streamKey: creds.streamKey });
      setDesktopStreamError(null);
      return true;
    } catch (err) {
      await desktopStreamerRef.current?.stop().catch(() => undefined);
      desktopStreamerRef.current = null;
      setDesktopStreamError(err instanceof Error ? err.message : "Could not start sending the class to YouTube.");
      return false;
    }
  }, [batchScheduleId, readStageSources]);

  const stopDesktopStreaming = useCallback(async () => {
    const streamer = desktopStreamerRef.current;
    desktopStreamerRef.current = null;
    await streamer?.stop().catch(() => undefined);
    setDesktopStream(null);
  }, []);

  /** The teacher's own YouTube stream key (YouTube Studio), entered during the class: saved sealed, then the app sends to it. */
  async function sendToOwnYoutube() {
    if (!batchScheduleId || ownKeyBusy) return;
    setOwnKeyBusy(true);
    setOwnKeyMessage(null);
    try {
      const res = await fetch(`/api/team/live-class/${batchScheduleId}/stream-key`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ youtubeStreamKey: ownKey.trim(), youtubeUrlOrId: ownLink.trim() || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(typeof json.error === "string" ? json.error : "Could not save the stream key.");
      setOwnKey("");
      setOwnLink("");
      setWbSession((prev) => (prev ? { ...prev, youtubeVideoId: json.data.youtubeVideoId } : prev));
      if (getDesktopBridge()) {
        // Restart the sender so it picks up this key.
        await stopDesktopStreaming();
        const sending = await startDesktopStreaming();
        setOwnKeyMessage(
          sending
            ? { ok: true, text: "Sending the class to your YouTube stream. YouTube Studio shows it within a few seconds." }
            : { ok: false, text: "Key saved, but the app could not start sending. Check the message in the header." }
        );
      } else {
        setOwnKeyMessage({ ok: true, text: "Key saved. Open this class in the Atomic Pathshala Windows app to send it, or use it in OBS." });
      }
    } catch (err) {
      setOwnKeyMessage({ ok: false, text: err instanceof Error ? err.message : "Could not save the stream key." });
    } finally {
      setOwnKeyBusy(false);
    }
  }

  // The teacher's screen goes straight to the class video (stage-link.ts):
  // the board the moment a stroke is finished or the slide changes, and the
  // camera exactly where it sits on this board.
  const stageLinkRef = useRef<BroadcastChannel | null>(null);
  const stageCameraRef = useRef<{ position: string; shape: "SQUARE" | "CIRCULAR" } | null>(null);
  const stageViewRef = useRef<BoardView>({ zoom: 1, panX: 0, panY: 0 });
  const postToStage = useCallback((message: StageLinkMessage) => {
    try {
      stageLinkRef.current?.postMessage(message);
    } catch {
      // A board object that can't be copied: the server copy still reaches the stage.
    }
  }, []);
  const stageBoardPostTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postBoardToStage = useCallback(() => {
    if (!engineRef.current || !stageLinkRef.current) return;
    if (stageBoardPostTimerRef.current) clearTimeout(stageBoardPostTimerRef.current);
    stageBoardPostTimerRef.current = setTimeout(() => {
      stageBoardPostTimerRef.current = null;
      const engine = engineRef.current;
      if (!engine || !stageLinkRef.current) return;
      postToStage({ t: "board", objects: engine.getObjects(), background: stageInfoRef.current.background ?? null });
    }, 80);
  }, [postToStage]);
  const postBoardToStageRef = useRef(postBoardToStage);
  postBoardToStageRef.current = postBoardToStage;
  const stageLinkSessionId = wbSession?.id ?? null;
  useEffect(() => {
    if (!stageLinkSessionId || !getDesktopBridge()) return;
    const link = openStageLink(stageLinkSessionId);
    if (!link) return;
    stageLinkRef.current = link;
    const sendAll = () => {
      postBoardToStageRef.current();
      if (stageCameraRef.current) postToStage({ t: "camera", ...stageCameraRef.current });
      postToStage({ t: "view", ...stageViewRef.current });
    };
    link.onmessage = (event: MessageEvent<StageLinkMessage>) => {
      if (event.data?.t === "hello") sendAll();
    };
    const first = setTimeout(sendAll, 600);
    const ping = setInterval(() => postToStage({ t: "ping" }), STAGE_LINK_PING_MS);
    return () => {
      clearTimeout(first);
      clearInterval(ping);
      if (stageBoardPostTimerRef.current) {
        clearTimeout(stageBoardPostTimerRef.current);
        stageBoardPostTimerRef.current = null;
      }
      link.close();
      if (stageLinkRef.current === link) stageLinkRef.current = null;
    };
  }, [stageLinkSessionId, postToStage]);

  // Cam / Mic switches reach the class stream itself: the app's offscreen
  // stage (current app) or an in-page streamer (older app).
  useEffect(() => {
    const bridge = getDesktopBridge();
    bridge?.stage?.control?.({ cameraOff: cameraHidden, micMuted: streamMicMuted, chroma: chromaSettings }).catch(() => undefined);
    const inPage = desktopStreamerRef.current as unknown as {
      offscreen?: boolean;
      setCameraOff?: (v: boolean) => void;
      setMicMuted?: (v: boolean) => void;
      setChroma?: (v: unknown) => void;
    } | null;
    if (inPage && !inPage.offscreen) {
      inPage.setCameraOff?.(cameraHidden);
      inPage.setMicMuted?.(streamMicMuted);
      inPage.setChroma?.(chromaSettings);
    }
  }, [cameraHidden, streamMicMuted, chromaSettings, desktopStream?.runId]);

  // Leaving/refreshing this page: an in-page streamer dies with the page; the
  // offscreen stage keeps the class on air (the next page reuses it).
  useEffect(
    () => () => {
      const streamer = desktopStreamerRef.current;
      if (streamer && !streamer.offscreen) void streamer.stop();
    },
    []
  );

  // After a page refresh mid-connect, pick the gate back up.
  useEffect(() => {
    if (!batchScheduleId) return;
    if (!(wbSession?.videoTransport === "YOUTUBE" || wbSession?.videoTransport === "BOTH") || wbSession?.livePhase !== "LIVE") return;
    fetch(`/api/team/live-class/${batchScheduleId}/stream-status`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        const s = json?.data?.state;
        const connecting = s === "STARTING" || s === "YOUTUBE_CONNECTING" || s === "YOUTUBE_ACTIVE";
        if (connecting) {
          setYoutubeGate({ state: s, streamStatus: json.data.streamStatus ?? null, healthStatus: json.data.healthStatus ?? null });
          fetchStreamKey();
        }
        // Desktop app: the encoder stopped with the old page — resume sending
        // (the YouTube broadcast has auto-stop off, so it picks straight up).
        // A public class resumes the same way when it has its own stream key.
        if (connecting || s === "LIVE") {
          startDesktopStreaming();
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchScheduleId, wbSession?.id]);

  // Start Class Mode (defaults to scheduled mode)
  const [selectedStartMode, setSelectedStartMode] = useState<"LIVEKIT" | "YOUTUBE" | "BOTH">("LIVEKIT");
  const [youtubeInputUrl, setYoutubeInputUrl] = useState("");
  const [youtubeInputError, setYoutubeInputError] = useState<string | null>(null);
  // Public class: the stream the team scheduled on YouTube themselves — its
  // link and stream key are entered here, before Start.
  const [streamKeyInput, setStreamKeyInput] = useState("");
  const [streamKeyInputVisible, setStreamKeyInputVisible] = useState(false);

  // Pre-flight & Authoritative System State
  const [showPreFlightWizard, setShowPreFlightWizard] = useState(false);
  const serverTimeOffsetRef = useRef<number>(0);

  const [studentCount, setStudentCount] = useState(0);
  const [handRaiseQueue, setHandRaiseQueue] = useState<HandRaiseQueueItem[]>([]);
  const [connectedStudents, setConnectedStudents] = useState<TeacherConnectedStudent[]>([]);
  const [rightTab, setRightTab] = useState<"messages" | "questions" | "roster">("messages");
  const [unreadMessages, setUnreadMessages] = useState(0);

  // Slide drag and drop reordering state & continuous auto-scroll
  const [draggedSlideId, setDraggedSlideId] = useState<string | null>(null);
  const [dragOverSlideIndex, setDragOverSlideIndex] = useState<number | null>(null);
  const slideListScrollRef = useRef<HTMLDivElement | null>(null);
  const dragScrollRafRef = useRef<number | null>(null);
  const dragScrollSpeedRef = useRef<number>(0);

  const stopAutoScroll = useCallback(() => {
    dragScrollSpeedRef.current = 0;
    if (dragScrollRafRef.current != null) {
      cancelAnimationFrame(dragScrollRafRef.current);
      dragScrollRafRef.current = null;
    }
  }, []);

  const startAutoScrollIfNeeded = useCallback(() => {
    if (dragScrollRafRef.current != null) return;
    const loop = () => {
      if (dragScrollSpeedRef.current !== 0 && slideListScrollRef.current) {
        slideListScrollRef.current.scrollTop += dragScrollSpeedRef.current;
        dragScrollRafRef.current = requestAnimationFrame(loop);
      } else {
        dragScrollRafRef.current = null;
      }
    };
    dragScrollRafRef.current = requestAnimationFrame(loop);
  }, []);

  const handleSlideListDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const container = slideListScrollRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const y = e.clientY;
    const edgeZone = 80;
    const maxSpeed = 26;

    if (y < rect.top + edgeZone && y >= rect.top - 20) {
      // Near top: scroll UP
      const distFromTop = Math.max(0, y - rect.top);
      const factor = Math.max(0.15, (edgeZone - distFromTop) / edgeZone);
      dragScrollSpeedRef.current = -Math.round(factor * maxSpeed);
      startAutoScrollIfNeeded();
    } else if (y > rect.bottom - edgeZone && y <= rect.bottom + 20) {
      // Near bottom: scroll DOWN
      const distFromBottom = Math.max(0, rect.bottom - y);
      const factor = Math.max(0.15, (edgeZone - distFromBottom) / edgeZone);
      dragScrollSpeedRef.current = Math.round(factor * maxSpeed);
      startAutoScrollIfNeeded();
    } else {
      dragScrollSpeedRef.current = 0;
    }
  }, [startAutoScrollIfNeeded]);

  useEffect(() => {
    return () => {
      if (dragScrollRafRef.current != null) {
        cancelAnimationFrame(dragScrollRafRef.current);
      }
    };
  }, []);

  // Auto-scroll to active slide when slide drawer is opened (Phase 13)
  useEffect(() => {
    if (openPopup === "pages" && slideListScrollRef.current) {
      const timer = setTimeout(() => {
        const activeEl = slideListScrollRef.current?.querySelector<HTMLElement>('[data-active-slide="true"]');
        if (activeEl) {
          activeEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [openPopup, wbSession?.activePageNumber]);

  const [activeQuiz, setActiveQuiz] = useState<ActiveQuiz | null>(null);
  useEffect(() => {
    activeQuizIdRef.current = activeQuiz?.id ?? null;
  }, [activeQuiz]);
  const [quizMetrics, setQuizMetrics] = useState<QuizMetricsView | null>(
    null
  );
  stagePollRef.current = null; // Interactive overlay handles poll display; keep whiteboard canvas clean
  // Restore active or revealed poll on mount / reconnect
  useEffect(() => {
    if (!wbSession?.id) return;
    fetch(`/api/whiteboard/sessions/${wbSession.id}/quiz`)
      .then((res) => res.json())
      .then((data) => {
        if (data?.success && data.data?.quiz) {
          setActiveQuiz(data.data.quiz);
          if (data.data.quizMetrics) {
            setQuizMetrics(data.data.quizMetrics);
          }
        }
      })
      .catch((err) => console.error("Error restoring quiz session:", err));
  }, [wbSession?.id]);

  const [quizForm, setQuizForm] = useState({
    isQuickQuiz: true,
    questionText: "",
    options: ["Option A", "Option B", "Option C", "Option D"],
    // No default answer: nothing may look "correct" before the teacher reveals.
    correctOption: "",
    timeLimitSec: 45,
  });
  const [quizError, setQuizError] = useState<string | null>(null);
  const [launchingQuiz, setLaunchingQuiz] = useState(false);

  const currentPage = wbSession?.pages.find((p) => p.pageNumber === wbSession.activePageNumber) ?? null;
  currentPageIdRef.current = currentPage?.id ?? null;
  stageInfoRef.current = {
    background: currentPage?.background,
    cameraShape: wbSession?.cameraShape,
    cameraPosition: wbSession?.cameraPosition,
  };

  // Slide changed (or its background): the stage shows the new slide at once.
  useEffect(() => {
    const timer = setTimeout(() => postBoardToStageRef.current(), 60);
    return () => clearTimeout(timer);
  }, [currentPage?.id, currentPage?.background]);

  // The camera in the class video = this bubble: same place, size and shape.
  // Docked beside the board, it has no place on the board: default corner.
  const stageCameraPosition =
    cameraDocked || stageDimensions.width <= 0 || stageDimensions.height <= 0
      ? "UPPER_RIGHT"
      : formatFreeCameraLayout(floatCamPos.x / stageDimensions.width, floatCamPos.y / stageDimensions.height, floatCamSize / stageDimensions.height);
  const stageCameraShape = isCameraCircle ? ("CIRCULAR" as const) : ("SQUARE" as const);
  useEffect(() => {
    stageCameraRef.current = { position: stageCameraPosition, shape: stageCameraShape };
    postToStage({ t: "camera", position: stageCameraPosition, shape: stageCameraShape });
  }, [stageCameraPosition, stageCameraShape, postToStage]);


  // Read inside the Pusher handler below, which is bound once per session
  // (not re-bound on every tab change) — a ref keeps it seeing the latest
  // tab without adding `rightTab` to that effect's dependency array.
  const rightTabRef = useRef(rightTab);
  useEffect(() => {
    rightTabRef.current = rightTab;
  }, [rightTab]);

  // ---- Start-or-resume the session on mount ------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await postJson("/api/whiteboard/sessions", { batchScheduleId });
        if (!cancelled) {
          const sess = data.whiteboardSession;
          if (sess && (!sess.pages || sess.pages.length === 0)) {
            sess.pages = [{ id: "temp-p1", pageNumber: 1, objects: [], background: "blank" }];
          }
          if (sess?.pages && sess?.id) {
            sess.pages = sess.pages.map((p: any) => {
              const objects = getHydratedObjects(sess.id, p.id, p.objects, typeof p.version === "number" ? p.version : undefined);
              // Ink only this device had (e.g. drawn offline, then the page was
              // reloaded) is sent to the server again — before, it showed here
              // but never reached the students or the class PDF.
              if (objects !== p.objects && sess.status !== "ENDED" && JSON.stringify(objects) !== JSON.stringify(p.objects ?? [])) {
                recoveredInkRef.current.set(p.id, objects);
              }
              return { ...p, objects };
            });
          }
          setWbSession(sess);
          if ((sess as any)?.lastPageSwitchSeq) pageSwitchSeqRef.current = Math.max(pageSwitchSeqRef.current, (sess as any).lastPageSwitchSeq);
          if (
            sess?.livePhase === "ENDING" ||
            sess?.livePhase === "ENDED" ||
            sess?.status === "ENDED"
          ) {
            setShowPostClassModal(true);
          } else if (
            sess?.presentationUrl &&
            sess?.pages.length === 1 &&
            (sess.pages[0]?.objects?.length ?? 0) === 0
          ) {
            // Auto-load PDF onto canvas pages when entering class. Checking
            // for an un-annotated single page (not "no background image")
            // because page 1 always carries the auto-generated first slide
            // (chapter/lecture/teacher photo) as its background now -
            // handleLoadPresentationPdf's own reuseCurrentPage check already
            // sees that image background and correctly appends the PDF
            // starting at page 2 instead of overwriting page 1 with it.
            handleLoadPresentationPdf(sess);
          }
        }

      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not start the live class.");
      } finally {
        if (!cancelled) setStarting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchScheduleId]);

  // ---- Canvas engine lifecycle --------------------------------------------
  useEffect(() => {
    if (!wbSession || !baseCanvasRef.current || !activeCanvasRef.current) return;

    const engine = new CanvasEngine(
      baseCanvasRef.current,
      activeCanvasRef.current,
      (objects) => {
        pendingObjectsRef.current = objects;
        const targetPageId = enginePageIdRef.current ?? currentPageIdRef.current;
        pendingPageIdRef.current = targetPageId;
        if (targetPageId) saveQueueRef.current?.markDirty(targetPageId, objects);
        postBoardToStageRef.current();
        setSaveState((prev) => (prev === "saving" ? prev : "saving"));
        if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
        autosaveTimer.current = setTimeout(() => flushAutosaveRef.current(), 2500);
        if (!canUndoRedo.canUndo) syncUndoRedoState();
      },
      (ids: string[]) => {
        setSelectionCount((prev) => (prev === ids.length ? prev : ids.length));
      }
    );
    engineRef.current = engine;
    // Transient, non-blocking notices the engine can't show itself (e.g. the
    // bucket tool hitting an open boundary) — reuses the existing error
    // banner rather than introducing a separate toast system.
    engine.onNotice = (message) => setLoadError(message);
    engine.onToolRequested = (nextTool) => setTool(nextTool);
    engine.onClipboardChange = (count) => setClipboardCount(count);
    // The engine has no DOM of its own to render a text-entry UI, so on a
    // "text" tool click it hands the click point back here and this opens
    // a positioned <textarea> overlay instead.
    engine.onTextRequested = (pt) => {
      setTextEditor({
        id: null,
        x: pt.x,
        y: pt.y,
        text: "",
        fontSizePx: sizeRef.current * TEXT_FONT_SCALE,
        color: colorRef.current,
      });
    };
    // Laser pointer is local-only in the engine (see its own comments) — a
    // student never sees it unless we broadcast it ourselves. Throttled
    // while drawing, one final unthrottled send on pointer-up so the
    // finished stroke (and its fade) always reaches students even if the
    // last "move" tick was skipped.
    engine.onLaserUpdate = (points) => {
      const now = Date.now();
      if (now - laserBroadcastThrottleRef.current < 80) return;
      laserBroadcastThrottleRef.current = now;
      fetch(`/api/whiteboard/sessions/${wbSession.id}/laser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points, phase: "move" }),
      }).catch(() => {});
    };
    engine.onLaserFinished = (points) => {
      fetch(`/api/whiteboard/sessions/${wbSession.id}/laser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points, phase: "end" }),
      }).catch(() => {});
    };
    engine.onHistoryPush = () => {
      const pageId = enginePageIdRef.current;
      if (pageId) recordBoardStep({ kind: "ink", pageId });
    };
    engineLoadedPageRef.current = null;
    slideInkHistoryRef.current.clear();
    boardHistoryRef.current.clear();
    if (currentPage) {
      showPageInEngine(currentPage, getHydratedObjects(wbSession.id, currentPage.id, currentPage.objects));
    }

    // Keep the canvas backing store's pixel size synced to its actual
    // rendered box at all times, not just on browser-window resize. A
    // plain `window.resize` listener (the old approach) never fires for
    // layout-only changes - the side panel opening/closing, this page's
    // own initial layout still settling on mount, a PDF panel changing
    // width - so the backing store could silently go stale relative to
    // the visible card: strokes are stored correctly in virtual space
    // (see canvas-engine.ts), but syncSize()'s scale transform and pixel
    // buffer size were computed for whatever box existed the last time it
    // ran, leaving part of the visible white card outside the actually
    // synced/writable area. ResizeObserver catches every one of those
    // cases (and fires once immediately with the settled size, so it also
    // replaces the old synchronous syncSize() call that could run before
    // layout had finished). The student board mirror already uses this
    // same pattern for the same reason.
    const ro = new ResizeObserver(() => {
      canvasRectCacheRef.current = null;
      engine.syncSize();
    });
    ro.observe(baseCanvasRef.current);

    return () => {
      ro.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, [wbSession?.id]);

  const lastLoadedPageIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!engineRef.current) return;
    engineRef.current.syncSize();
    if (currentPage && currentPage.id !== lastLoadedPageIdRef.current) {
      showPageInEngine(currentPage, getHydratedObjects(wbSession?.id, currentPage.id, currentPage.objects));
    }
  }, [stageDimensions, currentPage?.id, wbSession?.id]);

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.currentTool = tool;
      engineRef.current.setTool(tool);
    }
  }, [tool]);
  useEffect(() => {
    const group = tool === "pen" ? "pen" : tool === "highlighter" || tool === "highlighter-fade" ? "highlighter" : null;
    if (group) {
      if (prevInkGroupRef.current !== group) {
        // Came (back) to this tool: its own colour and thickness return.
        const mem = inkMemoryRef.current[group];
        setColor(mem.color);
        setSize(mem.size);
      } else {
        inkMemoryRef.current[group] = { color, size };
      }
    }
    prevInkGroupRef.current = group;
  }, [tool, color, size]);
  useEffect(() => {
    if (engineRef.current) engineRef.current.currentColor = color;
  }, [color]);
  useEffect(() => {
    if (engineRef.current) engineRef.current.currentSize = size;
  }, [size]);
  useEffect(() => {
    if (engineRef.current) engineRef.current.currentPenStyle = penStyle;
  }, [penStyle]);
  useEffect(() => {
    if (engineRef.current) engineRef.current.eraserRadius = eraserRadius;
  }, [eraserRadius]);

  // Board saves: one request at a time, each slide saved to itself, every
  // stroke counted, failed saves retried (see BoardSaveQueue). A 409 means
  // the slide moved on elsewhere (e.g. a second tab): the queue adopts the
  // server version and resends what this teacher is actually looking at.
  latestPagesRef.current = wbSession?.pages ?? latestPagesRef.current;
  activePageNumberRef.current = wbSession?.activePageNumber ?? activePageNumberRef.current;
  const wbSessionId = wbSession?.id ?? null;
  useEffect(() => {
    if (!wbSessionId) return;
    // Prune localStorage backups from previous sessions so 5MB quota isn't exhausted during long classes.
    try {
      const currentPrefix = `atomic_wb_backup_${wbSessionId}_`;
      const currentBasePrefix = `atomic_wb_backup_base_${wbSessionId}_`;
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (!k) continue;
        if ((k.startsWith("atomic_wb_backup_") && !k.startsWith(currentPrefix) && !k.startsWith(currentBasePrefix))) {
          localStorage.removeItem(k);
        }
      }
    } catch {}

    const writeBackup = (pageId: string, objectsJson: string, baseVersion: number | undefined) => {
      const key = `atomic_wb_backup_${wbSessionId}_${pageId}`;
      try {
        localStorage.setItem(key, objectsJson);
        if (baseVersion !== undefined) localStorage.setItem(backupBaseKey(wbSessionId, pageId), String(baseVersion));
      } catch {
        // QuotaExceededError: evict another slide's backup and retry once.
        try {
          const prefix = `atomic_wb_backup_${wbSessionId}_`;
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && k.startsWith(prefix) && k !== key) {
              localStorage.removeItem(k);
              break;
            }
          }
          localStorage.setItem(key, objectsJson);
          if (baseVersion !== undefined) localStorage.setItem(backupBaseKey(wbSessionId, pageId), String(baseVersion));
        } catch {}
      }
    };

    const queue = new BoardSaveQueue<StrokeObject>({
      send: async (pageId, objects, baseVersion) => {
        const t0 = performance.now();
        const objectsJson = JSON.stringify(objects);
        const body = baseVersion !== undefined
          ? `{"objects":${objectsJson},"baseVersion":${JSON.stringify(baseVersion)}}`
          : `{"objects":${objectsJson}}`;
        try {
          if (typeof window !== "undefined" && "requestIdleCallback" in window) {
            window.requestIdleCallback(() => writeBackup(pageId, objectsJson, baseVersion));
          } else {
            setTimeout(() => writeBackup(pageId, objectsJson, baseVersion), 0);
          }
        } catch {}
        const res = await fetch(`/api/whiteboard/sessions/${wbSessionId}/pages/${pageId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body,
          // keepalive lets the last save outlive a closing tab, but the browser
          // REJECTS any keepalive request whose body is over 64 KB — a slide
          // passes that after about a minute of writing, and from then on every
          // save of it failed ("Failed to fetch"). So only a small slide uses it
          // (20,000 characters is under 64 KB even as 3-byte text).
          keepalive: body.length < 20_000,
        });
        const json = await res.json().catch(() => null);
        whiteboardPerf.updateAutosave(queue.unsavedPageIds.length, performance.now() - t0);
        if (res.ok && json?.success) return { ok: true, version: json.data.page.version };
        if (res.status === 409 && json?.details?.currentVersion != null) return { ok: false, conflictVersion: json.details.currentVersion };
        if (res.status === 404) return { ok: false, gone: true };
        if (res.status === 400 || res.status === 413) return { ok: false, rejected: true };
        if (res.status >= 500) throw new Error("save failed");
        return { ok: false };
      },
      onSaved: (pageId, objects, version) => {
        latestPagesRef.current = latestPagesRef.current.map((pg) =>
          pg.id === pageId ? { ...pg, objects, version } : pg
        );
        if (pageId === currentPageIdRef.current) return;
        setWbSession((prev) => {
          if (!prev) return prev;
          const curr = prev.pages.find((pg) => pg.id === pageId);
          if (curr && curr.version === version && curr.objects === objects) return prev;
          return {
            ...prev,
            pages: prev.pages.map((pg) => (pg.id === pageId ? { ...pg, objects, version } : pg)),
          };
        });
      },
      onState: (state) => setSaveState((prev) => (prev === state ? prev : state)),
      onRejected: () => setLoadError("This slide has reached the size/object limit — please add a new slide to continue writing."),
      baseVersionOf: (pageId) => latestPagesRef.current.find((pg) => pg.id === pageId)?.version,
    });
    saveQueueRef.current = queue;
    if (recoveredInkRef.current.size > 0) {
      recoveredInkRef.current.forEach((objects, pageId) => queue.markDirty(pageId, objects));
      recoveredInkRef.current.clear();
      void queue.flush();
    }
    const onOnline = () => void queue.flush();
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      queue.dispose();
      if (saveQueueRef.current === queue) saveQueueRef.current = null;
    };
  }, [wbSessionId]);

  const flushAutosave = useCallback(async () => {
    await saveQueueRef.current?.flush();
  }, []);

  useEffect(() => {
    flushAutosaveRef.current = flushAutosave;
  }, [flushAutosave]);

  // flush on page unload so a fast page-switch/tab-close doesn't lose the
  // last few strokes sitting in the debounce window
  useEffect(() => {
    const handler = () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      flushAutosave();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [flushAutosave]);

  // ---- Text tool overlay: commit / cancel / re-edit-on-double-click ------
  // Commits whatever is in the overlay right now — new text via
  // addTextObject, an in-place re-edit via updateTextObject — then always
  // drops back to the select tool, matching "place text, done" rather than
  // leaving the user in text mode where the next click would silently place
  // another box. Everything it needs travels in `textEditor` itself or via
  // stable refs, so it never goes stale and needs no dependency array.
  const commitTextEditor = useCallback(() => {
    setTextEditor((prev) => {
      if (!prev) return null;
      const engine = engineRef.current;
      if (engine) {
        if (prev.id) {
          engine.updateTextObject(prev.id, prev.text);
        } else {
          engine.addTextObject(prev.text, { x: prev.x, y: prev.y }, prev.color, prev.fontSizePx);
        }
      }
      return null;
    });
    setTool((t) => (t === "text" ? "select" : t));
  }, []);

  const cancelTextEditor = useCallback(() => {
    setTextEditor(null);
    setTool((t) => (t === "text" ? "select" : t));
  }, []);

  // Double-click an existing text object with the select tool active to
  // re-open it for editing — otherwise a typo could only ever be fixed by
  // deleting the whole object and retyping it.
  const handleCanvasDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (tool !== "select" || !engineRef.current || !activeCanvasRef.current) return;
      const rect = activeCanvasRef.current.getBoundingClientRect();
      const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
      const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0;
      const pt = { x: relX * VIRTUAL_WIDTH, y: relY * VIRTUAL_HEIGHT };
      const hit = engineRef.current.getTextObjectAt(pt);
      if (hit) {
        setTextEditor({
          id: hit.id,
          x: hit.position.x,
          y: hit.position.y,
          text: hit.text,
          fontSizePx: hit.size,
          color: hit.color,
        });
      }
    },
    [tool]
  );

  // Moves the pen dot / eraser circle once per animation frame. It never
  // touches React state (see CanvasCursor): a state update here re-rendered
  // this whole room on every pointer move while the teacher was writing.
  const cursorRafPending = useRef(false);
  const latestCursorPos = useRef<{ x: number; y: number } | null>(null);
  const canvasRectCacheRef = useRef<DOMRect | null>(null);
  const handleCanvasPointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    // If stylus pen is writing, hide DOM cursor (the physical pen tip is already on screen)
    if (e.pointerType === "pen" && e.buttons > 0) {
      cursorRef.current?.move(null);
      return;
    }
    const rect = canvasRectCacheRef.current || (canvasRectCacheRef.current = e.currentTarget.getBoundingClientRect());
    if (rect.width === 0 || rect.height === 0) return;
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;
    latestCursorPos.current = { x: relX * VIRTUAL_WIDTH, y: relY * VIRTUAL_HEIGHT };
    if (cursorRafPending.current) return;
    cursorRafPending.current = true;
    requestAnimationFrame(() => {
      cursorRafPending.current = false;
      cursorRef.current?.move(latestCursorPos.current);
    });
  }, []);

  const handleCanvasPointerLeave = useCallback(() => {
    canvasRectCacheRef.current = null;
    latestCursorPos.current = null;
    cursorRef.current?.move(null);
  }, []);

  // Notification chimes (hand-raise, chat, call-connected) fire from
  // realtime events, not a user gesture — browser autoplay policy keeps
  // the shared AudioContext suspended without one, so the very first
  // chime of the class would otherwise silently fail. Unlock it on the
  // teacher's first interaction with the room.
  useEffect(() => {
    const unlock = () => unlockAudioForNotifications();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // ---- Online student count (attendance heartbeats, every 20 s) ----------
  useEffect(() => {
    if (!wbSession?.id) return;
    let cancelled = false;
    const load = () =>
      fetch(`/api/whiteboard/sessions/${wbSession.id}/online-count`, { cache: "no-store" })
        .then((r) => r.json())
        .then((json) => {
          if (!cancelled && json?.success) setStudentCount(json.data.online ?? 0);
        })
        .catch(() => {});
    load();
    const id = setInterval(load, 20_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [wbSession?.id]);

  // ---- Pusher: class event channel + teacher-only hand-raise/quiz channels ----
  useEffect(() => {
    if (!wbSession) return;
    const client = getPusherClient();

    // Class event channel (private — see sessionChannel). The student count
    // comes from attendance heartbeats via the effect below, not from
    // channel membership.
    const presence = client.subscribe(sessionChannel(wbSession.id));
    presence.bind(WB_EVENTS.MESSAGE_SENT, () => {
      // No sound here on purpose — the product owner found a chime on
      // every chat message too disruptive during a live class. Sound is
      // reserved for hand-raise and call-connect only (playHandRaiseChime/
      // playCallConnectedChime elsewhere in this file).
      if (rightTabRef.current !== "messages") setUnreadMessages((c) => c + 1);
    });
    presence.bind(WB_EVENTS.SESSION_EXTENDED, (data: { addedMinutes: number; newScheduledEnd: string; totalExtendedMinutes: number }) => {
      setWbSession((prev) =>
        prev
          ? {
              ...prev,
              scheduledEnd: data.newScheduledEnd,
              totalExtendedMinutes: data.totalExtendedMinutes,
            }
          : prev
      );
    });
    presence.bind(WB_EVENTS.CONFIG_UPDATED, (data: any) => {
      setWbSession((prev) =>
        prev
          ? {
              ...prev,
              presentationUrl: data.presentationUrl ?? prev.presentationUrl,
              presentationName: data.presentationName ?? prev.presentationName,
              presentationType: data.presentationType ?? prev.presentationType,
              classroomTheme: data.classroomTheme ?? prev.classroomTheme,
              cameraShape: data.cameraShape ?? prev.cameraShape,
            }
          : prev
      );
    });

    const teacherCh = client.subscribe(teacherChannel(wbSession.id));
    const onHandRaiseUpdate = (data: { queue: HandRaiseQueueItem[] }) => {
      if (Array.isArray(data?.queue)) {
        setHandRaiseQueue((prev) => {
          if (data.queue.length > prev.length) {
            playHandRaiseChime();
          }
          return data.queue;
        });
      }
    };
    teacherCh.bind(WB_EVENTS.HAND_RAISE_LIST, onHandRaiseUpdate);
    presence.bind(WB_EVENTS.HAND_RAISE_LIST, onHandRaiseUpdate);

    // Track active teacher-connected students
    const onTeacherConnectUpdated = (data: { studentId: string; studentName?: string; studentUserId?: string; audioConnected: boolean; videoConnected: boolean }) => {
      if (!data?.studentId) return;
      setConnectedStudents((prev) => {
        if (!data.audioConnected && !data.videoConnected) {
          return prev.filter((s) => s.studentId !== data.studentId);
        }
        // A confirmation chime the moment the call actually connects
        // (distinct from the hand-raise-request chime that already fires
        // when the request first arrives) - only on the true
        // not-connected -> connected transition, not on every subsequent
        // state update for an already-connected student.
        const wasConnected = prev.find((s) => s.studentId === data.studentId);
        if (!wasConnected || (!wasConnected.audioConnected && !wasConnected.videoConnected)) {
          playCallConnectedChime();
        }
        const updatedItem: TeacherConnectedStudent = {
          studentId: data.studentId,
          studentName: data.studentName || "Student",
          studentUserId: data.studentUserId || data.studentId,
          audioConnected: !!data.audioConnected,
          videoConnected: !!data.videoConnected,
        };
        const idx = prev.findIndex((s) => s.studentId === data.studentId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = updatedItem;
          return next;
        }
        return [...prev, updatedItem];
      });
    };
    presence.bind(WB_EVENTS.TEACHER_CONNECT_UPDATED, onTeacherConnectUpdated);

    // Track approved hand-raise speakers as connected students
    const onSpeakerApproved = (data: { studentId: string; studentName: string; studentUserId: string; requestType: "AUDIO" | "VIDEO" }) => {
      if (!data?.studentId) return;
      setConnectedStudents((prev) => {
        const item: TeacherConnectedStudent = {
          studentId: data.studentId,
          studentName: data.studentName,
          studentUserId: data.studentUserId,
          audioConnected: true,
          videoConnected: data.requestType === "VIDEO",
        };
        if (prev.some((s) => s.studentId === data.studentId)) {
          return prev.map((s) => (s.studentId === data.studentId ? item : s));
        }
        return [...prev, item];
      });
    };
    presence.bind(WB_EVENTS.SPEAKER_APPROVED, onSpeakerApproved);

    const onSpeakerRevoked = (data: { studentId: string }) => {
      if (!data?.studentId) return;
      setConnectedStudents((prev) => prev.filter((s) => s.studentId !== data.studentId));
    };
    presence.bind(WB_EVENTS.SPEAKER_REVOKED, onSpeakerRevoked);

    teacherCh.bind(
      WB_EVENTS.QUIZ_METRICS,
      (data: { quizSessionId: string; counts: Record<string, number>; totalResponses: number; youtubeResponses?: number }) => {
        if (activeQuizIdRef.current !== data.quizSessionId) return;
        setQuizMetrics({ counts: data.counts, totalResponses: data.totalResponses, youtubeResponses: data.youtubeResponses });
      }
    );

    // Initial hand-raise queue snapshot (Pusher only pushes on change).
    const refreshHandRaises = () => {
      getJson(`/api/whiteboard/sessions/${wbSession.id}/hand-raise`)
        .then((data) => {
          if (Array.isArray(data?.queue)) {
            setHandRaiseQueue((prev) => (JSON.stringify(prev) === JSON.stringify(data.queue) ? prev : data.queue));
          }
        })
        .catch(() => {});
    };
    refreshHandRaises();

    // Initial teacher-connect snapshot
    getJson(`/api/whiteboard/sessions/${wbSession.id}/teacher-connect`)
      .then((data) => {
        if (Array.isArray(data?.connections)) {
          const active = data.connections
            .filter((c: any) => c.audioConnected || c.videoConnected)
            .map((c: any) => ({
              studentId: c.studentId,
              studentName: c.studentName || "Student",
              studentUserId: c.studentUserId,
              audioConnected: !!c.audioConnected,
              videoConnected: !!c.videoConnected,
            }));
          setConnectedStudents(active);
        }
      })
      .catch(() => {});

    // 3-second fallback interval so teacher never misses a hand raise due to socket latency
    const handRaisePoll = setInterval(refreshHandRaises, 3000);

    return () => {
      clearInterval(handRaisePoll);
      client.unsubscribe(sessionChannel(wbSession.id));
      client.unsubscribe(teacherChannel(wbSession.id));
    };
  }, [wbSession?.id]);

  // ---- Page navigation -----------------------------------------------------
  /** Clamps panOffset (board px) so the zoomed slide always covers the
   * board frame: at most half of the extra size in each direction. */
  function clampPan(x: number, y: number, currentZoom: number): { x: number; y: number } {
    const maxPanX = Math.max(0, (stageDimensions.width * (currentZoom - 1)) / 2);
    const maxPanY = Math.max(0, (stageDimensions.height * (currentZoom - 1)) / 2);
    return {
      x: Math.min(maxPanX, Math.max(-maxPanX, x)),
      y: Math.min(maxPanY, Math.max(-maxPanY, y)),
    };
  }

  function panBy(dxScreenPx: number, dyScreenPx: number) {
    setPanOffset((prev) => clampPan(prev.x + dxScreenPx, prev.y + dyScreenPx, zoom));
  }

  // The ink follows the same view as the slide image (see panOffset above).
  const viewPan = {
    x: stageDimensions.width > 0 ? panOffset.x / stageDimensions.width : 0,
    y: stageDimensions.height > 0 ? panOffset.y / stageDimensions.height : 0,
  };
  useEffect(() => {
    engineRef.current?.setView(zoom, viewPan.x, viewPan.y);
  }, [zoom, viewPan.x, viewPan.y, currentPage?.id]);

  // The stream (the app's stage window / OBS page) shows the same zoom, so
  // students see what the teacher zoomed into. Sent at most ~6 times a second,
  // and repeated every 8 s while zoomed in case one message was missed.
  const viewSendRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; last: string }>({ timer: null, last: "" });
  useEffect(() => {
    if (!wbSession?.id || wbSession.livePhase !== "LIVE") return;
    const payload = { zoom: Math.round(zoom * 100) / 100, panX: Math.round(viewPan.x * 1000) / 1000, panY: Math.round(viewPan.y * 1000) / 1000 };
    // Desktop app: straight to the stage window, at once.
    stageViewRef.current = payload;
    postToStage({ t: "view", ...payload });
    const key = JSON.stringify(payload);
    const send = () => {
      viewSendRef.current.last = key;
      void fetch(`/api/whiteboard/sessions/${wbSession.id}/view`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: key,
        keepalive: true,
      }).catch(() => undefined);
    };
    if (viewSendRef.current.timer) clearTimeout(viewSendRef.current.timer);
    if (key !== viewSendRef.current.last) viewSendRef.current.timer = setTimeout(send, 150);
    const repeat = zoom > 1 ? window.setInterval(send, 8000) : null;
    return () => {
      if (repeat) window.clearInterval(repeat);
    };
  }, [zoom, viewPan.x, viewPan.y, wbSession?.id, wbSession?.livePhase, postToStage]);

  // Ctrl + wheel (or a touchpad pinch) zooms the slide, like PowerPoint. A
  // native non-passive listener: React's onWheel cannot stop the page zoom.
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((z + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)) * 10) / 10)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [wbSession?.id]);

  // Re-clamp (or fully reset) pan whenever zoom changes, so zooming back
  // out never leaves the stage stuck off-center with nothing to actually
  // pan to anymore.
  useEffect(() => {
    if (zoom <= 1) {
      setPanOffset({ x: 0, y: 0 });
      return;
    }
    setPanOffset((prev) => clampPan(prev.x, prev.y, zoom));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, stageDimensions.width, stageDimensions.height]);

  async function switchToPage(pageNumber: number) {
    if (!wbSession || !engineRef.current) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);

    // 1. Optimistic snapshot: save current slide strokes to memory immediately
    const currentEngine = engineRef.current;
    const currentOutPageId = enginePageIdRef.current;
    if (currentOutPageId && currentEngine) {
      const currentObjs = currentEngine.getObjects();
      saveQueueRef.current?.markDirty(currentOutPageId, currentObjs);
      latestPagesRef.current = latestPagesRef.current.map((p) =>
        p.id === currentOutPageId ? { ...p, objects: currentObjs } : p
      );
      setWbSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) => (p.id === currentOutPageId ? { ...p, objects: currentObjs } : p)),
        };
      });
    }

    const target = latestPagesRef.current.find((p) => p.pageNumber === pageNumber);
    if (!target) return;

    // 2. Instant optimistic render (0ms freeze)
    activePageNumberRef.current = pageNumber;
    setWbSession((prev) => (prev ? { ...prev, activePageNumber: pageNumber } : prev));
    showPageInEngine(target, getHydratedObjects(wbSession.id, target.id, target.objects));

    // 3. Background persist without blocking UI navigation
    flushAutosave().catch((err) => console.warn("[flushAutosave_bg_warn]", err));
    pendingObjectsRef.current = null;
    pendingPageIdRef.current = null;

    const seq = ++pageSwitchSeqRef.current;
    patchJson(`/api/whiteboard/sessions/${wbSession.id}`, { activePageNumber: pageNumber, pageSwitchSeq: seq })
      .then(() => {
        if (seq === pageSwitchSeqRef.current) {
          setSaveState("saved");
        }
      })
      .catch((err) => {
        if (seq === pageSwitchSeqRef.current) {
          console.error("[switchToPage_error]", pageNumber, err);
          setSaveState("offline");
        }
      });
  }

  /** Slides after a new one was put in: the server's order, keeping what this tab already holds for each slide. */
  function mergeInsertedPage(prevPages: WhiteboardPage[], data: { page: WhiteboardPage; pages?: WhiteboardPage[] }): WhiteboardPage[] {
    if (!data.pages) return [...prevPages.filter((p) => p.id !== data.page.id), data.page];
    return data.pages.map((sp) => {
      const local = prevPages.find((p) => p.id === sp.id);
      return local ? { ...local, pageNumber: sp.pageNumber } : sp;
    });
  }

  // ---- One undo/redo history for the whole board ---------------------------
  // See src/lib/whiteboard/board-history.ts. Every engine change (onHistoryPush)
  // and every slide change is recorded; Ctrl+Z / Ctrl+Y step through them.
  function recordBoardStep(step: BoardStep<StrokeObject>) {
    boardHistoryRef.current.record(step);
    setUndoRedoTick();
  }

  function sortedPageIds(): string[] {
    return [...latestPagesRef.current].sort((a, b) => a.pageNumber - b.pageNumber).map((p) => p.id);
  }

  function setPages(pages: WhiteboardPage[], activePageNumber: number) {
    latestPagesRef.current = pages;
    activePageNumberRef.current = activePageNumber;
    setWbSession((prev) => (prev ? { ...prev, pages, activePageNumber } : prev));
  }

  /** Puts a slide into the canvas engine, keeping each slide's own undo steps. */
  function showPageInEngine(page: { id: string } | null | undefined, objects: StrokeObject[]) {
    const pageId = page?.id ?? null;
    enginePageIdRef.current = pageId;
    lastLoadedPageIdRef.current = pageId;
    const engine = engineRef.current;
    if (!engine) return;
    const prev = engineLoadedPageRef.current;
    if (prev && prev !== pageId) {
      slideInkHistoryRef.current.delete(prev);
      slideInkHistoryRef.current.set(prev, engine.getHistory());
      if (slideInkHistoryRef.current.size > 12) {
        const oldest = slideInkHistoryRef.current.keys().next().value;
        if (oldest !== undefined) slideInkHistoryRef.current.delete(oldest);
      }
    }
    const history = prev === pageId ? engine.getHistory() : pageId ? slideInkHistoryRef.current.get(pageId) : undefined;
    engine.loadObjects(objects);
    engine.setHistory(history);
    engineLoadedPageRef.current = pageId;
  }

  async function settleSaves() {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    await flushAutosave();
    pendingObjectsRef.current = null;
    pendingPageIdRef.current = null;
  }

  /** A new slide on the server, opened on the board. */
  async function createSlide(body: { afterPageNumber?: number; duplicateOfPageId?: string; background?: string; objects?: StrokeObject[] }) {
    if (!wbSession) throw new Error("The class is not open.");
    await settleSaves();
    const data = await postJson(`/api/whiteboard/sessions/${wbSession.id}/pages`, body);
    const page = data.page as WhiteboardPage;
    const pages = mergeInsertedPage(latestPagesRef.current, data).map((p) => (p.id === page.id ? page : p));
    setPages(pages, page.pageNumber);
    showPageInEngine(page, (Array.isArray(page.objects) ? page.objects : []) as StrokeObject[]);
    return page;
  }

  /** Deletes a slide and returns what is needed to bring it back. */
  async function removeSlide(pageId: string): Promise<SlideSnapshot | null> {
    if (!wbSession || latestPagesRef.current.length <= 1) return null;
    await settleSaves();
    const page = latestPagesRef.current.find((p) => p.id === pageId);
    if (!page) return null;
    const objects =
      enginePageIdRef.current === pageId && engineRef.current
        ? engineRef.current.getObjects()
        : ((Array.isArray(page.objects) ? page.objects : []) as StrokeObject[]);
    const snapshot: SlideSnapshot = {
      pageNumber: page.pageNumber,
      // A pasted picture (data: link) is too big to send back; such a slide returns plain.
      background: page.background && page.background.length <= 2000 ? page.background : undefined,
      objects: JSON.parse(JSON.stringify(objects)) as StrokeObject[],
    };
    const data = await deleteJson(`/api/whiteboard/sessions/${wbSession.id}/pages/${pageId}`);
    const pages = (data.pages as WhiteboardPage[]).map((sp) => {
      const local = latestPagesRef.current.find((p) => p.id === sp.id);
      return local ? { ...local, pageNumber: sp.pageNumber } : sp;
    });
    setPages(pages, data.activePageNumber);
    const nextActive = pages.find((pg) => pg.pageNumber === data.activePageNumber);
    showPageInEngine(nextActive, nextActive ? getHydratedObjects(wbSession.id, nextActive.id, nextActive.objects) : []);
    return snapshot;
  }

  /** Brings a deleted slide back at its old place (with its ink and its undo steps). */
  async function restoreSlide(snap: SlideSnapshot, oldId: string) {
    const page = await createSlide({
      afterPageNumber: Math.max(0, snap.pageNumber - 1),
      background: snap.background,
      objects: snap.objects,
    });
    const ink = slideInkHistoryRef.current.get(oldId);
    if (ink) {
      slideInkHistoryRef.current.delete(oldId);
      engineRef.current?.setHistory(ink);
    }
    return page.id;
  }

  async function applySlideOrder(orderedIds: string[]) {
    if (!wbSession) return;
    await settleSaves();
    const data = await patchJson(`/api/whiteboard/sessions/${wbSession.id}/pages/reorder`, { orderedPageIds: orderedIds });
    if (!data?.pages) return;
    const sorted = (data.pages as WhiteboardPage[])
      .map((sp) => {
        const local = latestPagesRef.current.find((p) => p.id === sp.id);
        return local ? { ...local, pageNumber: sp.pageNumber } : sp;
      })
      .sort((a, b) => a.pageNumber - b.pageNumber);
    const active = data.activePageNumber ?? activePageNumberRef.current;
    setPages(sorted, active);
    const activePg = sorted.find((p) => p.pageNumber === active);
    if (activePg && activePg.id !== enginePageIdRef.current) {
      showPageInEngine(activePg, getHydratedObjects(wbSession.id, activePg.id, activePg.objects));
    }
  }

  const boardHistoryOps: BoardHistoryOps<StrokeObject> = {
    async inkStep(pageId, dir) {
      const engine = engineRef.current;
      const page = latestPagesRef.current.find((p) => p.id === pageId);
      if (!engine || !page) return false;
      if (enginePageIdRef.current !== pageId) await switchToPage(page.pageNumber);
      if (enginePageIdRef.current !== pageId) return false;
      if (dir === "undo" ? !engine.canUndo() : !engine.canRedo()) return false;
      if (dir === "undo") engine.undo();
      else engine.redo();
      return true;
    },
    removeSlide,
    restoreSlide,
    currentOrder: sortedPageIds,
    applyOrder: applySlideOrder,
    hasSlide: (pageId) => latestPagesRef.current.some((p) => p.id === pageId),
  };

  async function stepBoardHistory(dir: "undo" | "redo") {
    try {
      await boardHistoryRef.current.step(dir, boardHistoryOps);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : dir === "undo" ? "Could not undo that." : "Could not redo that.");
    } finally {
      setUndoRedoTick();
    }
  }

  /** A new slide follows the look of the one on screen (dark stays dark); after a PPT/PDF slide, the last themed slide before it. */
  function themeForNewSlide(): string | undefined {
    const isTheme = (b: string | undefined) => typeof b === "string" && b.length > 0 && !/^(https?:|data:|blob:)/.test(b);
    const sorted = [...latestPagesRef.current].sort((a, b) => a.pageNumber - b.pageNumber);
    const idx = sorted.findIndex((p) => p.pageNumber === activePageNumberRef.current);
    for (let i = idx; i >= 0; i--) {
      if (isTheme(sorted[i]?.background)) return sorted[i]!.background;
    }
    return undefined;
  }

  // New blank slide, right after the one on screen (not at the end).
  async function addPage() {
    if (!wbSession) return;
    try {
      const page = await createSlide({ afterPageNumber: activePageNumberRef.current, background: themeForNewSlide() });
      recordBoardStep({ kind: "slide-add", pageId: page.id });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not add a page.");
    }
  }

  async function handleAddPageWithTemplate(bgValue: string) {
    if (!wbSession) return;
    try {
      const page = await createSlide({ afterPageNumber: activePageNumberRef.current, background: bgValue });
      recordBoardStep({ kind: "slide-add", pageId: page.id });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not add template page.");
    }
  }

  // Global shortcuts for educator whiteboard: Ctrl+D for Templates, Ctrl+Z, Ctrl+Y, Shift+N, Shift+C
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger shortcuts if typing inside text area or text input
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }

      // Selection: Delete/Backspace removes it; Ctrl/Cmd+C / +V copy & paste.
      if ((e.key === "Delete" || e.key === "Backspace") && engineRef.current?.getSelectionCount()) {
        e.preventDefault();
        engineRef.current.deleteSelected();
        setUndoRedoTick();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "C") && engineRef.current?.getSelectionCount()) {
        engineRef.current.copySelected();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "v" || e.key === "V")) {
        if (engineRef.current) {
          e.preventDefault();
          engineRef.current.pasteClipboard();
          setUndoRedoTick();
        }
        return;
      }

      // Ctrl+D -> Duplicate: the selected ink if something is selected,
      // otherwise the whole slide (placed right after it), like PowerPoint.
      if ((e.ctrlKey || e.metaKey) && (e.key === "d" || e.key === "D")) {
        e.preventDefault();
        e.stopPropagation();
        if (engineRef.current?.getSelectionCount()) {
          engineRef.current.duplicateSelected();
        } else {
          const page = latestPagesRef.current.find((p) => p.pageNumber === activePageNumberRef.current);
          if (page) void duplicatePage(page);
        }
        return;
      }

      // Ctrl+Z -> Undo (one action per press, slides included — see recordBoardStep)
      if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z") && !e.shiftKey) {
        e.preventDefault();
        void stepBoardHistory("undo");
        return;
      }

      // Ctrl+Y or Ctrl+Shift+Z -> Redo
      if (
        ((e.ctrlKey || e.metaKey) && (e.key === "y" || e.key === "Y")) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "z" || e.key === "Z"))
      ) {
        e.preventDefault();
        void stepBoardHistory("redo");
        return;
      }

      // Shift+N -> Add page
      if (e.shiftKey && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        addPage();
        return;
      }

      // Shift+C -> Clear page ink
      if (e.shiftKey && (e.key === "c" || e.key === "C")) {
        e.preventDefault();
        engineRef.current?.clearInk();
        return;
      }

      // Page navigation: PageDown / Alt+Right / plain ArrowDown -> Next Page,
      // PageUp / Alt+Left / plain ArrowUp -> Prev Page. Plain arrow keys were
      // never bound before this - added since teachers expect the literal
      // "up/down" keys to move slides, same as the on-screen Next/Prev
      // buttons right next to them.
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === "PageDown" || (!e.altKey && e.key === "ArrowDown") || (e.altKey && e.key === "ArrowRight"))
      ) {
        if (wbSession && wbSession.activePageNumber < wbSession.pages.length) {
          e.preventDefault();
          switchToPage(wbSession.activePageNumber + 1);
        }
        return;
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === "PageUp" || (!e.altKey && e.key === "ArrowUp") || (e.altKey && e.key === "ArrowLeft"))
      ) {
        if (wbSession && wbSession.activePageNumber > 1) {
          e.preventDefault();
          switchToPage(wbSession.activePageNumber - 1);
        }
        return;
      }

      // Pen tablet quick tool shortcuts (1=Pen, 2=Highlighter, 3=Eraser, 4=Select, T=Text)
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === "1" || e.key === "p" || e.key === "P") {
          setTool("pen");
          return;
        }
        if (e.key === "2" || e.key === "h" || e.key === "H") {
          setTool("highlighter");
          return;
        }
        if (e.key === "3" || e.key === "e" || e.key === "E") {
          setTool("stroke-eraser");
          return;
        }
        if (e.key === "4" || e.key === "s" || e.key === "S") {
          setTool("select");
          return;
        }
        if (e.key === "t" || e.key === "T") {
          setTool("text");
          return;
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [wbSession?.id, wbSession?.activePageNumber, wbSession?.pages.length]);

  // Copy of a slide (its background and ink), placed right after it.
  async function duplicatePage(page: WhiteboardPage) {
    if (!wbSession) return;
    try {
      const copy = await createSlide({ afterPageNumber: page.pageNumber, duplicateOfPageId: page.id });
      recordBoardStep({ kind: "slide-add", pageId: copy.id });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not duplicate this slide.");
    }
  }

  // Delete any slide from the slide panel (not only the one on screen).
  async function deletePageById(page: WhiteboardPage) {
    if (!wbSession || wbSession.pages.length <= 1) return;
    if (!window.confirm(`Delete slide ${page.pageNumber}? (Ctrl+Z brings it back.)`)) return;
    try {
      const snapshot = await removeSlide(page.id);
      if (snapshot) recordBoardStep({ kind: "slide-delete", pageId: page.id, snapshot });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not delete this slide.");
    }
  }

  async function deleteCurrentPage() {
    if (!currentPage) return;
    await deletePageById(currentPage);
  }

  async function movePage(page: WhiteboardPage, direction: "up" | "down" | "top" | "bottom") {
    if (!wbSession) return;
    const before = sortedPageIds();
    const from = before.indexOf(page.id);
    if (from < 0) return;
    let to = from;
    if (direction === "up") to = from - 1;
    else if (direction === "down") to = from + 1;
    else if (direction === "top") to = 0;
    else if (direction === "bottom") to = before.length - 1;

    if (to < 0 || to >= before.length || to === from) return;
    const after = [...before];
    after.splice(from, 1);
    after.splice(to, 0, page.id);

    // Optimistic UI update for instantaneous fluid feel
    const sorted = [...wbSession.pages].sort((a, b) => a.pageNumber - b.pageNumber);
    const movedIdx = sorted.findIndex((p) => p.id === page.id);
    if (movedIdx !== -1) {
      const nextPages = [...sorted];
      const [movedPg] = nextPages.splice(movedIdx, 1);
      nextPages.splice(to, 0, movedPg!);
      const updatedSorted = nextPages.map((pg, idx) => ({ ...pg, pageNumber: idx + 1 }));
      let newActiveNumber = wbSession.activePageNumber;
      if (page.pageNumber === wbSession.activePageNumber) {
        newActiveNumber = to + 1;
      }
      setPages(updatedSorted, newActiveNumber);
    }

    try {
      await applySlideOrder(after);
      recordBoardStep({ kind: "slide-order", before, after });
    } catch (err) {
      console.error("[movePage error]", err);
      setPages(sorted, wbSession.activePageNumber);
      setLoadError(err instanceof Error ? err.message : "Could not reorder slides.");
    }
  }

  async function handleDropReorder(targetIndex: number) {
    stopAutoScroll();
    if (!wbSession || !draggedSlideId) return;
    const sorted = [...wbSession.pages].sort((a, b) => a.pageNumber - b.pageNumber);
    const fromIndex = sorted.findIndex((p) => p.id === draggedSlideId);
    if (fromIndex === -1 || fromIndex === targetIndex) {
      setDraggedSlideId(null);
      setDragOverSlideIndex(null);
      return;
    }

    // PowerPoint-style array reorder
    const nextPages = [...sorted];
    const [movedPage] = nextPages.splice(fromIndex, 1);
    nextPages.splice(targetIndex, 0, movedPage!);

    // Re-index page numbers 1-based
    const updatedSorted = nextPages.map((pg, idx) => ({ ...pg, pageNumber: idx + 1 }));
    const orderedIds = updatedSorted.map((pg) => pg.id);

    // Active page tracking
    const activePage = sorted.find((p) => p.pageNumber === wbSession.activePageNumber);
    let newActiveNumber = wbSession.activePageNumber;
    if (activePage) {
      const newActiveIdx = updatedSorted.findIndex((p) => p.id === activePage.id);
      if (newActiveIdx !== -1) newActiveNumber = newActiveIdx + 1;
    }

    // Optimistic UI update for instantaneous fluid feel
    setPages(updatedSorted, newActiveNumber);
    setDraggedSlideId(null);
    setDragOverSlideIndex(null);

    try {
      await applySlideOrder(orderedIds);
      recordBoardStep({ kind: "slide-order", before: sorted.map((p) => p.id), after: orderedIds });
    } catch (err) {
      console.error("[reorder error]", err);
      setPages(sorted, wbSession.activePageNumber);
      setLoadError("Could not reorder slides. Please try again.");
    }
  }

  const [exportingPdf, setExportingPdf] = useState(false);

  const exportBoardAsPdf = useCallback(async () => {
    if (!wbSession || !currentPage || exportingPdf) return;
    setExportingPdf(true);
    try {
      commitTextEditor();
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      await flushAutosave();

      const sortedPages = [...wbSession.pages].sort((a, b) => a.pageNumber - b.pageNumber);
      const orderedPageIds = sortedPages.map((p) => p.id);

      const res = await fetch(`/api/whiteboard/sessions/${wbSession.id}/export-pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: scheduleTitle || "Whiteboard",
          orderedPageIds,
          currentPage: {
            id: currentPage.id,
            pageNumber: currentPage.pageNumber,
            background: currentPage.background,
            objects: engineRef.current?.getObjects?.() ?? currentPage.objects,
          },
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Could not export this lecture as a PDF.");
      }

      const safeTitle = (scheduleTitle || "Whiteboard").replace(/[^a-z0-9]/gi, "_");
      const link = document.createElement("a");
      link.download = `${safeTitle}.pdf`;
      if ((res.headers.get("content-type") || "").includes("application/json")) {
        // The file is in storage (a whole lecture is too big for a direct response).
        const out = await res.json();
        if (!out?.data?.url) throw new Error(out?.error || "Could not export this lecture as a PDF.");
        link.href = out.data.url;
        link.click();
      } else {
        const objectUrl = URL.createObjectURL(await res.blob());
        link.href = objectUrl;
        link.click();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not export this lecture as a PDF.");
    } finally {
      setExportingPdf(false);
    }
  }, [wbSession, currentPage, scheduleTitle, exportingPdf, flushAutosave]);

  async function handleLoadLocalPdf(file: File) {
    if (pdfConversionInFlightRef.current || !wbSession) return;
    setOpenPopup(null);
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    await flushAutosave();

    setPdfLoadState({ loading: true, progress: "Reading PDF document…", error: null });
    const sessionId = wbSession.id;
    let firstNewPageNumber: number | null = null;
    pdfConversionInFlightRef.current = true;

    try {
      const arrayBuffer = await file.arrayBuffer();
      const pdfjsLib = await import("pdfjs-dist");
      pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const doc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const existingPageCount = wbSession.pages.length;

      const currentPg = wbSession.pages.find((p) => p.pageNumber === wbSession.activePageNumber) ?? null;
      const reuseCurrentPage =
        existingPageCount === 1 &&
        currentPg != null &&
        (currentPg.objects?.length ?? 0) === 0 &&
        !isBackgroundImageUrl(currentPg.background);

      const prepared: { pageId: string; pageNumber: number; dataUrl: string }[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        setPdfLoadState({
          loading: true,
          progress: `Preparing slide ${i} of ${doc.numPages}…`,
          error: null,
        });

        const pdfPage = await doc.getPage(i);
        const unscaledViewport = pdfPage.getViewport({ scale: 1 });
        const scaleX = VIRTUAL_WIDTH / unscaledViewport.width;
        const scaleY = VIRTUAL_HEIGHT / unscaledViewport.height;
        const fitScale = Math.min(scaleX, scaleY);
        const scaledViewport = pdfPage.getViewport({ scale: fitScale });

        const offscreen = document.createElement("canvas");
        offscreen.width = VIRTUAL_WIDTH;
        offscreen.height = VIRTUAL_HEIGHT;
        const offCtx = offscreen.getContext("2d");
        if (!offCtx) throw new Error("Could not prepare the page image (canvas unavailable).");
        offCtx.fillStyle = "#ffffff";
        offCtx.fillRect(0, 0, VIRTUAL_WIDTH, VIRTUAL_HEIGHT);

        const offsetX = Math.round((VIRTUAL_WIDTH - scaledViewport.width) / 2);
        const offsetY = Math.round((VIRTUAL_HEIGHT - scaledViewport.height) / 2);
        offCtx.save();
        offCtx.translate(offsetX, offsetY);
        await pdfPage.render({ canvasContext: offCtx, viewport: scaledViewport }).promise;
        offCtx.restore();
        const dataUrl = offscreen.toDataURL("image/png");

        let targetPageId: string;
        let targetPageNumber: number;
        if (i === 1 && reuseCurrentPage) {
          targetPageId = currentPg!.id;
          targetPageNumber = currentPg!.pageNumber;
        } else {
          const data = await postJson(`/api/whiteboard/sessions/${sessionId}/pages`);
          const newPage = data.page as WhiteboardPage;
          setWbSession((prev) =>
            prev ? { ...prev, pages: [...prev.pages, newPage], activePageNumber: newPage.pageNumber } : prev
          );
          targetPageId = newPage.id;
          targetPageNumber = newPage.pageNumber;
        }

        prepared.push({ pageId: targetPageId, pageNumber: targetPageNumber, dataUrl });
      }

      firstNewPageNumber = prepared[0]?.pageNumber ?? null;
      if (firstNewPageNumber !== null) {
        await switchToPage(firstNewPageNumber);
      }

      if (prepared.length > 0) {
        setPdfLoadState({
          loading: true,
          progress: `Uploading ${prepared.length} slide${prepared.length === 1 ? "" : "s"}…`,
          error: null,
        });

        const UPLOAD_CONCURRENCY = 6;
        let firstUploadError: string | null = null;
        for (let start = 0; start < prepared.length; start += UPLOAD_CONCURRENCY) {
          const batch = prepared.slice(start, start + UPLOAD_CONCURRENCY);
          await Promise.all(
            batch.map(async ({ pageId, dataUrl }) => {
              try {
                const background = await uploadPageBackgroundImage(sessionId, pageId, dataUrl);
                setWbSession((prev) =>
                  prev
                    ? { ...prev, pages: prev.pages.map((p) => (p.id === pageId ? { ...p, background } : p)) }
                    : prev
                );
              } catch (err) {
                firstUploadError =
                  firstUploadError ?? (err instanceof Error ? err.message : "Could not upload a rendered slide image.");
              }
            })
          );
        }
        if (firstUploadError) throw new Error(firstUploadError);
      }

      setPdfLoadState({ loading: false, progress: null, error: null });
    } catch (err) {
      if (firstNewPageNumber !== null) switchToPage(firstNewPageNumber).catch(() => undefined);
      setPdfLoadState({
        loading: false,
        progress: null,
        error: err instanceof Error ? err.message : "Could not load the presentation PDF.",
      });
    } finally {
      pdfConversionInFlightRef.current = false;
    }
  }

  // ---- Slide background (More menu / Theme modal / PDF upload) --------------
  async function handleBackgroundFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file || !wbSession || !currentPage) return;

    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      handleLoadLocalPdf(file);
      return;
    }

    setUploadingBackground(true);
    setOpenPopup(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(
        `/api/whiteboard/sessions/${wbSession.id}/pages/${currentPage.id}/background`,
        { method: "POST", body: formData }
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Upload failed");
      const background: string = json.data.page.background;
      setWbSession((prev) =>
        prev
          ? { ...prev, pages: prev.pages.map((p) => (p.id === currentPage.id ? { ...p, background } : p)) }
          : prev
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not upload the background.");
    } finally {
      setUploadingBackground(false);
    }
  }

  /** Shared by handleLoadPresentationPdf: converts a rendered-page data URL
   * into a File and posts it through the existing background-upload route
   * — the same request handleBackgroundFileChange/handleInsertSimulationImage
   * make, just parameterized on which page it targets. */
  async function uploadPageBackgroundImage(sessionId: string, pageId: string, dataUrl: string): Promise<string> {
    const blob = await (await fetch(dataUrl)).blob();
    const file = new File([blob], `pdf-page-${Date.now()}.png`, { type: "image/png" });
    const formData = new FormData();
    formData.append("file", file);
    const uploadRes = await fetch(`/api/whiteboard/sessions/${sessionId}/pages/${pageId}/background`, {
      method: "POST",
      body: formData,
    });
    const json = await uploadRes.json();
    if (!uploadRes.ok || !json.success) {
      throw new Error(json.error ?? "Could not upload the rendered page image.");
    }
    return json.data.page.background as string;
  }

  /**
   * Pulls the PDF uploaded via the Pre-Flight "Material & Setup" wizard onto
   * the board as real, annotatable pages — before this, `presentationUrl`
   * was only ever shown as a filename badge in the header and never
   * actually reached the canvas. Renders each page client-side with pdfjs
   * (same proven approach as src/components/shared/WhiteboardCanvas.tsx's
   * PDF import — dynamic import + the /public pdf.worker.min.mjs asset, so
   * webpack/Terser never has to touch the worker's ES module code), then
   * uploads each rendered page through the existing per-page background
   * route so it persists and board-mirrors to students exactly like any
   * other background image.
   *
   * Never silently swallows a failure: every error (download, corrupt PDF,
   * page-cap, an individual upload) lands in pdfLoadState.error so the
   * teacher sees it, instead of the page quietly staying blank.
   */
  async function handleLoadPresentationPdf(sessionArg?: WhiteboardSession) {
    if (pdfConversionInFlightRef.current) return;
    const activeSess = sessionArg || wbSession;
    if (!activeSess) return;
    const url = activeSess.presentationUrl;
    const isPdf = !!url && (activeSess.presentationType === "PDF" || /\.pdf(\?|$)/i.test(url));
    if (!url || !isPdf) {
      setPdfLoadState({
        loading: false,
        progress: null,
        error: "No PDF is set for this class yet — add one via Material & Setup first.",
      });
      return;
    }

    setOpenPopup(null);
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    await flushAutosave();

    setPdfLoadState({ loading: true, progress: "Downloading PDF…", error: null });
    const sessionId = activeSess.id;
    let firstNewPageNumber: number | null = null;
    pdfConversionInFlightRef.current = true;

    try {
      // The stored link can be a signed link that has expired (they last 10
      // minutes); ask the server for one that works now.
      let downloadUrl = url;
      try {
        const fresh = await fetch(`/api/whiteboard/sessions/${sessionId}/presentation`, { cache: "no-store" });
        const freshJson = await fresh.json().catch(() => null);
        if (fresh.ok && freshJson?.success && freshJson.data?.url) downloadUrl = freshJson.data.url;
      } catch {
        // fall back to the stored link
      }
      const fileRes = await fetch(downloadUrl);
      if (!fileRes.ok) throw new Error(`Could not download the presentation file (HTTP ${fileRes.status}).`);
      const arrayBuffer = await fileRes.arrayBuffer();

      const pdfjsLib = await import("pdfjs-dist");
      pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const doc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const existingPageCount = activeSess.pages.length;

      // Reuse the current page as slide 1's canvas only when it's the
      // untouched default first page of a brand-new session — never
      // silently overwrite a page the teacher has already drawn on.
      const currentPg = activeSess.pages.find((p) => p.pageNumber === activeSess.activePageNumber) ?? null;
      const reuseCurrentPage =
        existingPageCount === 1 &&
        currentPg != null &&
        (currentPg.objects?.length ?? 0) === 0 &&
        !isBackgroundImageUrl(currentPg.background);

      // Phase 1 — render every page and create (or reuse) its WhiteboardPage
      // row. Kept sequential: rendering shares one pdf.js worker, and page
      // numbering is assigned by the server from a running count, which
      // isn't safe to race across parallel create calls. Nothing here
      // crosses the network with image bytes yet, so this phase alone is
      // fast even for a large deck.
      const prepared: { pageId: string; pageNumber: number; dataUrl: string }[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        setPdfLoadState({
          loading: true,
          progress: `Preparing slide ${i} of ${doc.numPages}…`,
          error: null,
        });

        const pdfPage = await doc.getPage(i);
        const unscaledViewport = pdfPage.getViewport({ scale: 1 });
        const scaleX = VIRTUAL_WIDTH / unscaledViewport.width;
        const scaleY = VIRTUAL_HEIGHT / unscaledViewport.height;
        const fitScale = Math.min(scaleX, scaleY);
        const scaledViewport = pdfPage.getViewport({ scale: fitScale });

        const offscreen = document.createElement("canvas");
        offscreen.width = VIRTUAL_WIDTH;
        offscreen.height = VIRTUAL_HEIGHT;
        const offCtx = offscreen.getContext("2d");
        if (!offCtx) throw new Error("Could not prepare the page image (canvas unavailable).");
        offCtx.fillStyle = "#ffffff";
        offCtx.fillRect(0, 0, VIRTUAL_WIDTH, VIRTUAL_HEIGHT);

        // Center the page horizontally and vertically on 1920x1080 slide
        const offsetX = Math.round((VIRTUAL_WIDTH - scaledViewport.width) / 2);
        const offsetY = Math.round((VIRTUAL_HEIGHT - scaledViewport.height) / 2);
        offCtx.save();
        offCtx.translate(offsetX, offsetY);
        await pdfPage.render({ canvasContext: offCtx, viewport: scaledViewport }).promise;
        offCtx.restore();
        const dataUrl = offscreen.toDataURL("image/png");

        let targetPageId: string;
        let targetPageNumber: number;
        if (i === 1 && reuseCurrentPage && currentPg) {
          targetPageId = currentPg.id;
          targetPageNumber = currentPg.pageNumber;
        } else {
          const data = await postJson(`/api/whiteboard/sessions/${sessionId}/pages`);
          const newPage = data.page as WhiteboardPage;
          setWbSession((prev) =>
            prev ? { ...prev, pages: [...prev.pages, newPage], activePageNumber: newPage.pageNumber } : prev
          );
          targetPageId = newPage.id;
          targetPageNumber = newPage.pageNumber;
        }

        prepared.push({ pageId: targetPageId, pageNumber: targetPageNumber, dataUrl });
      }

      firstNewPageNumber = prepared[0]?.pageNumber ?? null;

      // Jump to the first slide now — the teacher doesn't need to wait for
      // every background image to finish uploading before the board is
      // usable; each slide's image just pops in as its own upload lands.
      if (firstNewPageNumber !== null) {
        await switchToPage(firstNewPageNumber);
      }

      // Phase 2 — upload every rendered image in parallel, a handful at a
      // time, instead of one full network round-trip per page in strict
      // sequence (the actual reason a large deck crawled visibly page by
      // page). Each upload targets its own distinct page id, so there's
      // nothing for concurrent requests to race against.
      if (prepared.length > 0) {
        setPdfLoadState({
          loading: true,
          progress: `Uploading ${prepared.length} slide${prepared.length === 1 ? "" : "s"}…`,
          error: null,
        });

        const UPLOAD_CONCURRENCY = 6;
        let firstUploadError: string | null = null;
        for (let start = 0; start < prepared.length; start += UPLOAD_CONCURRENCY) {
          const batch = prepared.slice(start, start + UPLOAD_CONCURRENCY);
          await Promise.all(
            batch.map(async ({ pageId, dataUrl }) => {
              try {
                const background = await uploadPageBackgroundImage(sessionId, pageId, dataUrl);
                setWbSession((prev) =>
                  prev
                    ? { ...prev, pages: prev.pages.map((p) => (p.id === pageId ? { ...p, background } : p)) }
                    : prev
                );
              } catch (err) {
                firstUploadError =
                  firstUploadError ?? (err instanceof Error ? err.message : "Could not upload a rendered slide image.");
              }
            })
          );
        }
        if (firstUploadError) throw new Error(firstUploadError);
      }

      setPdfLoadState({ loading: false, progress: null, error: null });
    } catch (err) {
      if (firstNewPageNumber !== null) switchToPage(firstNewPageNumber).catch(() => undefined);
      setPdfLoadState({
        loading: false,
        progress: null,
        error: err instanceof Error ? err.message : "Could not load the presentation onto the board.",
      });
    } finally {
      pdfConversionInFlightRef.current = false;
    }
  }

  async function setSlideTheme(theme: SlideTheme) {
    if (!wbSession || !currentPage) return;
    // An imported PPT/PDF page is the slide's own picture — a theme would replace it.
    if (
      isBackgroundImageUrl(currentPage.background) &&
      !window.confirm("This slide shows a page of your PPT/PDF. Replace that page with the theme?")
    ) {
      return;
    }
    setOpenPopup(null);

    // 1. INSTANT OPTIMISTIC LOCAL UPDATE (0ms delay)
    setWbSession((prev) =>
      prev
        ? { ...prev, pages: prev.pages.map((p) => (p.id === currentPage.id ? { ...p, background: theme } : p)) }
        : prev
    );

    // 2. ASYNC PERSIST (Non-blocking)
    patchJson(`/api/whiteboard/sessions/${wbSession.id}/pages/${currentPage.id}`, {
      objects: engineRef.current?.getObjects() ?? currentPage.objects,
      background: theme,
    }).catch((err) => {
      console.error("Failed to sync slide theme to backend:", err);
    });
  }

  async function handleInsertSimulationImage(dataUrl: string) {
    if (!wbSession || !currentPage) return;
    setWbSession((prev) =>
      prev
        ? {
            ...prev,
            pages: prev.pages.map((p) => (p.id === currentPage.id ? { ...p, background: dataUrl } : p)),
          }
        : prev
    );
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const file = new File([blob], `simulation_${Date.now()}.png`, { type: "image/png" });
      const formData = new FormData();
      formData.append("file", file);
      const uploadRes = await fetch(
        `/api/whiteboard/sessions/${wbSession.id}/pages/${currentPage.id}/background`,
        { method: "POST", body: formData }
      );
      const json = await uploadRes.json();
      if (uploadRes.ok && json.success) {
        const background: string = json.data.page.background;
        setWbSession((prev) =>
          prev
            ? {
                ...prev,
                pages: prev.pages.map((p) => (p.id === currentPage.id ? { ...p, background } : p)),
              }
            : prev
        );
      }
    } catch (err) {
      console.error("Failed to upload simulation snapshot background:", err);
    }
  }

  // ---- Fullscreen ------------------------------------------------------------
  async function toggleFullscreen() {
    setOpenPopup(null);
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current?.requestFullscreen();
      }
    } catch {
      // Fullscreen API is blocked in some embedded/iframe contexts — fail
      // soft rather than throw, same as VideoStrip's LiveKit connect errors.
    }
  }

  // ---- Chat / Questions toggles (Class Settings → Chat & Poll controls) ----
  async function toggleChatEnabled() {
    if (!wbSession) return;
    setTogglingChat(true);
    try {
      await patchJson(`/api/whiteboard/sessions/${wbSession.id}`, { chatEnabled: !wbSession.chatEnabled });
      setWbSession((prev) => (prev ? { ...prev, chatEnabled: !prev.chatEnabled } : prev));
    } catch {
      // leave state as-is on failure — the switch just won't visibly move
    } finally {
      setTogglingChat(false);
    }
  }

  async function toggleHandRaiseEnabled() {
    if (!wbSession) return;
    setTogglingHandRaise(true);
    try {
      await patchJson(`/api/whiteboard/sessions/${wbSession.id}`, {
        handRaiseEnabled: !wbSession.handRaiseEnabled,
      });
      setWbSession((prev) => (prev ? { ...prev, handRaiseEnabled: !prev.handRaiseEnabled } : prev));
    } catch {
      // leave state as-is on failure
    } finally {
      setTogglingHandRaise(false);
    }
  }

  // ---- Keyboard shortcuts ------------------------------------------------
  // A ref (not a `[]`-dep effect calling these directly) so the handler
  // always sees the latest wbSession/tool state without re-attaching the
  // window listener on every render — same pattern flushAutosaveRef uses
  // above for the canvas engine's onCommit callback.
  const shortcutHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    shortcutHandlerRef.current = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        !!target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (isTyping) return;

      // Undo/redo, Shift+N and Shift+C live in the board shortcut handler
      // above. They used to be handled here as well, so one Ctrl+Z undid two
      // actions and one Shift+N added two slides.
      const key = e.key.toLowerCase();
      if (e.shiftKey && key === "m") {
        e.preventDefault();
        setRightTab("messages");
        setUnreadMessages(0);
      } else if (e.shiftKey && key === "q") {
        e.preventDefault();
        setRightTab("questions");
      }
    };
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcutHandlerRef.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Safety guard against accidental tab closing/navigation during live session
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (wbSession?.livePhase === "LIVE") {
        e.preventDefault();
        e.returnValue = "A live class is currently active. Are you sure you want to exit?";
        return e.returnValue;
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [wbSession?.livePhase]);

  // ---- Start class (authoritative server validation) -------------------
  async function startClass(modeOverride?: "LIVEKIT" | "YOUTUBE" | "BOTH", ytVideoIdOverride?: string | null) {
    if (!wbSession || startingClass) return;
    setStartingClass(true);
    setStartClassError(null);
    setRecordingWarning(null);
    setYoutubeSimulcastWarning(null);
    setYoutubeInputError(null);
    setStreamMicMuted(false);

    // Every class is a YouTube class: an App class (no link — its own unlisted
    // stream is created) or a public class (the team's YouTube link + key).
    void modeOverride;
    const mode = "YOUTUBE" as const;
    const typedLink = youtubeInputUrl.trim();
    const ytId =
      ytVideoIdOverride !== undefined
        ? ytVideoIdOverride
        : (typedLink ? extractYouTubeVideoId(typedLink) : null) ||
          (classMode !== "APP_ONLY" && scheduledYoutubeUrl ? extractYouTubeVideoId(scheduledYoutubeUrl) : null) ||
          wbSession?.youtubeVideoId ||
          extractYouTubeVideoId(manualObsYtLink);
    const streamKey = streamKeyInput.trim();
    if (streamKey && !/^[A-Za-z0-9_-]{8,200}$/.test(streamKey)) {
      setYoutubeInputError("That doesn't look like a YouTube stream key. Copy it from YouTube Studio → Go live → Stream key.");
      setStartingClass(false);
      return;
    }
    if (streamKey && !ytId) {
      setYoutubeInputError("Enter the Video ID of the stream this key belongs to.");
      setStartingClass(false);
      return;
    }

    // A manual URL/Video ID is now optional for YOUTUBE mode (same as BOTH)
    // — leaving it blank auto-creates a broadcast server-side and hands back
    // a Server URL/Stream Key to paste into OBS instead. Only block the
    // submit if the teacher actually typed something that isn't a valid
    // YouTube URL/ID (a real mistake worth catching), not just an empty field.
    if (typedLink && !ytId) {
      setYoutubeInputError("Enter a valid 11-character YouTube Video ID (or the stream's link), or leave it empty to use the class's own stream.");
      setStartingClass(false);
      return;
    }


    try {
      const data = await postJson(`/api/team/live-class/${batchScheduleId}/start`, {
        videoTransport: mode,
        youtubeVideoId: ytId || undefined,
        youtubeStreamKey: streamKey || undefined,
      });
      setStreamKeyInput("");
      if (data.whiteboardSession) {
        const resolvedPhase =
          data.whiteboardSession.livePhase ||
          (data.youtubeConnecting ? "WAITING_FOR_STREAM" : "LIVE");
        setWbSession((prev) =>
          prev ? { ...prev, ...data.whiteboardSession, livePhase: resolvedPhase } : data.whiteboardSession
        );
      }
      if (data.recordingWarning) setRecordingWarning(data.recordingWarning);
      if (data.youtubeSimulcastWarning) setYoutubeSimulcastWarning(data.youtubeSimulcastWarning);
      if (data.obsBroadcastUrl) setObsBroadcastUrl(data.obsBroadcastUrl);
      if (data.youtubeConnecting) {
        // The class now holds its own stream slot: show the OBS panel with
        // this class's key and wait for YouTube to receive the stream.
        setYoutubeGate({ state: data.liveState || "YOUTUBE_CONNECTING", streamStatus: null, healthStatus: null });

        if (isNativeApp() || isAndroid()) {
          void startNativeLiveService(data?.whiteboardSession?.title || "Atomic Pathshala Live Class", "Connecting to YouTube Live…");
          if (batchScheduleId) {
            void triggerCloudStageStreaming(batchScheduleId);
          }
        }

        // Desktop app: send the class automatically. Browser (or no
        // encoder): fall back to the OBS panel with this class's key.
        const sending = await startDesktopStreaming();
        if (!sending) {
          setShowObsStreamInfo(true);
          fetchStreamKey();
          if (!getDesktopBridge() && !isNativeApp() && !isAndroid()) {
            setStartClassError(TEACHER_APP_NEEDED);
          }
        }
      } else if (data.hasManualStreamKey) {
        if (isNativeApp() || isAndroid()) {
          void startNativeLiveService(data?.whiteboardSession?.title || "Atomic Pathshala Live Class", "Broadcasting via custom stream key…");
          if (batchScheduleId) {
            void triggerCloudStageStreaming(batchScheduleId);
          }
        }
        // Public class with the team's own stream key: same button, same encoder.
        const sending = await startDesktopStreaming();
        if (!sending) {
          setShowObsStreamInfo(true);
          fetchStreamKey();
          if (!getDesktopBridge() && !isNativeApp() && !isAndroid()) {
            setStartClassError(TEACHER_APP_NEEDED);
          }
        }
      }
    } catch (err) {
      setStartClassError(err instanceof Error ? err.message : "Could not start the class.");
    } finally {
      setStartingClass(false);
    }
  }

  // ---- Authoritative Countdown, Grace Period & Timer State --------------

  // Fetch server time on mount to sync clock skew
  useEffect(() => {
    fetch("/api/time")
      .then((res) => res.json())
      .then((data) => {
        if (data?.serverTimeMs) {
          serverTimeOffsetRef.current = data.serverTimeMs - Date.now();
        }
      })
      .catch(() => {});
  }, []);

  // Periodic heartbeat while class is active
  useEffect(() => {
    if (!wbSession?.id) return;
    const sendHeartbeat = () => {
      fetch(`/api/whiteboard/sessions/${wbSession.id}/heartbeat`, { method: "POST" }).catch(() => {});
    };
    sendHeartbeat();
    const hbInterval = setInterval(sendHeartbeat, 25000);
    return () => clearInterval(hbInterval);
  }, [wbSession?.id]);


  const scheduledStartMs = wbSession?.scheduledStart ? new Date(wbSession.scheduledStart).getTime() : 0;
  const actualStartedAtMs = wbSession?.actualStartedAt
    ? new Date(wbSession.actualStartedAt).getTime()
    : wbSession?.startedAt
    ? new Date(wbSession.startedAt).getTime()
    : null;

  // No start window and no fixed duration: the class starts whenever the
  // teacher presses Start and runs until they press End.
  const typedYoutubeTrimmed = youtubeInputUrl.trim();
  const hasInvalidTypedYoutube = Boolean(typedYoutubeTrimmed && !extractYouTubeVideoId(typedYoutubeTrimmed));
  const resolvedStartYoutubeId =
    (typedYoutubeTrimmed ? extractYouTubeVideoId(typedYoutubeTrimmed) : null) ||
    (classMode !== "APP_ONLY" && scheduledYoutubeUrl ? extractYouTubeVideoId(scheduledYoutubeUrl) : null) ||
    wbSession?.youtubeVideoId ||
    extractYouTubeVideoId(manualObsYtLink);
  const hasRequiredPlaybackUrl =
    classMode === "APP_AND_YOUTUBE" ? Boolean(resolvedStartYoutubeId) : !hasInvalidTypedYoutube;
  const canStartClass = wbSession?.livePhase !== "LIVE" && !hasInvalidTypedYoutube && hasRequiredPlaybackUrl;

  // ---- End class -------------------------------------------------------------
  async function endClass() {
    if (!wbSession) return;
    setEnding(true);
    try {
      // Every stroke saved before the class ends: the class PDF and the
      // students' notes are made from the saved slides, and the last few
      // strokes (still in the save queue) used to be missing from them.
      commitTextEditor();
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      await flushAutosave().catch(() => undefined);
      await postJson(`/api/whiteboard/sessions/${wbSession.id}/end`);
      await stopDesktopStreaming();
      void stopNativeLiveService();
      if (batchScheduleId) void stopCloudStageStreaming(batchScheduleId);
      setWbSession((prev) => (prev ? { ...prev, status: "ENDED", livePhase: "ENDED" } : prev));
      setShowPostClassModal(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not end the class.");
    } finally {
      setEnding(false);
      setConfirmingEnd(false);
    }
  }

  // ---- Hand raise actions: approve, reject, or clear ----------------------
  async function handleHandRaiseAction(id: string, action: "approve" | "reject" | "clear") {
    if (!wbSession) return;
    const before = handRaiseQueue;
    setHandRaiseQueue((prev) =>
      action === "approve" ? prev.map((h) => (h.id === id ? { ...h, status: "APPROVED" } : h)) : prev.filter((h) => h.id !== id)
    );
    try {
      await patchJson(`/api/whiteboard/sessions/${wbSession.id}/hand-raise/${id}`, { action });
    } catch {
      // Not applied on the server: show the queue as it was (the next push / refresh confirms).
      setHandRaiseQueue(before);
    }
  }

  async function resolveHandRaise(id: string) {
    return handleHandRaiseAction(id, "clear");
  }

  /** Teacher-only hard delete of a hand-raise entry (e.g. a photographed
   * doubt that's no longer needed) — distinct from "clear", which keeps it
   * around as RESOLVED history. */
  async function handleDeleteHandRaise(id: string) {
    if (!wbSession) return;
    const before = handRaiseQueue;
    setHandRaiseQueue((prev) => prev.filter((h) => h.id !== id));
    try {
      const res = await fetch(`/api/whiteboard/sessions/${wbSession.id}/hand-raise/${id}`, { method: "DELETE" });
      if (!res.ok) setHandRaiseQueue(before);
    } catch {
      setHandRaiseQueue(before);
    }
  }

  /** Composites a (possibly portrait, possibly cross-origin) doubt photo
   * onto a blank 1920x1080 canvas, fit inside the left ~45% with a visible
   * frame, leaving the right side and margins blank — so the teacher has
   * room to actually write next to it, instead of the photo covering the
   * whole slide. The canvas engine has no "image object" type to place
   * and resize a photo as its own element, so this is done once at pick
   * time via a real HTML canvas, then uploaded through the same
   * background-image endpoint handleInsertSimulationImage already uses
   * (not the doubt's original ephemeral URL directly). Requires the R2
   * bucket's CORS policy to allow this origin for GET (already configured
   * for the production domain, *.vercel.app, and localhost) - otherwise
   * the canvas would be tainted and toBlob() would throw.
   */
  /** Composites a (possibly portrait, possibly cross-origin) doubt photo
   * onto a blank 1920x1080 canvas, fit inside the left ~45% with a clean
   * frame, leaving the right side and margins blank.
   */
  async function compositeDoubtImage(imageUrl: string, topOffset = 80): Promise<Blob> {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Could not load the doubt photo."));
      img.src = imageUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = VIRTUAL_WIDTH;
    canvas.height = VIRTUAL_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not supported.");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, VIRTUAL_WIDTH, VIRTUAL_HEIGHT);

    // Boxed region on the left, top-aligned without unnecessary vertical gaps
    const areaX = 60;
    const areaY = topOffset;
    const areaW = 860;
    const areaH = Math.max(300, VIRTUAL_HEIGHT - areaY - 40);
    const scale = Math.min(areaW / img.naturalWidth, areaH / img.naturalHeight);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const drawX = areaX;
    const drawY = areaY;

    ctx.drawImage(img, drawX, drawY, drawW, drawH);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 3;
    ctx.strokeRect(drawX - 1, drawY - 1, drawW + 2, drawH + 2);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Could not process the doubt photo.");
    return blob;
  }

  /** "Pick" a photographed doubt onto the board: creates a new slide,
   * composites the doubt's photo into a framed region on the left with a
   * clean label and student note, switches to it, then removes the entry
   * from the queue. */
  async function handlePickDoubt(item: HandRaiseQueueItem) {
    if (!wbSession || !item.imageUrl) return;

    let photoUrl = item.imageUrl;
    let studentNote = "";
    try {
      if (item.imageUrl.startsWith("{")) {
        const parsed = JSON.parse(item.imageUrl);
        photoUrl = parsed.url || item.imageUrl;
        studentNote = (parsed.note || "").trim();
      }
    } catch {
      // plain url string
    }

    try {
      const data = await postJson(`/api/whiteboard/sessions/${wbSession.id}/pages`);
      const newPage = data.page as WhiteboardPage;
      const objects: StrokeObject[] = [];

      // Clean, elegant label
      const nameLabel = {
        id: crypto.randomUUID(),
        type: "text" as const,
        text: `Doubt: ${item.studentName}`,
        color: "#0f172a",
        size: 26,
        position: { x: 60, y: 30 },
        width: Math.max(260, item.studentName.length * 20),
        height: 38,
      };
      objects.push(nameLabel as any);

      if (studentNote) {
        const noteLabel = {
          id: crypto.randomUUID(),
          type: "text" as const,
          text: `Q: ${studentNote}`,
          color: "#334155",
          size: 20,
          position: { x: 60, y: 70 },
          width: 860,
          height: 36,
        };
        objects.push(noteLabel as any);
      }

      const topOffset = studentNote ? 120 : 75;
      const composited = await compositeDoubtImage(photoUrl, topOffset);
      const formData = new FormData();
      formData.append("file", new File([composited], `doubt_${Date.now()}.png`, { type: "image/png" }));
      const uploadRes = await fetch(
        `/api/whiteboard/sessions/${wbSession.id}/pages/${newPage.id}/background`,
        { method: "POST", body: formData }
      );
      const uploadJson = await uploadRes.json();
      if (!uploadRes.ok || !uploadJson.success) {
        throw new Error(uploadJson.error || "Could not upload the composited doubt image.");
      }
      const background: string = uploadJson.data.page.background;

      await patchJson(`/api/whiteboard/sessions/${wbSession.id}/pages/${newPage.id}`, {
        objects,
      });
      const updatedPage = { ...newPage, background, objects };
      setWbSession((prev) =>
        prev
          ? {
              ...prev,
              pages: [...prev.pages.filter((p) => p.id !== newPage.id), updatedPage],
              activePageNumber: updatedPage.pageNumber,
            }
          : prev
      );
      showPageInEngine(newPage, objects);
      await handleDeleteHandRaise(item.id);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not pick that doubt onto the board.");
    }
  }

  async function handleDisconnectStudent(studentId: string) {
    if (!wbSession) return;
    try {
      await postJson(`/api/whiteboard/sessions/${wbSession.id}/teacher-connect/${studentId}/disconnect`);
      setConnectedStudents((prev) => prev.filter((s) => s.studentId !== studentId));
      const approvedRaise = handRaiseQueue.find((h) => h.studentId === studentId && h.status === "APPROVED");
      if (approvedRaise) {
        resolveHandRaise(approvedRaise.id);
      }
    } catch {
      // non-fatal
    }
  }


  // ---- Quiz ------------------------------------------------------------------
  async function launchQuiz() {
    if (!wbSession) return;
    setQuizError(null);
    const filledOptions = quizForm.options
      .map((label, i) => ({ key: String.fromCharCode(65 + i), label: label.trim() }))
      .filter((o) => o.label.length > 0);

    if (filledOptions.length < 2) {
      setQuizError("Add at least two answer options.");
      return;
    }
    if (!quizForm.isQuickQuiz && !quizForm.questionText.trim()) {
      setQuizError("Add a question for a typed quiz (Quick Quiz can be board-driven and skip this).");
      return;
    }

    setLaunchingQuiz(true);
    try {
      const data = await postJson(`/api/whiteboard/sessions/${wbSession.id}/quiz`, {
        questionText: quizForm.questionText.trim() || undefined,
        isQuickQuiz: quizForm.isQuickQuiz,
        options: filledOptions,
        timeLimitSec: quizForm.timeLimitSec,
      });
      setActiveQuiz(data.quiz);
      setQuizMetrics({ counts: {}, totalResponses: 0 });
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : "Could not launch the quiz.");
    } finally {
      setLaunchingQuiz(false);
    }
  }

  async function revealQuiz(overrideCorrectOption?: string) {
    if (!wbSession || !activeQuiz) return;
    try {
      const optionToReveal = overrideCorrectOption || quizForm.correctOption || activeQuiz.correctOption || undefined;
      const data = await postJson(`/api/whiteboard/sessions/${wbSession.id}/quiz/${activeQuiz.id}/reveal`, {
        correctOption: optionToReveal,
      });
      setActiveQuiz(data.quiz);
      setQuizMetrics({ counts: data.counts, totalResponses: data.totalResponses, youtubeResponses: data.youtubeResponses });
      // Previously the reveal-confirmation screen (QuizPanel's
      // activeQuiz.status !== "ACTIVE" branch) stayed up until the teacher
      // manually clicked "Finish & Dismiss" - the poll popup never closed
      // on its own and there was no clearly-labeled way to start the next
      // one. Auto-closing a couple seconds after reveal lets the teacher
      // see the "revealed" confirmation briefly, then the same panel falls
      // through to its create-quiz form - which is the actual "Next Quiz"
      // entry point - without an extra click. Calls the real close
      // endpoint directly (rather than the closeQuiz() function, whose
      // closure would capture this render's now-stale activeQuiz) so the
      // quiz is properly marked CLOSED server-side, not just forgotten
      // client-side; the functional setState form guards against a
      // manual close/new-launch already having moved past this quiz by
      // the time the timer fires.
      // Results remain visible until teacher clicks Dismiss Poll
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : "Could not reveal the answer.");
    }
  }

  // YouTube viewers answer by typing in the live chat: while a poll is open
  // (and a few seconds after, for chat delay) the server reads the chat and
  // the tally here includes those answers.
  const pollIsOnYouTube = wbSession?.videoTransport === "YOUTUBE" && Boolean(wbSession?.youtubeVideoId);
  const chatPollId = activeQuiz?.status === "ACTIVE" && pollIsOnYouTube ? activeQuiz.id : null;
  const chatPollDeadline = activeQuiz?.startedAt ? Date.parse(activeQuiz.startedAt) + activeQuiz.timeLimitSec * 1000 : null;
  useEffect(() => {
    if (!chatPollId || !wbSession?.id) return;
    const sessionId = wbSession.id;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      if (chatPollDeadline && Date.now() > chatPollDeadline + 8000) return;
      try {
        const data = await postJson(`/api/whiteboard/sessions/${sessionId}/quiz/${chatPollId}/youtube-votes`, {});
        if (!stopped && data?.metrics && activeQuizIdRef.current === chatPollId) {
          setQuizMetrics({ counts: data.metrics.counts, totalResponses: data.metrics.totalResponses, youtubeResponses: data.metrics.youtubeResponses });
        }
      } catch {
        // the in-app tally keeps working; next tick retries
      }
    };
    void tick();
    const timer = window.setInterval(tick, 4000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [chatPollId, chatPollDeadline, wbSession?.id]);

  async function closeQuiz() {
    if (!wbSession || !activeQuiz) return;
    try {
      await postJson(`/api/whiteboard/sessions/${wbSession.id}/quiz/${activeQuiz.id}/close`);
      setActiveQuiz(null);
      setQuizMetrics(null);
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : "Could not close the quiz.");
    }
  }

  // ------------------------------------------------------------------------

  if (starting) {
    return (
      <div className="flex h-[70vh] items-center justify-center bg-[#10131b] -m-6 text-white">
        <p className="text-sm text-gray-400">Starting the live board…</p>
      </div>
    );
  }

  if (loadError && !wbSession) {
    return (
      <div className="max-w-lg mx-auto mt-16 bg-[#1a1b23] border border-[#2d2e3b] rounded-2xl p-6 text-center space-y-2 text-white">
        <p className="text-lg font-semibold text-red-400">Could not start the live class</p>
        <p className="text-sm text-gray-400">{loadError}</p>
      </div>
    );
  }

  if (!wbSession) return null;

  const canGoPrev = wbSession.activePageNumber > 1;
  const canGoNext = wbSession.activePageNumber < wbSession.pages.length;
  const pollActive = !!activeQuiz && activeQuiz.status !== "CLOSED";
  const isClassLive = wbSession.livePhase === "LIVE";

  return (
    <div
      ref={containerRef}
      data-open={panelOpen ? "true" : "false"}
      data-panel-collapsed={desktopPanelCollapsed ? "true" : "false"}
      className="live-shell fixed inset-0 bg-[#10131b] text-white overflow-hidden select-none z-modal"
    >
      <input
        ref={backgroundFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf,.pdf,.ppt,.pptx"
        onChange={handleBackgroundFileChange}
        className="hidden"
      />

      {/* Left rail */}
      <aside className="live-rail border-r border-[#2d2e3b] bg-[#1a1b23] flex-col items-center py-4">
        <button
          type="button"
          onClick={onBackClick}
          className="w-10 h-10 rounded-xl overflow-hidden p-1 hover:opacity-85 transition-opacity cursor-pointer"
          title="Back / Leave Live Class"
        >
          <img
            src="/brand/logo.png"
            alt="Atomic Pathshala Logo"
            className="w-full h-full object-contain"
          />
        </button>
      </aside>

      {/* Header — compact, zero-overflow responsive toolbar */}
      <header className="live-header teacher-compact-header relative flex flex-nowrap items-center justify-between gap-x-2 px-2.5 sm:px-4 py-1.5 border-b border-[#2d2e3b] bg-[#1a1b23] min-w-0">
        {/* Left: Back + Title + optional PDF reload */}
        <div className="min-w-0 shrink flex flex-nowrap items-center gap-x-2">
          <button
            type="button"
            onClick={onBackClick}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition shrink-0 cursor-pointer"
            title="Leave this screen without ending class for students"
            aria-label="Back / Leave"
          >
            <span className="material-symbols-outlined text-sm">arrow_back</span>
            <span className="hidden md:inline">Back</span>
          </button>
          <div className="min-w-0 max-w-[140px] sm:max-w-[200px] lg:max-w-[240px]">
            <p className="text-[10px] text-gray-400 truncate leading-tight">{batchName}</p>
            <h1 className="text-xs sm:text-sm font-medium text-gray-100 truncate leading-tight">{scheduleTitle}</h1>
          </div>
          {wbSession.presentationUrl ? (
            <button
              type="button"
              disabled={pdfLoadState.loading}
              onClick={() => handleLoadPresentationPdf()}
              className="hidden sm:inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/40 transition shrink-0 cursor-pointer"
              title={`Reload presentation: ${wbSession.presentationName || "PDF"}`}
            >
              <span className="material-symbols-outlined text-xs">picture_as_pdf</span>
              <span className="hidden xl:inline truncate max-w-[110px]">{wbSession.presentationName || "Slides"}</span>
              <span className={`material-symbols-outlined text-xs text-blue-400 ${pdfLoadState.loading ? "animate-spin" : ""}`}>
                {pdfLoadState.loading ? "progress_activity" : "sync"}
              </span>
            </button>
          ) : null}
        </div>

        {/* Center: Essential live controls (no horizontal scroll) */}
        <div className="flex flex-nowrap items-center gap-1.5 shrink-0">
          <SaveIndicator state={saveState} />

          {/* Stream mic mute */}
          <button
            type="button"
            onClick={() => setStreamMicMuted((m) => !m)}
            className={`flex items-center justify-center w-8 h-8 rounded-lg border transition cursor-pointer ${
              streamMicMuted
                ? "bg-rose-500/20 text-rose-300 border-rose-500/40 hover:bg-rose-500/30"
                : "bg-slate-800/80 text-slate-300 border-slate-700/80 hover:bg-slate-700 hover:text-white"
            }`}
            title={streamMicMuted ? "Unmute microphone for students" : "Mute microphone for students"}
            aria-label={streamMicMuted ? "Unmute microphone" : "Mute microphone"}
          >
            <span className="material-symbols-outlined text-sm">{streamMicMuted ? "mic_off" : "mic"}</span>
          </button>

          {/* Quick Camera Toggle (Ctrl+X) */}
          <button
            type="button"
            onClick={() => setCameraHidden((prev) => !prev)}
            className={`flex items-center justify-center w-8 h-8 rounded-lg border transition cursor-pointer ${
              cameraHidden
                ? "bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30"
                : "bg-slate-800/80 text-slate-300 border-slate-700/80 hover:bg-slate-700 hover:text-white"
            }`}
            title="Toggle Teacher Camera overlay (Shortcut: Ctrl + X)"
            aria-label={cameraHidden ? "Show camera" : "Hide camera"}
          >
            <span className="material-symbols-outlined text-sm">{cameraHidden ? "videocam_off" : "videocam"}</span>
          </button>

          {/* Compact Student Count */}
          <span
            className="hidden sm:inline-flex items-center gap-1 text-xs text-gray-300 px-2 py-1 rounded-md bg-slate-800/60 border border-slate-700/60"
            title={`${studentCount} ${isClassLive ? "watching" : "waiting"}`}
          >
            <span className="material-symbols-outlined text-sm text-gray-400">groups</span>
            <span className="tabular-nums font-medium">{studentCount}</span>
          </span>

          {/* Live / Pre-Class Status + Timer Pill (opens Status Popover) */}
          {(() => {
            const yt = wbSession.videoTransport === "YOUTUBE" || wbSession.videoTransport === "BOTH";
            const streaming = desktopStream?.state === "streaming";
            const fps = desktopStream?.fps ?? null;
            const low = desktopStream?.quality === "480p" || desktopStream?.quality === "360p";
            const health: "Excellent" | "Good" | "Poor" | "Disconnected" | null = !yt
              ? null
              : !desktopStream
              ? youtubeGate?.streamStatus === "active"
                ? youtubeGate.healthStatus === "bad" || youtubeGate.healthStatus === "noData"
                  ? "Poor"
                  : "Good"
                : isClassLive && wbSession.youtubeVideoId && !youtubeGateActive
                ? "Good"
                : "Disconnected"
              : !streaming
              ? "Disconnected"
              : low || (fps !== null && fps < 15) || youtubeGate?.healthStatus === "bad"
              ? "Poor"
              : desktopStream.networkLimited || (fps !== null && fps < 24)
              ? "Good"
              : "Excellent";
            const healthTone = health === "Excellent" || health === "Good" ? "text-emerald-400" : health === "Poor" ? "text-amber-400" : "text-rose-400";
            const problem = saveState === "offline" || (yt && isClassLive && health === "Disconnected") || health === "Poor";
            const rows: { icon: string; label: string; value: string; ok: boolean }[] = [
              { icon: "videocam", label: "Camera", value: cameraHidden ? "OFF" : "ON", ok: !cameraHidden },
              { icon: "mic", label: "Microphone", value: streamMicMuted ? "MUTED" : "ON", ok: !streamMicMuted },
              {
                icon: "draw",
                label: "Whiteboard",
                value: saveState === "offline" ? "NOT SAVING" : saveState === "saving" ? "SAVING…" : `READY · ${wbSession.pages.length} slides`,
                ok: saveState !== "offline",
              },
              { icon: "chat", label: "Chat", value: wbSession.chatEnabled ? "LIVE" : "OFF", ok: wbSession.chatEnabled },
              { icon: "equalizer", label: "Poll", value: activeQuiz && activeQuiz.status !== "CLOSED" ? "LIVE" : "READY", ok: true },
            ];
            return (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setStatusOpen((o) => !o);
                    setGoLiveOpen(false);
                    setHeaderMoreOpen(false);
                  }}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                    problem
                      ? "bg-amber-500/15 border-amber-500/50 text-amber-200"
                      : isClassLive
                      ? desktopStream?.state === "failed"
                        ? "bg-rose-500/15 border-rose-500/40 text-rose-200"
                        : youtubeGateActive
                        ? "bg-sky-500/15 border-sky-500/40 text-sky-200"
                        : "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                      : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-700"
                  }`}
                  title="Class status & stream health"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      problem
                        ? "bg-amber-400"
                        : isClassLive
                        ? youtubeGateActive
                          ? "bg-sky-400 animate-pulse"
                          : "bg-emerald-400 animate-pulse"
                        : "bg-amber-400"
                    }`}
                  />
                  <ClassHeaderClock
                    isClassLive={isClassLive}
                    youtubeGateActive={youtubeGateActive}
                    actualStartedAtMs={actualStartedAtMs}
                    scheduledStartMs={scheduledStartMs}
                    serverTimeOffsetRef={serverTimeOffsetRef}
                  />
                  <span className="material-symbols-outlined text-sm">expand_more</span>
                </button>
                {statusOpen && (
                  <div className="absolute right-0 top-full mt-2 z-[60] w-72 rounded-2xl border border-[#2d2e3b] bg-[#12131c] p-3 shadow-2xl text-white">
                    <div className="flex items-center justify-between pb-2 border-b border-[#252836]">
                      <span className="text-xs font-black">
                        CLASS: {isClassLive ? "LIVE" : youtubeGateActive ? "CONNECTING" : wbSession.status === "ENDED" ? "ENDED" : "NOT STARTED"}
                      </span>
                      <button type="button" onClick={() => setStatusOpen(false)} className="text-gray-400 hover:text-white">
                        <span className="material-symbols-outlined text-base">close</span>
                      </button>
                    </div>
                    <ul className="py-2 space-y-1.5">
                      {rows.map((r) => (
                        <li key={r.label} className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-2 text-gray-300">
                            <span className="material-symbols-outlined text-sm">{r.icon}</span>
                            {r.label}
                          </span>
                          <span className={`font-bold ${r.ok ? "text-emerald-400" : "text-amber-400"}`}>{r.value}</span>
                        </li>
                      ))}
                      {yt && (
                        <li className="pt-1.5 mt-1.5 border-t border-[#252836] space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-2 text-gray-300">
                              <span className="material-symbols-outlined text-sm">smart_display</span>
                              YouTube
                            </span>
                            <span className={`font-bold ${healthTone}`}>
                              {health === "Disconnected" ? (youtubeGateActive ? "CONNECTING…" : "NOT CONNECTED") : isClassLive ? "LIVE ✓" : "CONNECTED ✓"}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-gray-400 pl-6">Stream health</span>
                            <span className={`font-bold ${healthTone}`}>{health}</span>
                          </div>
                          {wbSession?.youtubeVideoId && (
                            <div className="pl-6 pt-1">
                              <a
                                href={`https://www.youtube.com/watch?v=${wbSession.youtubeVideoId}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-red-400 hover:underline font-semibold"
                              >
                                Open on YouTube
                                <span className="material-symbols-outlined text-xs">open_in_new</span>
                              </a>
                            </div>
                          )}
                          {desktopStream && (
                            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 pl-6 text-[11px] text-gray-400">
                              <span>Bitrate</span>
                              <span className="text-right text-gray-200 tabular-nums">{Math.round(desktopStream.bitrateKbps ?? 0)} kbps</span>
                              <span>FPS</span>
                              <span className="text-right text-gray-200 tabular-nums">{fps !== null ? Math.round(fps) : "—"}</span>
                              <span>Resolution</span>
                              <span className="text-right text-gray-200">{(desktopStream.quality ?? "—").replace("-low", "")}</span>
                              <span>Dropped frames</span>
                              <span className="text-right text-gray-200 tabular-nums">{desktopStream.droppedFrames ?? 0}</span>
                            </div>
                          )}
                          {desktopStream?.networkLimited && <p className="pl-6 text-[11px] text-amber-300">Slow internet — quality lowered so the class keeps playing.</p>}
                        </li>
                      )}
                    </ul>
                    {isClassLive && (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusOpen(false);
                          endClass();
                        }}
                        className="w-full h-9 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black"
                      >
                        END CLASS
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Pre-class: Compact YouTube Stream Setup Popover + Start Class */}
          {!isClassLive && (
            <div className="relative flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setGoLiveOpen((o) => !o);
                  setStatusOpen(false);
                  setHeaderMoreOpen(false);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                  youtubeInputUrl.trim() || wbSession?.youtubeVideoId || (classMode !== "APP_ONLY" && scheduledYoutubeUrl)
                    ? "bg-red-500/15 border-red-500/40 text-red-300 hover:bg-red-500/25"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-700"
                }`}
                title="Configure YouTube link, channel, and stream key"
              >
                <span className="material-symbols-outlined text-sm text-red-400">smart_display</span>
                <span className="hidden md:inline">
                  {youtubeInputUrl.trim()
                    ? "Link Set"
                    : wbSession?.youtubeVideoId
                    ? wbSession.youtubeVideoId
                    : "YouTube"}
                </span>
                <span className="material-symbols-outlined text-sm">expand_more</span>
              </button>

              <button
                type="button"
                disabled={startingClass || !canStartClass}
                onClick={() => startClass()}
                className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg shadow-sm transition active:scale-95 ${
                  canStartClass
                    ? "text-white bg-red-600 hover:bg-red-500 ring-1 ring-red-400/50 cursor-pointer"
                    : "text-gray-400 bg-gray-800 border border-gray-700 cursor-not-allowed opacity-60"
                }`}
                title="Start the class for all students"
              >
                <span className="material-symbols-outlined text-sm">sensors</span>
                <span>{startingClass ? "Starting…" : "Start Class"}</span>
              </button>

              {goLiveOpen && (
                <div className="absolute right-0 top-full mt-2 z-[70] w-80 sm:w-96 rounded-2xl border border-[#2d2e3b] bg-[#12131c] p-4 shadow-2xl text-white space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-[#252836]">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-base text-red-400">smart_display</span>
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-200">YouTube Live Setup</span>
                    </div>
                    <button type="button" onClick={() => setGoLiveOpen(false)} className="text-gray-400 hover:text-white">
                      <span className="material-symbols-outlined text-base">close</span>
                    </button>
                  </div>

                  {/* Verified Channel Identity */}
                  <div className="rounded-xl bg-[#1a1c27] border border-[#2d2e3b] p-2.5 text-xs">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1">Authorized App Channel</div>
                    {appChannelInfo ? (
                      appChannelInfo.verified ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-emerald-300 truncate">{appChannelInfo.channelTitle || "Verified Channel"}</span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">{appChannelInfo.channelId}</span>
                        </div>
                      ) : (
                        <p className="text-amber-300 text-[11px]">{appChannelInfo.error || "Channel not verified. Paste a YouTube link below or contact admin."}</p>
                      )
                    ) : (
                      <span className="text-slate-400 text-[11px]">Checking channel authorization…</span>
                    )}
                  </div>

                  {/* YouTube Link / Video ID */}
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      YouTube Live Link or Video ID <span className="text-slate-400 font-normal">(optional for App Unlisted)</span>
                    </label>
                    <input
                      type="text"
                      data-dark-input="true"
                      value={youtubeInputUrl}
                      onChange={(e) => {
                        setYoutubeInputUrl(e.target.value);
                        setYoutubeInputError(null);
                      }}
                      aria-label="YouTube Video ID"
                      placeholder={
                        wbSession?.youtubeVideoId
                          ? `Current: ${wbSession.youtubeVideoId}`
                          : classMode !== "APP_ONLY" && scheduledYoutubeUrl && extractYouTubeVideoId(scheduledYoutubeUrl)
                          ? `Scheduled: ${extractYouTubeVideoId(scheduledYoutubeUrl)}`
                          : "https://youtube.com/live/... or 11-char ID"
                      }
                      className="w-full h-9 rounded-lg bg-[#1a1c27] border border-[#2d2e3b] px-3 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-red-500 font-mono"
                    />
                  </div>

                  {/* Optional Stream Key */}
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Stream Key <span className="text-slate-400 font-normal">(only if using own YouTube Studio stream)</span>
                    </label>
                    <div className="flex">
                      <input
                        type={streamKeyInputVisible ? "text" : "password"}
                        data-dark-input="true"
                        value={streamKeyInput}
                        onChange={(e) => {
                          setStreamKeyInput(e.target.value);
                          setYoutubeInputError(null);
                        }}
                        aria-label="YouTube Stream Key"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={wbSession?.youtubeStreamKey ? "Stream key saved ✓" : "Paste stream key"}
                        className="flex-1 h-9 rounded-l-lg bg-[#1a1c27] border border-[#2d2e3b] px-3 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-red-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setStreamKeyInputVisible((v) => !v)}
                        className="h-9 w-9 shrink-0 rounded-r-lg border border-l-0 border-[#2d2e3b] bg-[#1a1c27] text-gray-300 hover:text-white flex items-center justify-center"
                        title={streamKeyInputVisible ? "Hide key" : "Show key"}
                      >
                        <span className="material-symbols-outlined text-sm">{streamKeyInputVisible ? "visibility_off" : "visibility"}</span>
                      </button>
                    </div>
                  </div>

                  {(youtubeInputError || startClassError) && (
                    <div className="rounded-lg bg-rose-950/70 border border-rose-500/40 p-2.5 text-[11px] text-rose-200">
                      {youtubeInputError || startClassError}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={startingClass || !canStartClass}
                    onClick={() => {
                      setGoLiveOpen(false);
                      startClass();
                    }}
                    className="w-full h-9 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-sm">sensors</span>
                    <span>{startingClass ? "Starting…" : "Save & Start Class"}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {youtubeGateActive && !desktopStream && (
            <button
              type="button"
              onClick={() => setShowObsStreamInfo(true)}
              className="hidden lg:flex items-center gap-1.5 rounded-lg bg-sky-500/15 border border-sky-500/40 px-2.5 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 transition"
              title="Open OBS setup"
            >
              <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>
              <span>{youtubeGate?.streamStatus === "active" ? "Stream active…" : "Waiting for stream…"}</span>
            </button>
          )}
        </div>

        {/* Right: Secondary Tools Menu + End Class */}
        <div className="shrink-0 z-20 flex items-center gap-1.5 pl-2 border-l border-[#2d2e3b]">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setHeaderMoreOpen((o) => !o);
                setStatusOpen(false);
                setGoLiveOpen(false);
              }}
              className="flex items-center gap-1 text-xs font-semibold text-gray-300 bg-slate-800/80 border border-slate-700 px-2.5 py-1.5 rounded-lg hover:bg-slate-700 hover:text-white transition cursor-pointer"
              title="More classroom tools & settings"
              aria-label="More tools"
            >
              <span className="material-symbols-outlined text-sm">tune</span>
              <span className="hidden lg:inline">Tools</span>
            </button>

            {headerMoreOpen && (
              <div className="absolute right-0 top-full mt-2 z-[70] w-56 rounded-2xl border border-[#2d2e3b] bg-[#12131c] p-1.5 shadow-2xl text-white space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    toggleChromaKey();
                    setHeaderMoreOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs hover:bg-slate-800/80 transition text-left"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-sm text-emerald-400">filter_vintage</span>
                    Chroma Key
                  </span>
                  <span className={`text-[10px] font-bold ${chromaKeyEnabled ? "text-emerald-400" : "text-slate-500"}`}>
                    {chromaKeyEnabled ? "ON" : "OFF"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPreFlightWizard(true);
                    setHeaderMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs hover:bg-slate-800/80 transition text-left"
                >
                  <span className="material-symbols-outlined text-sm text-blue-400">checklist</span>
                  Pre-Flight Setup
                </button>
                {(isClassLive || wbSession?.videoTransport === "YOUTUBE" || wbSession?.videoTransport === "BOTH") && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowObsStreamInfo(true);
                      if (!wbSession?.youtubeStreamKey || !obsBroadcastUrl) fetchStreamKey();
                      setHeaderMoreOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs hover:bg-slate-800/80 transition text-left"
                  >
                    <span className="material-symbols-outlined text-sm text-red-400">key</span>
                    OBS Stream Key & Link
                  </button>
                )}
                {stagePreviewAvailable && (
                  <button
                    type="button"
                    onClick={() => {
                      setStagePreviewOpen((o) => !o);
                      setHeaderMoreOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs hover:bg-slate-800/80 transition text-left"
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-sm text-sky-400">preview</span>
                      Stage Preview
                    </span>
                    <span className={`text-[10px] font-bold ${stagePreviewOpen ? "text-sky-400" : "text-slate-500"}`}>
                      {stagePreviewOpen ? "ON" : "OFF"}
                    </span>
                  </button>
                )}
                {wbSession.presentationUrl && (
                  <button
                    type="button"
                    disabled={pdfLoadState.loading}
                    onClick={() => {
                      handleLoadPresentationPdf();
                      setHeaderMoreOpen(false);
                    }}
                    className="sm:hidden w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs hover:bg-slate-800/80 transition text-left"
                  >
                    <span className="material-symbols-outlined text-sm text-blue-400">picture_as_pdf</span>
                    Reload Presentation
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(true);
                    setHeaderMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs hover:bg-slate-800/80 transition text-left"
                >
                  <span className="material-symbols-outlined text-sm text-slate-300">settings</span>
                  Classroom Settings
                </button>
              </div>
            )}
          </div>

          {isClassLive && (!confirmingEnd ? (
            <button
              type="button"
              onClick={() => setConfirmingEnd(true)}
              className="text-xs font-bold text-white bg-red-600 hover:bg-red-700 border border-red-500 px-3 py-1.5 rounded-lg shadow-sm transition active:scale-95 flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-sm">call_end</span>
              <span>End</span>
            </button>
          ) : (
            <div className="flex items-center gap-1 bg-red-950/90 border border-red-500/60 p-1 rounded-lg">
              <button
                type="button"
                disabled={ending}
                onClick={endClass}
                className="text-xs font-bold text-white bg-red-600 hover:bg-red-500 px-2.5 py-1 rounded-md disabled:opacity-60 transition"
              >
                {ending ? "Ending…" : "Confirm"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingEnd(false)}
                className="text-xs text-gray-300 hover:text-white px-1.5"
              >
                Cancel
              </button>
            </div>
          ))}
        </div>

        {/* Floating Error & Retry Banner (never clipped by header overflow) */}
        {(startClassError || youtubeInputError) && !goLiveOpen && (
          <div
            className="fixed left-1/2 top-16 z-[80] w-[min(92vw,680px)] -translate-x-1/2 flex items-start gap-2.5 rounded-xl bg-rose-950/95 border border-rose-500/60 px-4 py-3 text-xs font-medium text-rose-100 shadow-2xl"
            role="alert"
          >
            <span className="material-symbols-outlined text-base text-rose-300 shrink-0">error</span>
            <span className="flex-1 leading-snug">{youtubeInputError || startClassError}</span>
            <button
              type="button"
              onClick={() => startClass()}
              disabled={startingClass}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold shrink-0 cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => {
                setStartClassError(null);
                setYoutubeInputError(null);
              }}
              className="text-rose-300 hover:text-white shrink-0"
              title="Dismiss"
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        )}

        {recordingWarning && (
          <div className="fixed left-1/2 top-16 z-[79] -translate-x-1/2 flex items-center gap-1.5 rounded-lg bg-amber-950/95 border border-amber-500/50 px-3 py-2 text-xs font-semibold text-amber-200 shadow-xl">
            <span className="material-symbols-outlined text-sm">warning</span>
            {recordingWarning}
          </div>
        )}
        {youtubeSimulcastWarning && (
          <div
            className="fixed left-1/2 top-16 z-[80] w-[min(92vw,720px)] -translate-x-1/2 flex items-start gap-2 rounded-xl bg-amber-950/95 border border-amber-500/60 px-4 py-3 text-xs font-semibold leading-snug text-amber-100 shadow-2xl"
            role="alert"
          >
            <span className="material-symbols-outlined text-base text-amber-300">warning</span>
            <span className="flex-1">{youtubeSimulcastWarning}</span>
            <button type="button" onClick={() => setYoutubeSimulcastWarning(null)} className="text-amber-300 hover:text-white" title="Dismiss">
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        )}
      </header>

      {/* Main canvas area */}
      <main
        ref={setMainCanvasRef}
        className="live-canvas relative overflow-hidden bg-[#10131b] flex items-center justify-center min-w-0 min-h-0"
      >
        {/* Pan-capture overlay — only rendered while Pan mode is on, sits
            above the stage (which has no z-index / auto stacking) but
            below the toolbars (z-30+) so the Pan toggle itself, and every
            other button, stays clickable while panning is active. Reads
            plain screen-space movementX/Y so a drag always feels 1:1 on
            screen regardless of zoom - panBy() converts that into the
            stage's own pre-scale units. */}
        {panModeActive && zoom > 1 && (
          <div
            className="absolute inset-0 z-20 cursor-grab active:cursor-grabbing"
            onPointerDown={(e) => {
              (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
              panDragRef.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={(e) => {
              if (!panDragRef.current) return;
              panBy(e.movementX, e.movementY);
            }}
            onPointerUp={(e) => {
              panDragRef.current = null;
              try {
                (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
              } catch {
                // already released — safe to ignore
              }
            }}
          />
        )}

        {(pdfLoadState.loading || pdfLoadState.error) && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92%] animate-in fade-in slide-in-from-top duration-200">
            {pdfLoadState.loading ? (
              <div className="bg-[#141624]/95 backdrop-blur-md border border-blue-500/50 text-white text-xs p-4 rounded-2xl shadow-2xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-base text-blue-400 animate-spin">
                      progress_activity
                    </span>
                    <span className="font-bold text-sm text-white">Importing Presentation Slides</span>
                  </div>
                </div>
                <p className="text-xs text-slate-300 truncate font-mono">
                  {pdfLoadState.progress ?? "Pre-processing slides…"}
                </p>
                <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden border border-slate-700">
                  <div className="bg-gradient-to-r from-blue-500 to-indigo-500 h-full rounded-full transition-all duration-300 animate-pulse w-full" />
                </div>
                <p className="text-[10px] text-slate-400">
                  All pages are rendered and uploaded in the background. Canvas will open with ready presentation.
                </p>
              </div>
            ) : (
              <div className="flex items-start gap-2 bg-red-950/90 border border-red-500/50 text-red-100 text-xs px-4 py-2.5 rounded-xl shadow-2xl">
                <span className="material-symbols-outlined text-sm shrink-0">error</span>
                <span className="flex-1">{pdfLoadState.error}</span>
                <button
                  type="button"
                  onClick={() => handleLoadPresentationPdf()}
                  className="px-2 py-0.5 rounded bg-red-800 hover:bg-red-700 text-white font-bold text-[11px] shrink-0 transition cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setPdfLoadState({ loading: false, progress: null, error: null })}
                  className="text-red-300 hover:text-white shrink-0 ml-1"
                  title="Dismiss"
                >
                  <span className="material-symbols-outlined text-sm">close</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Left Floating Quick Tool Palette Capsule (Screenshot 1) */}
        <aside className="absolute left-2 sm:left-3.5 top-1/2 -translate-y-1/2 z-30 select-none pointer-events-auto">
          <div className="flex flex-col items-center py-2 px-1.5 bg-[#141624]/95 backdrop-blur-md rounded-full border border-[#292d42] shadow-2xl gap-2">
            {/* Pen — always here, always the pen as it was last set (colour,
                thickness, style). Other tools never change it. */}
            <button
              type="button"
              onClick={() => {
                setTool("pen");
                setOpenPopup((cur) => (cur === "pages" ? cur : null));
              }}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition shadow ${
                tool === "pen" ? "bg-blue-600 text-white ring-2 ring-blue-400" : "bg-white/10 text-gray-300 hover:text-white"
              }`}
              title="Pen (your last pen)"
            >
              <span className="material-symbols-outlined text-sm">{PEN_STYLES.find((ps) => ps.id === penStyle)?.icon || "edit"}</span>
            </button>
            <span
              className="w-3 h-3 rounded-full border border-white/40"
              style={{ backgroundColor: tool === "pen" ? color : inkMemoryRef.current.pen.color }}
              title="Pen colour"
            />

            <div className="w-4 h-[1px] bg-gray-700/60" />

            {/* Color Swatches (Screenshot 1 & 4) */}
            <div className="flex flex-col gap-1.5">
              {LEFT_BAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-4 h-4 rounded-full transition transform hover:scale-125 ${
                    color.toLowerCase() === c.toLowerCase()
                      ? "ring-2 ring-white ring-offset-1 ring-offset-[#141624]"
                      : "opacity-85 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: c }}
                  title={c}
                />
              ))}
            </div>

            <div className="w-4 h-[1px] bg-gray-700/60" />

            {/* 3 Size Dots (Screenshot 1 & 4) */}
            <div className="flex flex-col gap-2 items-center py-1">
              {[2, 3, 5].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setSize(sz)}
                  className={`rounded-full transition flex items-center justify-center ${
                    size === sz ? "ring-2 ring-blue-400 ring-offset-1 ring-offset-[#141624]" : ""
                  }`}
                  style={{
                    width: `${Math.max(6, sz * 2.2)}px`,
                    height: `${Math.max(6, sz * 2.2)}px`,
                    backgroundColor: color,
                  }}
                  title={`${sz}px stroke size`}
                />
              ))}
            </div>

            <div className="w-4 h-[1px] bg-gray-700/60" />

            {/* Paint Bucket (Color Fill) Tool Button */}
            <button
              type="button"
              onClick={() => setTool("fill")}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition shadow ${
                tool === "fill"
                  ? "bg-amber-500 text-white ring-2 ring-amber-300"
                  : "bg-white/10 text-gray-300 hover:text-white"
              }`}
              title="Paint Bucket (Color Fill Tool)"
            >
              <span className="material-symbols-outlined text-sm">format_color_fill</span>
            </button>

            {/* Freehand Lasso Selection Tool Button */}
            <button
              type="button"
              onClick={() => setTool("select")}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition shadow ${
                tool === "select"
                  ? "bg-blue-600 text-white ring-2 ring-blue-400"
                  : "bg-white/10 text-gray-300 hover:text-white"
              }`}
              title="Selection / Lasso Tool"
            >
              <span className="material-symbols-outlined text-sm">gesture</span>
            </button>

            {/* Object Eraser Tool Button */}
            <button
              type="button"
              onClick={() => {
                setTool("object-eraser");
                setOpenPopup(null);
              }}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition shadow ${
                tool === "object-eraser"
                  ? "bg-blue-600 text-white ring-2 ring-blue-400"
                  : "bg-white/10 text-gray-300 hover:text-white"
              }`}
              title="Object Eraser"
              aria-label="Object Eraser"
            >
              <span className="material-symbols-outlined text-sm">delete_sweep</span>
            </button>

            {/* Selection & clipboard actions */}
            {(selectionCount > 0 || clipboardCount > 0) && (
              <>
                <div className="w-4 h-[1px] bg-gray-700/60" />
                {clipboardCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      engineRef.current?.pasteClipboard();
                      setUndoRedoTick();
                    }}
                    className="w-7 h-7 rounded-full flex items-center justify-center bg-indigo-500/25 text-indigo-200 hover:bg-indigo-500/40 hover:text-white transition shadow"
                    title={`Paste ${clipboardCount} copied`}
                  >
                    <span className="material-symbols-outlined text-sm">content_paste</span>
                  </button>
                )}
                {selectionCount > 0 && (
                  <>
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.scaleSelected(0.85);
                    setUndoRedoTick();
                  }}
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-white/10 text-gray-300 hover:text-white transition shadow"
                  title={`Make ${selectionCount} selected smaller`}
                >
                  <span className="material-symbols-outlined text-sm">zoom_out</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.scaleSelected(1.18);
                    setUndoRedoTick();
                  }}
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-white/10 text-gray-300 hover:text-white transition shadow"
                  title={`Make ${selectionCount} selected larger`}
                >
                  <span className="material-symbols-outlined text-sm">zoom_in</span>
                </button>
                <button
                  type="button"
                  onClick={() => engineRef.current?.copySelected()}
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-white/10 text-gray-300 hover:text-white transition shadow"
                  title={`Copy ${selectionCount} selected`}
                >
                  <span className="material-symbols-outlined text-sm">content_copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.duplicateSelected();
                    setUndoRedoTick();
                  }}
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-white/10 text-gray-300 hover:text-white transition shadow"
                  title={`Duplicate ${selectionCount} selected`}
                >
                  <span className="material-symbols-outlined text-sm">library_add</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.deleteSelected();
                    setUndoRedoTick();
                  }}
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-red-500/20 text-red-300 hover:bg-red-500/30 hover:text-white transition shadow"
                  title={`Delete ${selectionCount} selected`}
                >
                  <span className="material-symbols-outlined text-sm">delete</span>
                </button>
                  </>
                )}
              </>
            )}
          </div>
        </aside>

        <div
          ref={stageContainerRef}
          className="relative rounded-xl shadow-2xl overflow-hidden border border-slate-700/60 shrink-0 select-none"
          style={{
            width: `${stageDimensions.width}px`,
            height: `${stageDimensions.height}px`,
          }}
        >
          {/* The slide itself (theme / image / axes) — the only part that zooms, with the ink. */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              transform: zoom === 1 ? undefined : `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom})`,
              transformOrigin: "center center",
              ...(isBackgroundImageUrl(currentPage?.background) ? undefined : slideBackgroundStyle(currentPage?.background)),
            }}
          >
            {isBackgroundImageUrl(currentPage?.background) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentPage!.background} alt="" className="absolute inset-0 w-full h-full object-contain" />
            )}
            {currentPage?.background === "coordinate" && (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-full h-[2px] bg-blue-500/70" />
                <div className="absolute h-full w-[2px] bg-blue-500/70" />
              </div>
            )}
          </div>
          {/* Atomic Pathshala brand band — only on the Atomic slides; plain
              templates (blank, white, black, lines, grid, dots) stay clean. */}
          {!isBackgroundImageUrl(currentPage?.background) && isBrandedTemplate(currentPage?.background) && (
            <div className="absolute top-1.5 left-3 right-3 z-10 flex items-center justify-between pointer-events-none select-none opacity-90">
              {/* Atomic Logo Icon */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo.png" alt="Atomic Pathshala" className="h-6 w-auto object-contain" />

              {/* Horizontal Accent Line */}
              <div className="flex-1 mx-3 h-[2px] bg-gradient-to-r from-orange-500 via-slate-800 to-transparent rounded-full opacity-60" />

              {/* Atomic Pathshala Brand Text */}
              <div className="flex items-center gap-1.5 pr-0.5">
                <span className="text-[10px] font-black tracking-widest text-slate-800 leading-none">
                  ATOMIC
                </span>
                <span className="text-[8px] font-bold tracking-wider text-orange-600 leading-tight">
                  PATHSHALA
                </span>
              </div>
            </div>
          )}

          {/* Continuous Full-Size Canvas — covers 100% of visible card */}
          <div className="absolute inset-0 w-full h-full">
            <canvas ref={baseCanvasRef} className="absolute inset-0 w-full h-full select-none pointer-events-none" />
            <canvas
              ref={activeCanvasRef}
              className="absolute inset-0 w-full h-full touch-none select-none"
              style={{
                cursor:
                  tool === "select"
                    ? "default"
                    : tool === "text"
                    ? "text"
                    : tool === "fill"
                    ? "cell"
                    : tool === "laser"
                    ? "crosshair"
                    // pen/highlighter/stroke-eraser/object-eraser already
                    // render their own dot/circle overlay just below - the
                    // native browser cursor must be hidden for those or it
                    // draws a "+" crosshair on top of/alongside the dot.
                    : tool === "pen" || tool === "highlighter" || tool === "highlighter-fade" || tool === "stroke-eraser" || tool === "object-eraser"
                    ? "none"
                    : "crosshair",
              }}
              onDoubleClick={handleCanvasDoubleClick}
              onPointerMove={handleCanvasPointerMove}
              onPointerLeave={handleCanvasPointerLeave}
            />
            {/* Pen dot / eraser circle at the real size of the tool (CanvasCursor). */}
            <CanvasCursor ref={cursorRef} tool={tool} size={size} color={color} eraserRadius={eraserRadius} />
            {textEditor && (
              <div
                className="absolute z-30"
                style={{
                  left: `${(((textEditor.x / VIRTUAL_WIDTH - 0.5) * zoom + 0.5) * 100) + viewPan.x * 100}%`,
                  top: `${(((textEditor.y / VIRTUAL_HEIGHT - 0.5) * zoom + 0.5) * 100) + viewPan.y * 100}%`,
                }}
              >
                <textarea
                  autoFocus
                  value={textEditor.text}
                  onChange={(e) =>
                    setTextEditor((prev) => (prev ? { ...prev, text: e.target.value } : prev))
                  }
                  onBlur={commitTextEditor}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      cancelTextEditor();
                    } else if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      commitTextEditor();
                    }
                  }}
                  placeholder="Type text…"
                  rows={1}
                  className="min-w-[120px] min-h-[1.6em] bg-white/95 border-2 border-blue-500 rounded px-1.5 py-1 outline-none resize shadow-lg"
                  style={{
                    color: textEditor.color,
                    // Approximation only, purely for what the box looks
                    // like while typing — the textarea has no way to know
                    // the canvas's actual rendered pixel width here. The
                    // committed object's on-canvas size is exact regardless
                    // of this, since CanvasEngine.measureText() derives it
                    // straight from fontSizePx in virtual coordinates.
                    fontSize: `${textEditor.fontSizePx * zoom * 0.5}px`,
                    fontFamily: '"Segoe UI", Arial, sans-serif',
                  }}
                />
              </div>
            )}
          </div>

          

          {/* Teacher's Camera Overlay directly on PPT / Whiteboard Slide */}
          {!cameraDocked && !cameraHidden && (
            <div
              onPointerDown={handleFloatCamPointerDown}
              onPointerMove={handleFloatCamPointerMove}
              onPointerUp={handleFloatCamPointerUp}
              onPointerCancel={handleFloatCamPointerUp}
              style={{
                position: "absolute",
                top: `${floatCamPos.y}px`,
                left: `${floatCamPos.x}px`,
                width: `${floatCamSize}px`,
                height: `${floatCamSize}px`,
                touchAction: "none",
                zIndex: 35,
              }}
              // Keyed (green screen) teacher: just the person over the board — no
              // box, shadow or rounded clipping around them.
              className={`overflow-hidden border-0 cursor-grab active:cursor-grabbing select-none group/cam ${
                chromaKeyEnabled ? "bg-transparent" : `bg-black shadow-2xl ${isCameraCircle ? "rounded-full" : "rounded-2xl"}`
              }`}
            >
              <VideoStrip
                whiteboardSessionId={wbSession.id}
                variant="panel"
                settingsPortalRef={settingsPortalRef}
                connectedStudents={connectedStudents}
                onDisconnectStudent={handleDisconnectStudent}
                compact={isCameraCircle}
                cleanOverlay={true}
                chromaKey={chromaKeyEnabled}
                forceLocalOnly={
                  wbSession?.videoTransport === "YOUTUBE" &&
                  Boolean(wbSession?.youtubeVideoId) &&
                  !handRaiseQueue.some((h) => h.status === "APPROVED") &&
                  // A teacher-started call needs LiveKit too, or the
                  // teacher never hears the student.
                  connectedStudents.length === 0
                }
              />

              {/* Clean Camera Preview: S/M/L buttons removed from face */}

              {/* Top Right Controls: Hide Camera (Ctrl+X) and Dock to Sidebar */}
              <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover/cam:opacity-100 transition shadow z-50">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCameraHidden(true);
                  }}
                  className="bg-black/80 hover:bg-amber-600 text-white p-1 rounded-lg text-xs transition cursor-pointer"
                  title="Hide camera (Shortcut: Ctrl + X)"
                >
                  <span className="material-symbols-outlined text-xs">videocam_off</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCameraDocked(true);
                  }}
                  className="bg-black/80 hover:bg-blue-600 text-white p-1 rounded-lg text-xs transition cursor-pointer"
                  title="Dock camera to sidebar"
                >
                  <span className="material-symbols-outlined text-xs">dock_to_right</span>
                </button>
              </div>

              {/* Corner Resize Handle */}
              <div
                data-resize-handle="true"
                onPointerDown={handleFloatCamResizePointerDown}
                onPointerMove={handleFloatCamResizePointerMove}
                onPointerUp={handleFloatCamResizePointerUp}
                onPointerCancel={handleFloatCamResizePointerUp}
                className="absolute bottom-0 right-0 w-6 h-6 flex items-center justify-center cursor-nwse-resize bg-black/70 hover:bg-blue-600 text-white/80 hover:text-white rounded-tl-lg opacity-0 group-hover/cam:opacity-100 transition-opacity z-50 shadow-md"
                title="Drag to resize camera bubble"
              >
                <span className="material-symbols-outlined text-xs">aspect_ratio</span>
              </div>
            </div>
          )}

          {/* Live Poll Creation & Active/Results Overlay inside Presentation Area (Lower Center, Draggable) */}
          {pollOpen && pollModalTab !== "ranks" && (
            <DraggableStagePollBox
              stageWidth={stageDimensions.width}
              stageHeight={stageDimensions.height}
              pos={pollStagePos}
              setPos={setPollStagePos}
            >
              {activeQuiz && activeQuiz.status !== "CLOSED" ? (
                <TeacherPollControlPanel
                  activeQuiz={activeQuiz}
                  quizMetrics={quizMetrics}
                  onReveal={(opt) => revealQuiz(opt)}
                  onDismiss={() => {
                    closeQuiz();
                    setPollOpen(false);
                  }}
                  onNewPoll={() => {
                    closeQuiz();
                  }}
                  onClosePanel={() => setPollOpen(false)}
                />
              ) : (
                <TeacherPollCreationModal
                  embedded
                  isOpen={pollOpen}
                  onClose={() => setPollOpen(false)}
                  launching={launchingQuiz}
                  error={quizError}
                  onPublish={async (pollData) => {
                    if (!wbSession) return;
                    setQuizError(null);
                    setLaunchingQuiz(true);
                    try {
                      const data = await postJson(`/api/whiteboard/sessions/${wbSession.id}/quiz`, {
                        questionText: pollData.questionText || undefined,
                        isQuickQuiz: !pollData.questionText,
                        options: pollData.options,
                        correctOption: pollData.correctOption || undefined,
                        timeLimitSec: pollData.timeLimitSec,
                      });
                      setActiveQuiz(data.quiz);
                      setQuizMetrics({ counts: {}, totalResponses: 0 });
                    } catch (err) {
                      setQuizError(err instanceof Error ? err.message : "Could not publish poll.");
                    } finally {
                      setLaunchingQuiz(false);
                    }
                  }}
                />
              )}
            </DraggableStagePollBox>
          )}
        </div>
      </main>

      {/* Expand button on desktop when panel is collapsed */}
      {desktopPanelCollapsed && (
        <button
          type="button"
          onClick={() => setDesktopPanelCollapsed(false)}
          className="hidden lg:flex fixed right-0 top-1/2 -translate-y-1/2 z-30 w-8 h-16 rounded-l-xl bg-[#1a1b23] border border-r-0 border-[#2d2e3b] text-gray-300 hover:text-white items-center justify-center shadow-2xl transition hover:bg-gray-800 cursor-pointer"
          title="Expand Chat & Questions panel"
        >
          <span className="material-symbols-outlined text-xl">first_page</span>
        </button>
      )}

      {/* Panel toggle + scrim, below lg only. The panel itself is never
          conditionally rendered: VideoStrip holds the room's single LiveKit
          connection, and remounting it opens a second one under the same
          identity, which puts the two into a reconnect loop. */}
      <button
        type="button"
        onClick={() => setPanelOpen((o) => !o)}
        className="lg:hidden fixed right-0 top-1/2 -translate-y-1/2 z-drawer w-9 h-16 rounded-l-xl bg-[#1a1b23] border border-r-0 border-[#2d2e3b] text-gray-300 hover:text-white flex items-center justify-center shadow-lg"
        aria-label={panelOpen ? "Hide video and chat" : "Show video and chat"}
        aria-expanded={panelOpen}
      >
        <span className="material-symbols-outlined text-xl">
          {panelOpen ? "chevron_right" : "chevron_left"}
        </span>
      </button>
      {panelOpen && (
        <div
          className="lg:hidden fixed inset-0 z-sticky bg-black/40"
          onClick={() => setPanelOpen(false)}
        />
      )}

      {/* Right panel: Camera (Docked) + Messages/Questions/Participants */}
      <aside
        data-open={panelOpen ? "true" : "false"}
        className="live-panel bg-[#1a1b23] border-l border-[#2d2e3b] flex flex-col min-h-0"
      >
        {/* Docked Teacher Camera View */}
        {cameraDocked && (
          <div className="w-full shrink-0 border-b border-[#2d2e3b] p-3 bg-[#13151f]">
            <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-slate-700/80 bg-black shadow-lg group/dockedcam">
              <VideoStrip
                whiteboardSessionId={wbSession.id}
                variant="panel"
                settingsPortalRef={settingsPortalRef}
                connectedStudents={connectedStudents}
                onDisconnectStudent={handleDisconnectStudent}
                compact={false}
                forceLocalOnly={
                  wbSession?.videoTransport === "YOUTUBE" &&
                  Boolean(wbSession?.youtubeVideoId) &&
                  !handRaiseQueue.some((h) => h.status === "APPROVED") &&
                  // A teacher-started call needs LiveKit too, or the
                  // teacher never hears the student.
                  connectedStudents.length === 0
                }
              />
              {/* Float on canvas button */}
              <button
                type="button"
                onClick={() => setCameraDocked(false)}
                className="absolute top-2 right-2 bg-black/80 hover:bg-blue-600 text-white px-2 py-1 rounded-lg text-xs opacity-0 group-hover/dockedcam:opacity-100 transition shadow flex items-center gap-1 z-30"
                title="Float camera on canvas"
              >
                <span className="material-symbols-outlined text-xs">open_in_new</span>
                <span className="text-[10px] font-medium">Float</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between border-b border-[#2d2e3b] px-3 pt-2.5 shrink-0 gap-1">
          <div className="flex gap-1 overflow-x-auto min-w-0">
            <button
              type="button"
              onClick={() => {
                setRightTab("messages");
                setUnreadMessages(0);
              }}
              className={`px-2.5 py-2 text-xs font-medium border-b-2 transition-colors relative whitespace-nowrap cursor-pointer ${
                rightTab === "messages" ? "border-white text-white" : "border-transparent text-gray-400 hover:text-white"
              }`}
            >
              Messages
              {unreadMessages > 0 && (
                <span className="ml-1.5 bg-red-600 text-white text-[10px] px-1.5 py-0.5 rounded-full">
                  {unreadMessages}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setRightTab("questions")}
              className={`px-2.5 py-2 text-xs font-medium border-b-2 transition-colors relative whitespace-nowrap cursor-pointer ${
                rightTab === "questions" ? "border-white text-white" : "border-transparent text-gray-400 hover:text-white"
              }`}
            >
              Questions
              {!wbSession.handRaiseEnabled ? (
                <span className="bg-gray-800 text-gray-400 text-[10px] px-1.5 py-0.5 rounded ml-1.5">OFF</span>
              ) : (
                handRaiseQueue.length > 0 && (
                  <span className="ml-1.5 bg-red-600 text-white text-[10px] px-1.5 py-0.5 rounded-full">
                    {handRaiseQueue.length}
                  </span>
                )
              )}
            </button>
            <button
              type="button"
              onClick={() => setRightTab("roster")}
              className={`px-2.5 py-2 text-xs font-medium border-b-2 transition-colors relative whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                rightTab === "roster" ? "border-white text-white" : "border-transparent text-gray-400 hover:text-white"
              }`}
            >
              Students
              <span className="bg-emerald-950/80 text-emerald-400 border border-emerald-800/40 text-[10px] px-1.5 py-0.5 rounded-full font-bold">
                {studentCount}
              </span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setDesktopPanelCollapsed(true)}
            className="hidden lg:flex items-center justify-center text-gray-400 hover:text-white p-1 rounded-lg hover:bg-gray-800 transition cursor-pointer shrink-0"
            title="Collapse chat panel (Maximize whiteboard canvas)"
          >
            <span className="material-symbols-outlined text-base">last_page</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 p-4 flex flex-col">
          {rightTab === "messages" ? (
            <MessagesPanel
              whiteboardSessionId={wbSession.id}
              currentUserId={currentUserId}
              role="TEACHER"
              theme="dark"
              showOwnToggle={false}
            />
          ) : rightTab === "questions" ? (
            <HandRaisePanel
              queue={handRaiseQueue}
              onResolve={resolveHandRaise}
              onAction={handleHandRaiseAction}
              onPick={handlePickDoubt}
              onDelete={handleDeleteHandRaise}
              enabled={wbSession.handRaiseEnabled}
            />
          ) : (
            <ParticipantsPanel
              whiteboardSessionId={wbSession.id}
              theme="dark"
            />
          )}
        </div>
      </aside>

      {/* Bottom toolbar */}
      <footer className="live-toolbar flex items-center justify-between gap-1 px-2 sm:px-4 lg:px-6 border-t border-[#2d2e3b] bg-[#1a1b23] relative min-w-0">
        {/* The slide panel stays open while the teacher writes: no click-away layer for it. */}
        {openPopup && openPopup !== "pages" && <div className="fixed inset-0 z-30" onClick={() => setOpenPopup(null)} />}

        {/* Tools group. relative + z-40: see the backdrop-stacking comment
            above the backdrop div — without this, every button here (and
            in the Navigation/Action groups below) needed two clicks
            whenever a popup was already open. */}
        {/* No `overflow-x-auto` here: it makes `overflow-y` compute to auto
            too, which clipped every tool's `bottom-full` popover (pen /
            highlighter / eraser / shapes / fill). The row is a fixed set of
            small buttons that fits any desktop width. */}
        <div className="relative z-40 flex items-center gap-1 min-w-0 flex-wrap sm:flex-nowrap">
          {/* Pen tool with Screenshot 3 customizer */}
          <div className="relative">
            <ToolbarBtn
              icon={PEN_STYLES.find((s) => s.id === penStyle)?.icon || "edit"}
              label="Pen"
              active={tool === "pen"}
              onClick={() => {
                setTool("pen");
                setOpenPopup((p) => (p === "pen" ? null : "pen"));
              }}
            />
            {openPopup === "pen" && (
              <div className="absolute bottom-full left-0 mb-3 z-50 bg-[#141622] border border-[#2d2e3b] rounded-2xl p-3 shadow-2xl w-60 flex flex-col gap-2.5 text-white">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-[#2d2e3b]/80 pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-blue-400 text-sm">
                      {PEN_STYLES.find((s) => s.id === penStyle)?.icon || "edit"}
                    </span>
                    <h3 className="text-xs font-bold text-gray-100">
                      {PEN_STYLES.find((s) => s.id === penStyle)?.label || "Pen"} Tool
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpenPopup(null)}
                    className="text-gray-400 hover:text-white transition"
                  >
                    <span className="material-symbols-outlined text-sm">close</span>
                  </button>
                </div>

                {/* Thickness Slider with Presets */}
                <div className="bg-[#0e101a] border border-[#242634] rounded-xl p-2 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-gray-400 font-semibold">Width</span>
                    <input
                      type="range"
                      min={0.5}
                      max={8}
                      step={0.1}
                      value={size}
                      onChange={(e) => setSize(Number(e.target.value))}
                      className="flex-1 accent-blue-500 h-1 bg-gray-700 rounded cursor-pointer"
                    />
                    <span className="text-[10px] font-mono font-bold text-gray-200 w-8 text-right">{size.toFixed(1)}px</span>
                    <div
                      className="w-3.5 h-3.5 rounded-full border border-white/30 shrink-0"
                      style={{ backgroundColor: color }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1 pt-1 border-t border-[#242634]/60">
                    {[1.0, 1.8, 3.0, 5.0].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setSize(sz)}
                        className={`px-2 py-0.5 rounded text-[9px] font-mono font-bold transition ${
                          Math.abs(size - sz) < 0.1
                            ? "bg-blue-600 text-white"
                            : "bg-[#1b1c28] text-gray-400 hover:text-white"
                        }`}
                      >
                        {sz}px
                      </button>
                    ))}
                  </div>
                </div>

                {/* Color Swatches Grid */}
                <div className="bg-[#0e101a] border border-[#242634] rounded-xl p-2 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-gray-400">Color</span>
                    <label className="flex items-center gap-1 text-[10px] text-blue-400 hover:text-blue-300 font-medium cursor-pointer">
                      <span className="material-symbols-outlined text-xs">colorize</span>
                      <span>Custom</span>
                      <input
                        type="color"
                        value={color}
                        onChange={(e) => setColor(e.target.value)}
                        className="opacity-0 w-0 h-0 absolute"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-6 gap-1 place-items-center">
                    {PEN_PALETTE_COLORS.slice(0, 12).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        className={`w-5 h-5 rounded-md border transition transform hover:scale-110 ${
                          color.toLowerCase() === c.toLowerCase()
                            ? "ring-2 ring-blue-500 border-white"
                            : "border-transparent"
                        }`}
                        style={{ backgroundColor: c }}
                        title={c}
                      />
                    ))}
                  </div>
                </div>

                {/* Pen Style selector */}
                <div className="grid grid-cols-4 gap-1">
                  {PEN_STYLES.map((ps) => (
                    <button
                      key={ps.id}
                      type="button"
                      onClick={() => setPenStyle(ps.id)}
                      className={`flex flex-col items-center justify-center py-1 px-0.5 rounded-lg border text-[9px] transition ${
                        penStyle === ps.id
                          ? "bg-blue-600/30 border-blue-500 text-white font-bold"
                          : "bg-[#0e101a] border-[#2d2e3b] text-gray-400 hover:text-gray-200"
                      }`}
                    >
                      <span className="material-symbols-outlined text-sm">{ps.icon}</span>
                      <span className="truncate max-w-[45px]">{ps.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Highlight tool with floating pill (Screenshot 4) */}
          <div className="relative">
            <ToolbarBtn
              icon="border_color"
              label="Highlight"
              active={tool === "highlighter" || tool === "highlighter-fade"}
              onClick={() => {
                setTool((prev) => (prev === "highlighter-fade" ? "highlighter-fade" : "highlighter"));
                setOpenPopup((p) => (p === "highlight" ? null : "highlight"));
              }}
            />
            {openPopup === "highlight" && (
              <div className="absolute bottom-full left-0 mb-3 z-40 bg-[#161722] border border-[#2d2e3b] rounded-2xl p-2.5 shadow-2xl flex flex-col gap-2.5 min-w-max">
                {/* Two highlighter variants: stays until erased, or fades on
                    its own after a few seconds (like the laser pointer, but
                    a real synced stroke, not a teacher-local-only effect). */}
                <div className="flex rounded-lg bg-[#0d0e16] border border-[#2d2e3b] p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setTool("highlighter")}
                    className={`flex-1 px-2.5 py-1 rounded-md text-[10px] font-bold transition ${
                      tool === "highlighter" ? "bg-blue-600 text-white" : "text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    Permanent
                  </button>
                  <button
                    type="button"
                    onClick={() => setTool("highlighter-fade")}
                    className={`flex-1 px-2.5 py-1 rounded-md text-[10px] font-bold transition ${
                      tool === "highlighter-fade" ? "bg-blue-600 text-white" : "text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    Fades Away
                  </button>
                </div>
                <div className="flex flex-row items-center gap-2.5">
                  {HIGHLIGHT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setColor(c);
                      }}
                      className={`w-7 h-7 rounded-full border shadow-md transition transform hover:scale-110 ${
                        color.toLowerCase() === c.toLowerCase()
                          ? "ring-2 ring-white ring-offset-2 ring-offset-[#161722] border-transparent"
                          : "border-gray-600/60 opacity-85 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                </div>
                {/* Highlighter thickness: vertical layout for S / Medium / L / XL + slider */}
                <div className="flex flex-col gap-1.5 pt-1 border-t border-[#2d2e3b]">
                  <div className="flex flex-col gap-1">
                    {HIGHLIGHTER_SIZES.map((h) => (
                      <button
                        key={h.label}
                        type="button"
                        onClick={() => setSize(h.size)}
                        title={`${h.label} highlighter`}
                        className={`w-full h-8 px-2.5 rounded-lg border flex items-center justify-between gap-2 transition ${
                          size === h.size ? "border-blue-500 bg-blue-600/20 text-white" : "border-[#2d2e3b] text-gray-300 hover:border-gray-500"
                        }`}
                      >
                        <span className="text-[10px] font-bold">{h.label}</span>
                        <span className="block rounded-full" style={{ width: 28, height: Math.max(3, Math.round(h.size * 0.9)), backgroundColor: color, opacity: 0.55 }} />
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-gray-400 w-12">Thickness</span>
                    <input
                      type="range"
                      min={2}
                      max={30}
                      value={size}
                      onChange={(e) => setSize(Number(e.target.value))}
                      className="flex-1 accent-blue-500 h-1.5 bg-gray-700 rounded-lg cursor-pointer"
                    />
                    <span className="text-[10px] font-mono text-gray-300 w-6 text-right">{size}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Laser pointer — transient glow, auto-fades, never saved */}
          <div className="relative">
            <ToolbarBtn
              icon="my_location"
              label="Laser"
              active={tool === "laser"}
              onClick={() => {
                setTool("laser");
                setOpenPopup(null);
              }}
            />
          </div>

          <div className="relative">
            <ToolbarBtn
              icon="ink_eraser"
              label="Eraser"
              active={tool === "stroke-eraser" || tool === "object-eraser"}
              onClick={() => setOpenPopup((p) => (p === "eraser" ? null : "eraser"))}
            />
            {openPopup === "eraser" && (
              <div className="absolute bottom-full left-0 mb-2 z-50 bg-[#1a1b23] border border-[#2d2e3b] rounded-2xl p-2 shadow-2xl w-56 flex flex-col gap-2 text-white">
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTool("stroke-eraser");
                      setOpenPopup(null);
                    }}
                    className={`flex items-center gap-3 p-2 rounded-xl text-xs font-semibold text-left transition ${
                      tool === "stroke-eraser" ? "bg-blue-600/20 text-blue-400 font-bold border border-blue-500/40" : "text-gray-300 hover:bg-gray-800"
                    }`}
                  >
                    <span className="material-symbols-outlined text-base text-blue-400">ink_eraser</span> Stroke Eraser
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool("object-eraser");
                      setOpenPopup(null);
                    }}
                    className={`flex items-center gap-3 p-2 rounded-xl text-xs font-semibold text-left transition ${
                      tool === "object-eraser" ? "bg-blue-600/20 text-blue-400 font-bold border border-blue-500/40" : "text-gray-300 hover:bg-gray-800"
                    }`}
                  >
                    <span className="material-symbols-outlined text-base text-blue-400">delete_sweep</span> Object Eraser
                  </button>
                </div>

                <div className="border-t border-[#2d2e3b] pt-2">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider px-1">Eraser Size</span>
                  <div className="mt-1.5 flex flex-col gap-1">
                    {ERASER_SIZES.map((sz) => (
                      <button
                        key={sz.id}
                        type="button"
                        onClick={() => {
                          setEraserRadius(sz.radius);
                          if (tool !== "stroke-eraser" && tool !== "object-eraser") setTool("stroke-eraser");
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[10px] font-bold transition ${
                          eraserRadius === sz.radius
                            ? "bg-blue-600 text-white ring-1 ring-blue-400"
                            : "bg-white/5 text-gray-300 hover:bg-white/10"
                        }`}
                      >
                        <span>{sz.id}</span>
                        <span
                          className="rounded-full bg-current"
                          style={{ width: Math.min(18, sz.radius / 3), height: Math.min(18, sz.radius / 3) }}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Subject-Wise Smart Shapes (Screenshot 5) */}
          <div className="relative">
            <ToolbarBtn
              icon="category"
              label="Shapes"
              active={openPopup === "shapes"}
              onClick={() => setOpenPopup((p) => (p === "shapes" ? null : "shapes"))}
            />
            {openPopup === "shapes" && (
              <div className="absolute bottom-full left-0 mb-3 z-50 bg-[#161722] border border-[#2d2e3b] rounded-2xl p-3 shadow-2xl w-72 flex flex-col gap-2 text-white">
                {/* Category Switcher Tabs: General, Phys, Chem, Bio */}
                <div className="grid grid-cols-4 gap-1 bg-[#10111a] p-1 rounded-xl border border-[#242634]">
                  {(
                    [
                      { id: "general", label: "General", icon: "square_foot" },
                      { id: "phys", label: "Phys", icon: "bolt" },
                      { id: "chem", label: "Chem", icon: "science" },
                      { id: "bio", label: "Bio", icon: "grain" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setShapeSubjectTab(tab.id)}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-bold transition ${
                        shapeSubjectTab === tab.id
                          ? "bg-blue-600 text-white shadow-md"
                          : "text-gray-400 hover:text-white"
                      }`}
                    >
                      <span className="material-symbols-outlined text-xs">{tab.icon}</span>
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Chemistry gets a second row of subcategory pills — the
                    library is too large (~48 structures) for one flat grid,
                    per the categorized-submenu requirement. */}
                {shapeSubjectTab === "chem" && (
                  <div className="flex flex-wrap gap-1">
                    {CHEM_SUBCATEGORY_ORDER.map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => setChemSubcategory(sub)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold transition ${
                          chemSubcategory === sub
                            ? "bg-emerald-600 text-white"
                            : "bg-[#10111a] text-gray-400 hover:text-white border border-[#242634]"
                        }`}
                      >
                        {CHEM_SUBCATEGORY_LABELS[sub]}
                      </button>
                    ))}
                  </div>
                )}

                {/* 2-Column Grid of Shapes, sourced from the one authoritative
                    registry (src/lib/canvas/shapes/registry.ts) — every id
                    here is unique and maps 1:1 to a real renderer. */}
                <div className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto pr-1">
                  {SHAPE_DEFS.filter(
                    (s) =>
                      s.category === shapeSubjectTab &&
                      (shapeSubjectTab !== "chem" || s.subcategory === chemSubcategory)
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setTool(s.id);
                        setOpenPopup(null);
                      }}
                      className={`flex items-center gap-2 p-2 rounded-xl border text-xs text-left transition ${
                        tool === s.id
                          ? "bg-blue-600/20 border-blue-500 text-white font-bold"
                          : "bg-[#10111a] border-[#242634] text-gray-300 hover:border-gray-500"
                      }`}
                    >
                      <span className="material-symbols-outlined text-sm text-blue-400 shrink-0">{s.icon}</span>
                      <span className="truncate">{s.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="w-px h-6 bg-[#2d2e3b] mx-2" />

          <button
            type="button"
            onClick={() => setTool("fill")}
            className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${
              tool === "fill" ? "text-amber-400 bg-amber-900/30 ring-1 ring-amber-500/50" : "text-gray-400 hover:text-white hover:bg-gray-800"
            }`}
            title="Paint Bucket (Color Fill Tool)"
          >
            <span className="material-symbols-outlined text-lg">format_color_fill</span>
          </button>
          <button
            type="button"
            onClick={() => setTool("text")}
            className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${
              tool === "text" ? "text-blue-400 bg-blue-900/30" : "text-gray-400 hover:text-white hover:bg-gray-800"
            }`}
            title="Text"
          >
            <span className="material-symbols-outlined text-lg">text_fields</span>
          </button>
          <button
            type="button"
            onClick={() => setTool("select")}
            className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${
              tool === "select" ? "text-blue-400 bg-blue-900/30" : "text-gray-400 hover:text-white hover:bg-gray-800"
            }`}
            title="Select / Move"
          >
            <span className="material-symbols-outlined text-lg">arrow_selector_tool</span>
          </button>
          <button
            type="button"
            disabled={!canUndoRedo.canUndo}
            onClick={() => void stepBoardHistory("undo")}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 disabled:opacity-30 transition-colors"
            title="Undo (Ctrl+Z)"
          >
            <span className="material-symbols-outlined text-lg">undo</span>
          </button>
          <button
            type="button"
            disabled={!canUndoRedo.canRedo}
            onClick={() => void stepBoardHistory("redo")}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 disabled:opacity-30 transition-colors"
            title="Redo (Ctrl+Y)"
          >
            <span className="material-symbols-outlined text-lg">redo</span>
          </button>
          <button
            type="button"
            onClick={() => engineRef.current?.clearInk()}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
            title="Clear page"
          >
            <span className="material-symbols-outlined text-lg">layers_clear</span>
          </button>
        </div>

        {/* Navigation group */}
        <div className="relative z-40 flex items-center gap-1">
          <button
            type="button"
            disabled={!canGoPrev}
            onClick={() => switchToPage(wbSession.activePageNumber - 1)}
            className="text-gray-400 hover:text-white p-2 rounded hover:bg-gray-800 disabled:opacity-30 transition-colors"
          >
            <span className="material-symbols-outlined text-lg">chevron_left</span>
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenPopup((p) => (p === "pages" ? null : "pages"))}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all cursor-pointer ${
                openPopup === "pages"
                  ? "bg-blue-600/25 border-blue-500 text-white shadow-sm ring-1 ring-blue-500/30"
                  : "bg-[#10131b] border-[#2d2e3b] text-gray-200 hover:border-gray-500"
              }`}
              title="Click to view and manage slides deck"
            >
              <span className="material-symbols-outlined text-blue-400 text-xs">view_carousel</span>
              <span className="text-xs font-semibold">
                Slide {wbSession.activePageNumber} <span className="text-gray-500 font-normal">/</span> {wbSession.pages.length}
              </span>
            </button>
            {/* PowerPoint-style Slide Deck Drawer */}
            {openPopup === "pages" && (
              <div className="fixed right-3 lg:right-[calc(var(--live-panel-w)+0.75rem)] top-16 bottom-20 z-50 w-[285px] sm:w-[305px] bg-[#161722]/98 backdrop-blur-xl border border-[#2d2e3b] rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
                {/* Header */}
                <div className="px-3.5 py-3 border-b border-[#2d2e3b] flex items-center justify-between gap-1 bg-[#12131d]/90">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-blue-400 text-base">view_carousel</span>
                    <span className="text-xs font-bold text-white tracking-wide">
                      Slides Deck <span className="text-blue-400 font-semibold">({wbSession.pages.length})</span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      stopAutoScroll();
                      setOpenPopup(null);
                    }}
                    className="w-7 h-7 flex items-center justify-center text-gray-400 hover:text-white rounded-lg hover:bg-gray-800 transition cursor-pointer"
                    title="Close Slides Panel"
                  >
                    <span className="material-symbols-outlined text-base">close</span>
                  </button>
                </div>

                {/* Slide List Container with Continuous Auto-Scroll on Drag */}
                <div
                  ref={slideListScrollRef}
                  onDragOver={handleSlideListDragOver}
                  onDragLeave={(e) => {
                    const rect = slideListScrollRef.current?.getBoundingClientRect();
                    if (rect) {
                      if (e.clientY < rect.top || e.clientY > rect.bottom || e.clientX < rect.left || e.clientX > rect.right) {
                        stopAutoScroll();
                      }
                    }
                  }}
                  onDrop={() => stopAutoScroll()}
                  className="flex-1 overflow-y-auto p-3 flex flex-col gap-3 custom-scrollbar scroll-smooth"
                >
                  {[...wbSession.pages].sort((a, b) => a.pageNumber - b.pageNumber).map((p, idx, arr) => {
                    const active = p.pageNumber === wbSession.activePageNumber;
                    const isDragging = draggedSlideId === p.id;
                    const isDragOver = dragOverSlideIndex === idx && !isDragging;

                    return (
                      <div
                        key={p.id}
                        draggable={true}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", p.id);
                          e.dataTransfer.effectAllowed = "move";
                          setDraggedSlideId(p.id);
                        }}
                        onDragEnd={() => {
                          stopAutoScroll();
                          setDraggedSlideId(null);
                          setDragOverSlideIndex(null);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          if (dragOverSlideIndex !== idx) {
                            setDragOverSlideIndex(idx);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDropReorder(idx);
                        }}
                        data-active-slide={active ? "true" : undefined}
                        className={`group/slide relative rounded-xl p-2 border transition-all duration-150 select-none ${
                          isDragging
                            ? "opacity-30 scale-95 border-dashed border-blue-400 bg-blue-950/40"
                            : isDragOver
                            ? "border-t-2 border-t-blue-500 border-x-[#2d2e3b] border-b-[#2d2e3b] bg-blue-500/10 scale-[1.01]"
                            : active
                            ? "border-blue-500/90 bg-blue-900/20 shadow-lg ring-1 ring-blue-500/40"
                            : "border-[#2d2e3b]/80 hover:border-gray-500 bg-[#14151e]/60 hover:bg-[#14151e]"
                        }`}
                      >
                        {/* Slide Card Header */}
                        <div className="flex items-center justify-between mb-1.5 px-0.5">
                          <div className="flex items-center gap-1.5 cursor-grab active:cursor-grabbing">
                            <span
                              className="material-symbols-outlined text-[15px] text-gray-500 group-hover/slide:text-gray-300 transition-colors"
                              title="Drag to reorder slide across deck"
                            >
                              drag_indicator
                            </span>
                            <span className={`text-xs font-bold ${active ? "text-blue-400" : "text-gray-200"}`}>
                              Slide {p.pageNumber}
                            </span>
                          </div>
                          {active && (
                            <span className="text-[10px] font-bold text-blue-400 bg-blue-500/15 border border-blue-500/30 px-1.5 py-0.5 rounded-full">
                              Active
                            </span>
                          )}
                        </div>

                        {/* Slide Thumbnail Preview */}
                        <button
                          type="button"
                          onClick={() => switchToPage(p.pageNumber)}
                          className="block w-full cursor-pointer rounded-lg overflow-hidden border border-black/50 hover:opacity-95 transition focus:outline-none"
                          title={`Open slide ${p.pageNumber}`}
                        >
                          <PageThumbnail background={p.background} objects={p.objects} />
                        </button>

                        {/* Slide Card Actions Bar */}
                        <div className="mt-2 flex items-center justify-between px-0.5 text-gray-400">
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                void movePage(p, "top");
                              }}
                              className="w-6 h-6 rounded flex items-center justify-center hover:text-white hover:bg-gray-800 disabled:opacity-20 cursor-pointer transition"
                              title="Move to top (#1)"
                            >
                              <span className="material-symbols-outlined text-sm">vertical_align_top</span>
                            </button>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                void movePage(p, "up");
                              }}
                              className="w-6 h-6 rounded flex items-center justify-center hover:text-white hover:bg-gray-800 disabled:opacity-20 cursor-pointer transition"
                              title="Move up 1 slide"
                            >
                              <span className="material-symbols-outlined text-sm">arrow_upward</span>
                            </button>
                            <button
                              type="button"
                              disabled={idx === arr.length - 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                void movePage(p, "down");
                              }}
                              className="w-6 h-6 rounded flex items-center justify-center hover:text-white hover:bg-gray-800 disabled:opacity-20 cursor-pointer transition"
                              title="Move down 1 slide"
                            >
                              <span className="material-symbols-outlined text-sm">arrow_downward</span>
                            </button>
                            <button
                              type="button"
                              disabled={idx === arr.length - 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                void movePage(p, "bottom");
                              }}
                              className="w-6 h-6 rounded flex items-center justify-center hover:text-white hover:bg-gray-800 disabled:opacity-20 cursor-pointer transition"
                              title={`Move to bottom (#${arr.length})`}
                            >
                              <span className="material-symbols-outlined text-sm">vertical_align_bottom</span>
                            </button>
                          </div>

                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void duplicatePage(p);
                              }}
                              className="w-6 h-6 rounded flex items-center justify-center hover:text-white hover:bg-gray-800 cursor-pointer transition"
                              title="Duplicate this slide"
                            >
                              <span className="material-symbols-outlined text-sm">content_copy</span>
                            </button>
                            <button
                              type="button"
                              disabled={arr.length <= 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                void deletePageById(p);
                              }}
                              className="w-6 h-6 rounded flex items-center justify-center hover:text-red-400 hover:bg-red-500/10 disabled:opacity-20 cursor-pointer transition"
                              title="Delete this slide"
                            >
                              <span className="material-symbols-outlined text-sm">delete</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Deck Footer Actions */}
                <div className="p-2.5 border-t border-[#2d2e3b] bg-[#12131d]/90 flex flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={addPage}
                    className="h-9 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg transition cursor-pointer"
                    title="New blank slide after the current one, in the same theme (Shift+N)"
                  >
                    <span className="material-symbols-outlined text-base">add</span>
                    New blank slide
                  </button>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => currentPage && void duplicatePage(currentPage)}
                      className="flex-1 h-8 rounded-lg bg-[#1d2030] hover:bg-[#262a3d] border border-[#2d2e3b] text-gray-200 text-[11px] font-semibold flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Copy of this slide, right after it (Ctrl+D)"
                    >
                      <span className="material-symbols-outlined text-sm">content_copy</span>
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => setSlideTemplatesOpen(true)}
                      className="flex-1 h-8 rounded-lg bg-[#1d2030] hover:bg-[#262a3d] border border-[#2d2e3b] text-gray-200 text-[11px] font-semibold flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Slide templates"
                    >
                      <span className="material-symbols-outlined text-sm">dashboard</span>
                      Templates
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={!canGoNext}
            onClick={() => switchToPage(wbSession.activePageNumber + 1)}
            className="text-gray-400 hover:text-white p-2 rounded hover:bg-gray-800 disabled:opacity-30 transition-colors"
          >
            <span className="material-symbols-outlined text-lg">chevron_right</span>
          </button>
          <div className="w-px h-6 bg-[#2d2e3b] mx-2" />
          <ToolbarBtn icon="add" label="Add" onClick={addPage} />
          <ToolbarBtn
            icon="download"
            label={exportingPdf ? "Exporting…" : "Export"}
            onClick={exportBoardAsPdf}
            title="Export the whole lecture as a PDF"
          />
          <ToolbarBtn
            icon="delete"
            label="Delete"
            onClick={deleteCurrentPage}
            disabled={wbSession.pages.length <= 1}
            className="hover:text-red-400"
          />
        </div>

        {/* Action group */}
        <div className="relative z-40 flex items-center gap-1">
          {/* Poll Button with Screenshot 3 Popover Menu */}
          <div className="relative">
            <ToolbarBtn
              icon="equalizer"
              label="Poll"
              active={pollActive || openPopup === "pollMenu"}
              onClick={() => setOpenPopup((p) => (p === "pollMenu" ? null : "pollMenu"))}
            />
            {openPopup === "pollMenu" && (
              <div className="absolute bottom-full right-0 mb-3 z-50 w-64 bg-[#161722] border border-[#2d2e3b] rounded-2xl p-2 shadow-2xl flex flex-col gap-1 text-white">
                <button
                  type="button"
                  onClick={() => {
                    setOpenPopup(null);
                    setPollModalTab("quiz");
                    setPollOpen(true);
                  }}
                  className="flex items-center gap-3 p-3 rounded-xl hover:bg-[#202232] text-left transition group"
                >
                  <div className="w-9 h-9 rounded-xl bg-blue-500/20 border border-blue-500/40 text-blue-400 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-lg">quiz</span>
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-gray-100 group-hover:text-blue-400 transition">Live Quiz / Poll</h4>
                    <p className="text-[10px] text-gray-400">Launch YES/NO or 4-MCQ</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenPopup(null);
                    setPollModalTab("ranks");
                    setPollOpen(true);
                  }}
                  className="flex items-center gap-3 p-3 rounded-xl hover:bg-[#202232] text-left transition group"
                >
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-lg">military_tech</span>
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-gray-100 group-hover:text-amber-400 transition">Session Leaderboard</h4>
                    <p className="text-[10px] text-gray-400">Full class ranks &amp; speed</p>
                  </div>
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <ToolbarBtn icon="zoom_in" label="Zoom" onClick={() => setOpenPopup((p) => (p === "zoom" ? null : "zoom"))} />
            {openPopup === "zoom" && (
              <div className="absolute bottom-full right-0 mb-2 z-40 flex items-center gap-1 bg-[#1a1b23] border border-[#2d2e3b] rounded-full shadow-2xl px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Math.round((z - ZOOM_STEP) * 10) / 10))}
                  disabled={zoom <= MIN_ZOOM}
                  className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-gray-800 text-gray-300 disabled:opacity-30 transition-colors"
                >
                  <span className="material-symbols-outlined text-lg">remove</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="px-2 text-xs text-gray-300 hover:text-white w-12 text-center"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + ZOOM_STEP) * 10) / 10))}
                  disabled={zoom >= MAX_ZOOM}
                  className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-gray-800 text-gray-300 disabled:opacity-30 transition-colors"
                >
                  <span className="material-symbols-outlined text-lg">add</span>
                </button>
                {/* Pan didn't exist before - zoom was a pure CSS scale() with
                    no way to move around what it revealed. Only meaningful
                    (and only shown) once actually zoomed in. */}
                {zoom > 1 && (
                  <>
                    <div className="w-[1px] h-5 bg-gray-700/60" />
                    <button
                      type="button"
                      onClick={() => setPanModeActive((p) => !p)}
                      title="Drag to pan around the zoomed slide"
                      className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors ${
                        panModeActive ? "bg-blue-600 text-white" : "hover:bg-gray-800 text-gray-300"
                      }`}
                    >
                      <span className="material-symbols-outlined text-lg">pan_tool</span>
                    </button>
                  </>
                )}
              </div>
            )}
            {/* Viewport indicator - shows which part of the slide is
                currently visible once zoomed/panned. Nothing like this
                existed before; only relevant above 100% zoom. */}
            {zoom > 1 && (
              <div className="absolute bottom-full right-0 mb-2 z-30 w-16 h-9 rounded-md border border-gray-600 bg-black/60 overflow-hidden pointer-events-none">
                <div
                  className="absolute bg-blue-500/40 border border-blue-400"
                  style={{
                    width: `${Math.min(100, (100 / zoom))}%`,
                    height: `${Math.min(100, (100 / zoom))}%`,
                    left: `${50 - (100 / zoom) / 2 - (viewPan.x / zoom) * 100}%`,
                    top: `${50 - (100 / zoom) / 2 - (viewPan.y / zoom) * 100}%`,
                  }}
                />
              </div>
            )}
          </div>

          <div className="relative">
            <ToolbarBtn icon="more_horiz" label="More" onClick={() => setOpenPopup((p) => (p === "more" ? null : "more"))} />
            {openPopup === "more" && (
              <div className="absolute bottom-full right-0 mb-2 z-40 w-64 bg-[#1a1b23] border border-[#2d2e3b] rounded-2xl p-3 grid grid-cols-2 gap-2 shadow-2xl origin-bottom-right">
                <MoreGridBtn
                  icon="view_in_ar"
                  label="3D Models"
                  onClick={() => {
                    setOpenPopup(null);
                    setSim3dOpen(true);
                  }}
                />
                <MoreGridBtn
                  icon="science"
                  label="Science Labs"
                  onClick={() => {
                    setOpenPopup(null);
                    setScienceLabsOpen(true);
                  }}
                />
                <MoreGridBtn
                  icon={uploadingBackground || pdfLoadState.loading ? "hourglass_empty" : "upload_file"}
                  label={uploadingBackground || pdfLoadState.loading ? "Loading…" : "Upload PDF / Slide"}
                  disabled={uploadingBackground || pdfLoadState.loading}
                  onClick={() => {
                    setOpenPopup(null);
                    backgroundFileInputRef.current?.click();
                  }}
                />
                <MoreGridBtn
                  icon={pdfLoadState.loading ? "hourglass_empty" : "picture_as_pdf"}
                  label={pdfLoadState.loading ? "Loading…" : "Load Presentation"}
                  disabled={pdfLoadState.loading}
                  onClick={() => {
                    setOpenPopup(null);
                    if (wbSession.presentationUrl) {
                      handleLoadPresentationPdf();
                    } else {
                      backgroundFileInputRef.current?.click();
                    }
                  }}
                />
                <MoreGridBtn
                  icon="palette"
                  label="Slide theme"
                  onClick={() => {
                    setOpenPopup(null);
                    setThemeModalOpen(true);
                  }}
                />
                <MoreGridBtn icon="light_mode" label="Light Mode" onClick={() => setSlideTheme("light")} />
                <MoreGridBtn icon="fullscreen" label="Full screen" shortcutHint="F" onClick={toggleFullscreen} />
              </div>
            )}
          </div>
        </div>
      </footer>

      {settingsOpen && (
        <SettingsModal
          activeTab={settingsTab}
          setActiveTab={setSettingsTab}
          onClose={() => setSettingsOpen(false)}
          wbSession={wbSession}
          onToggleChat={toggleChatEnabled}
          onToggleHandRaise={toggleHandRaiseEnabled}
          togglingChat={togglingChat}
          togglingHandRaise={togglingHandRaise}
          settingsPortalRef={settingsPortalRef}
        />
      )}

      {slideTemplatesOpen && (
        <SlideTemplatesModal
          currentBackground={currentPage?.background}
          onApplyCurrent={(bg) => {
            setSlideTemplatesOpen(false);
            void setSlideTheme(bg);
          }}
          onAddNewPageWithTemplate={(bg) => {
            setSlideTemplatesOpen(false);
            void handleAddPageWithTemplate(bg);
          }}
          onClose={() => setSlideTemplatesOpen(false)}
        />
      )}

      {themeModalOpen && (
        <ThemeModal
          current={currentPage?.background}
          onSelect={setSlideTheme}
          onClose={() => setThemeModalOpen(false)}
        />
      )}

      {sim3dOpen && (
        <Simulation3DModal
          onClose={() => setSim3dOpen(false)}
          onInsertToSlide={handleInsertSimulationImage}
        />
      )}

      {scienceLabsOpen && (
        <ScienceLabsModal
          onClose={() => setScienceLabsOpen(false)}
          onStampToWhiteboard={handleInsertSimulationImage}
        />
      )}

      {pollOpen && pollModalTab === "ranks" && (
        <PollModal
          onClose={() => setPollOpen(false)}
          sessionId={wbSession.id}
          activeQuiz={activeQuiz}
          quizMetrics={quizMetrics}
          form={quizForm}
          setForm={setQuizForm}
          error={quizError}
          launching={launchingQuiz}
          onLaunch={launchQuiz}
          onReveal={(opt) => revealQuiz(opt)}
          onClose2={closeQuiz}
          pollModalTab={pollModalTab}
          setPollModalTab={setPollModalTab}
          pollType={pollType}
          setPollType={setPollType}
          onLeaderboardPublished={(lb) => {
            setPollOpen(false);
            setShownLeaderboard(lb);
          }}
        />
      )}

      {shownLeaderboard && (
        <LeaderboardPopup leaderboard={shownLeaderboard} onClose={() => setShownLeaderboard(null)} />
      )}

      {/* Pre-Flight Setup Wizard Modal */}
      {showPreFlightWizard && (
        <PreFlightSetupWizard
          scheduleId={batchScheduleId}
          classTitle={scheduleTitle}
          initialConfig={{
            presentationUrl: wbSession.presentationUrl || "",
            presentationName: wbSession.presentationName || "",
            presentationType: (wbSession.presentationType as any) || "PDF",
            classroomTheme: (wbSession.classroomTheme as any) || "LIGHT",
            cameraShape: (wbSession.cameraShape as any) || "SQUARE",
            cameraPosition: "UPPER_RIGHT",
          }}
          onComplete={(config: PreFlightConfig) => {
            // Only re-run the PDF-to-canvas conversion when the presentation
            // itself actually changed (a new file was uploaded). Previously
            // this fired unconditionally on every Material & Setup save -
            // saving just to flip the camera shape or theme re-downloaded
            // and re-converted the WHOLE deck again, and since
            // handleLoadPresentationPdf only reuses the current page when
            // exactly one blank page exists, re-running it against an
            // already-populated board (e.g. 127 pages already loaded) would
            // have appended a full duplicate copy of every page on top of
            // the existing ones. This is also what caused the "Failed to
            // fetch" error just reported - an unnecessary re-download of an
            // already-loaded 127-page PDF, triggered by an unrelated
            // camera-shape change.
            const presentationChanged = config.presentationUrl !== (wbSession?.presentationUrl || "");
            const updated = wbSession
              ? {
                  ...wbSession,
                  presentationUrl: config.presentationUrl,
                  presentationName: config.presentationName,
                  presentationType: config.presentationType,
                  classroomTheme: config.classroomTheme,
                  cameraShape: config.cameraShape,
                }
              : null;
            if (updated) {
              setWbSession(updated);
            }
            setShowPreFlightWizard(false);
            if (config.presentationUrl && updated && presentationChanged) {
              handleLoadPresentationPdf(updated);
            }
          }}
          onCancel={() => setShowPreFlightWizard(false)}
        />
      )}

      {/* Post-Class Slide Downloads & Technical Feedback Modal */}
      {showPostClassModal && wbSession && (
        <TeacherPostClassModal
          sessionId={wbSession.id}
          batchScheduleId={batchScheduleId}
          sessionTitle={scheduleTitle}
          onClose={() => setShowPostClassModal(false)}
        />
      )}

      {chromaPanelOpen && (
        <ChromaKeyPanel value={chromaSettings} onChange={updateChroma} onClose={() => setChromaPanelOpen(false)} />
      )}

      {stagePreviewOpen && (
        <StagePreview
          baseCanvas={baseCanvasRef}
          activeCanvas={activeCanvasRef}
          stageContainer={stageContainerRef}
          background={currentPage?.background}
          cameraShape={wbSession?.cameraShape}
          cameraPosition={wbSession?.cameraPosition}
          onClose={() => setStagePreviewOpen(false)}
        />
      )}

      {/* OBS Studio Live Streaming Setup Modal */}
      {/* YouTube comments are read the whole time this room is open (not only while the Chat tab is showing). */}
      <YoutubeChatPump whiteboardSessionId={wbSession.id} active={wbSession.livePhase === "LIVE" && Boolean(wbSession.youtubeVideoId)} youtubeVideoId={wbSession.youtubeVideoId} />

      {showObsStreamInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div
            className="relative w-full max-w-xl bg-[#131520] border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-800 bg-[#0d0e17] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-red-950/80 border border-red-800/60 flex items-center justify-center text-red-400 shrink-0">
                  <span className="material-symbols-outlined text-lg">sensors</span>
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                    OBS Studio &amp; Live Streaming Setup
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {youtubeGateActive
                      ? "Waiting for YouTube to receive your OBS stream"
                      : isClassLive
                      ? "🔴 Class is currently Live on stream"
                      : "Step 1: Click Start Class → Step 2: Start streaming in OBS"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowObsStreamInfo(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
              >
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 text-xs">
              {/* Own YouTube stream (YouTube Studio key) — the app sends the class to it. */}
              {isClassLive && (
                <div className="p-3.5 rounded-xl bg-red-950/30 border border-red-800/50 space-y-2.5">
                  <div className="flex items-center gap-1.5 font-bold text-red-200">
                    <span className="material-symbols-outlined text-sm">smart_display</span>
                    <span>Send to your own YouTube live stream</span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-snug">
                    In YouTube Studio → <b>Go live</b> → <b>Stream</b>, copy the <b>stream key</b> and the stream&apos;s link. The app sends the class
                    (board, slides, camera, mic) straight to it — no OBS. Students in the app and the YouTube chat follow that stream.
                  </p>
                  <input
                    type="text"
                    value={ownLink}
                    onChange={(e) => setOwnLink(e.target.value)}
                    placeholder={wbSession?.youtubeVideoId ? `Current: youtu.be/${wbSession.youtubeVideoId} (leave empty to keep)` : "YouTube link: https://youtube.com/live/…"}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-[#0a0b12] border border-slate-700 text-slate-200 placeholder:text-slate-500"
                  />
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={ownKey}
                      onChange={(e) => setOwnKey(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="Stream key: xxxx-xxxx-xxxx-xxxx-xxxx"
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-xl bg-[#0a0b12] border border-slate-700 text-slate-200 placeholder:text-slate-500"
                    />
                    <button
                      type="button"
                      disabled={ownKeyBusy || !ownKey.trim()}
                      onClick={() => void sendToOwnYoutube()}
                      className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-bold shrink-0"
                    >
                      {ownKeyBusy ? "Connecting…" : getDesktopBridge() ? "Send to YouTube" : "Save key"}
                    </button>
                  </div>
                  {ownKeyMessage && <p className={`text-[11px] ${ownKeyMessage.ok ? "text-emerald-300" : "text-rose-300"}`}>{ownKeyMessage.text}</p>}
                </div>
              )}
              {/* Step Guide Banner */}
              <div className="p-3.5 rounded-xl bg-blue-950/40 border border-blue-800/50 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-blue-300">
                  <span className="material-symbols-outlined text-sm">info</span>
                  <span>How to Stream with OBS Studio</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-300 text-[11px] leading-relaxed">
                  {!isClassLive && (
                    <li className="text-emerald-400 font-semibold">
                      Click <strong>&quot;Start Class&quot;</strong> first — this class then gets its own stream key.
                    </li>
                  )}
                  <li>Open OBS Studio → <strong>Settings → Stream → Service: Custom</strong>.</li>
                  <li>Paste this class&apos;s <strong>Server URL</strong> and <strong>Stream Key</strong> below.</li>
                  <li>Add a <strong>Browser Source</strong> in OBS using the URL below (Resolution: 1920×1080).</li>
                  <li>Click <strong>&quot;Start Streaming&quot;</strong> in OBS. The class goes live for students automatically once YouTube receives the stream.</li>
                </ol>
                <p className="text-[10px] text-slate-400">
                  The key belongs to this class only, and stops working for you when the class ends. Don&apos;t share it.
                </p>
              </div>

              {youtubeGate && (
                <div
                  className={`p-3 rounded-xl border text-[11px] font-semibold flex items-center gap-2 ${
                    youtubeGate.state === "LIVE"
                      ? "bg-emerald-950/40 border-emerald-700/60 text-emerald-300"
                      : "bg-sky-950/40 border-sky-800/60 text-sky-200"
                  }`}
                >
                  <span className={`material-symbols-outlined text-sm ${youtubeGate.state === "LIVE" ? "" : "animate-spin"}`}>
                    {youtubeGate.state === "LIVE" ? "check_circle" : "progress_activity"}
                  </span>
                  <span>
                    {youtubeGate.state === "LIVE"
                      ? "🔴 You are live on YouTube — students can see the class."
                      : youtubeGate.state === "YOUTUBE_ACTIVE"
                      ? "YouTube is receiving your stream. Transitioning to LIVE…"
                      : youtubeGate.state === "FAILED"
                      ? "The YouTube broadcast ended before going live. End the class and start again."
                      : youtubeGate.streamStatus === "active"
                      ? "Stream connected — YouTube is receiving video. Going live…"
                      : `Waiting for stream ingestion… (YouTube stream: ${youtubeGate.streamStatus ?? "not receiving"})`}
                    {youtubeGate.error ? ` — ${youtubeGate.error}` : ""}
                  </span>
                </div>
              )}

              {/* 1. Server URL */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  1. Server / RTMP URL
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={wbSession?.youtubeIngestUrl || "Available after you click Start Class"}
                    className="flex-1 px-3 py-2 text-xs font-mono rounded-xl bg-[#0a0b12] border border-slate-700 text-slate-200 select-all"
                  />
                  <button
                    type="button"
                    disabled={!wbSession?.youtubeIngestUrl}
                    onClick={() => copyToClipboard(wbSession?.youtubeIngestUrl || "", "serverUrl")}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold transition shrink-0 flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-sm">
                      {copiedKeyField === "serverUrl" ? "check" : "content_copy"}
                    </span>
                    <span>{copiedKeyField === "serverUrl" ? "Copied!" : "Copy"}</span>
                  </button>
                </div>
              </div>

              {/* 2. Stream Key */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    2. Stream Key
                  </label>
                  {loadingStreamKey && (
                    <span className="text-[10px] text-amber-400 flex items-center gap-1">
                      <span className="material-symbols-outlined text-xs animate-spin">progress_activity</span>
                      Fetching key...
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type={streamKeyVisible ? "text" : "password"}
                      readOnly
                      value={wbSession?.youtubeStreamKey || (loadingStreamKey ? "Fetching key..." : "Available after you click Start Class")}
                      className="w-full px-3 py-2 pr-10 text-xs font-mono rounded-xl bg-[#0a0b12] border border-slate-700 text-slate-200 select-all"
                    />
                    <button
                      type="button"
                      onClick={() => setStreamKeyVisible(!streamKeyVisible)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      title={streamKeyVisible ? "Hide Key" : "Show Key"}
                    >
                      <span className="material-symbols-outlined text-sm">
                        {streamKeyVisible ? "visibility_off" : "visibility"}
                      </span>
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!wbSession?.youtubeStreamKey}
                    onClick={() => copyToClipboard(wbSession?.youtubeStreamKey || "", "streamKey")}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold transition shrink-0 flex items-center gap-1 disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-sm">
                      {copiedKeyField === "streamKey" ? "check" : "content_copy"}
                    </span>
                    <span>{copiedKeyField === "streamKey" ? "Copied!" : "Copy"}</span>
                  </button>
                </div>
              </div>

              {/* 3. Browser Source URL */}
              {obsBroadcastUrl && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                    <span className="material-symbols-outlined text-xs">camera_alt</span>
                    3. Browser Source URL (Board + Teacher Camera Mirror)
                  </label>
                  <div className="p-3 rounded-xl bg-[#0a0b12] border border-emerald-800/60 space-y-2">
                    <p className="text-[11px] font-mono text-emerald-300 break-all leading-relaxed select-all">
                      {obsBroadcastUrl}
                    </p>
                    <div className="flex items-center justify-between pt-1 border-t border-slate-800 text-[11px] text-slate-400">
                      <span>OBS Size: Width 1920, Height 1080</span>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(obsBroadcastUrl, "browserUrl")}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold transition flex items-center gap-1 shadow-sm cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-xs">
                          {copiedKeyField === "browserUrl" ? "check" : "content_copy"}
                        </span>
                        <span>{copiedKeyField === "browserUrl" ? "Copied URL!" : "Copy Browser URL"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 4. YouTube Link / Manual Stream Link */}
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-red-400 flex items-center gap-1">
                    <span className="material-symbols-outlined text-xs">smart_display</span>
                    4. YouTube Video Link / ID (Students Watch Stream)
                  </label>
                  {wbSession?.youtubeVideoId && (
                    <a
                      href={`https://www.youtube.com/watch?v=${wbSession.youtubeVideoId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-red-400 hover:underline flex items-center gap-1 font-semibold"
                    >
                      <span>Open on YouTube ↗</span>
                    </a>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 leading-tight">
                  If you created a live stream directly on YouTube Studio or want to connect a custom link, paste the YouTube Live URL or Video ID below:
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    data-dark-input="true"
                    placeholder="https://youtube.com/live/xxxx or 11-char Video ID"
                    value={manualObsYtLink}
                    onChange={(e) => {
                      setManualObsYtLink(e.target.value);
                      setManualObsYtMsg(null);
                    }}
                    className="flex-1 px-3 py-2 text-xs rounded-xl bg-[#0a0b12] border border-slate-700 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-red-500 font-mono"
                  />
                  <button
                    type="button"
                    disabled={savingManualObsYt || !manualObsYtLink.trim()}
                    onClick={handleSaveManualObsYt}
                    className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold transition shrink-0 flex items-center gap-1 disabled:opacity-50 cursor-pointer text-xs"
                  >
                    <span>{savingManualObsYt ? "Saving..." : "Save Link"}</span>
                  </button>
                </div>
                {manualObsYtMsg && (
                  <p className={`text-[11px] font-medium ${manualObsYtMsg.includes("success") || manualObsYtMsg.includes("linked") ? "text-emerald-400" : "text-amber-400"}`}>
                    {manualObsYtMsg}
                  </p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-800 bg-[#0d0e17] flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowObsStreamInfo(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800 transition"
              >
                Close
              </button>

              {!isClassLive && (
                <button
                  type="button"
                  disabled={startingClass || !canStartClass}
                  onClick={() => {
                    setShowObsStreamInfo(false);
                    startClass();
                  }}
                  className={`px-5 py-2 rounded-xl text-xs font-bold text-white shadow-md transition flex items-center gap-1.5 ${
                    canStartClass
                      ? "bg-red-600 hover:bg-red-500 shadow-red-600/30 animate-pulse cursor-pointer"
                      : "bg-slate-800 text-slate-500 cursor-not-allowed"
                  }`}
                >
                  <span className="material-symbols-outlined text-sm">sensors</span>
                  <span>{startingClass ? "Starting Live..." : "Start Class (Go Live to Students) →"}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Development & Performance Diagnostic HUD (Ctrl+Shift+D) */}
      <WhiteboardDiagnosticsHUD isTeacher={true} />

      {/* Leave Live Class Confirmation Modal (Separate from End Class) */}
      {confirmingLeave && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md bg-[#161822] border border-slate-700 rounded-2xl p-5 shadow-2xl text-white space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <span className="material-symbols-outlined text-xl">arrow_back</span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Leave Live Class Screen?</h3>
                <p className="text-xs text-slate-400">This will NOT end the class for students.</p>
              </div>
            </div>
            <div className="bg-amber-950/40 border border-amber-500/30 rounded-xl p-3 text-xs text-amber-200/90 leading-relaxed">
              <strong>Notice:</strong> The live stream and session will remain running. You can return to this screen at any time. To conclude the session for all participants, use <strong>End Class</strong> instead.
            </div>
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setConfirmingLeave(false)}
                className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer"
              >
                Stay in Class
              </button>
              <button
                type="button"
                onClick={handleLeaveClass}
                className="flex-1 py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition shadow-md shadow-blue-600/30 cursor-pointer"
              >
                Leave Screen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ToolbarBtn({
  icon,
  label,
  active,
  onClick,
  disabled,
  className = "",
  title,
}: {
  icon: string;
  label?: string;
  active?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      className={`flex flex-col items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-[10px] min-w-[52px] transition-colors disabled:opacity-30 ${
        active ? "text-blue-400 bg-blue-900/30" : "text-gray-400 hover:text-white hover:bg-gray-800"
      } ${className}`}
    >
      <span className="material-symbols-outlined text-lg">{icon}</span>
      {label && <span>{label}</span>}
    </button>
  );
}

function MoreGridBtn({
  icon,
  label,
  onClick,
  disabled,
  shortcutHint,
}: {
  icon: string;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  shortcutHint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center justify-center p-4 rounded-lg bg-[#10131b] border border-[#2d2e3b] hover:border-gray-500 hover:bg-gray-800 text-sm gap-3 transition-colors relative disabled:opacity-50"
    >
      <span className="material-symbols-outlined text-2xl text-gray-300">{icon}</span>
      <span className="font-medium text-gray-300">{label}</span>
      {shortcutHint && <span className="absolute top-2 right-3 text-xs text-gray-500 font-mono">{shortcutHint}</span>}
    </button>
  );
}

function SaveIndicator({ state }: { state: "saved" | "saving" | "offline" }) {
  if (state !== "offline") return null;
  return (
    <span className="flex items-center gap-1.5 text-xs text-amber-400 bg-amber-950/40 border border-amber-500/30 px-2.5 py-1 rounded-md">
      <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
      Offline — reconnecting…
    </span>
  );
}

function HandRaisePanel({
  queue,
  onResolve,
  onAction,
  onPick,
  onDelete,
  enabled,
}: {
  queue: HandRaiseQueueItem[];
  onResolve: (id: string) => void;
  onAction?: (id: string, action: "approve" | "reject" | "clear") => void;
  onPick?: (item: HandRaiseQueueItem) => void;
  onDelete?: (id: string) => void;
  enabled: boolean;
}) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      {!enabled && (
        <p className="text-xs text-gray-500 bg-[#10131b] border border-[#2d2e3b] rounded-lg px-3 py-2 mb-3">
          Questions are turned off — students can&apos;t raise their hand right now. Turn it back on in Class
          Settings → Chat &amp; Poll controls.
        </p>
      )}
      {queue.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 text-center p-4">
          <span className="material-symbols-outlined text-3xl text-gray-600 mb-2">front_hand</span>
          <p className="text-sm text-gray-400 font-medium">No raised hands</p>
          <p className="text-xs text-gray-600 mt-1">Student requests to speak will appear here in real-time.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {queue.map((h, i) => {
            const isApproved = h.status === "APPROVED";
            const reqIcon =
              h.requestType === "VIDEO" ? "videocam" : h.requestType === "AUDIO" ? "mic" : "chat";
            const reqLabel =
              h.requestType === "VIDEO" ? "Video + Mic" : h.requestType === "AUDIO" ? "Mic Only" : "Chat Doubt";

            return (
              <li
                key={h.id}
                className={`flex flex-col bg-[#10131b] border rounded-xl p-3 gap-2 transition ${
                  isApproved ? "border-emerald-500/50 bg-emerald-950/10" : "border-[#2d2e3b]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] font-mono font-bold text-blue-400 bg-blue-950/60 border border-blue-800/40 px-1.5 py-0.5 rounded">
                      #{i + 1}
                    </span>
                    <span className="text-sm font-semibold text-gray-100 truncate">{h.studentName}</span>
                  </div>

                  <span
                    className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      h.requestType === "VIDEO"
                        ? "bg-blue-950/60 border-blue-700/50 text-blue-300"
                        : h.requestType === "AUDIO"
                        ? "bg-blue-950/60 border-blue-700/50 text-blue-300"
                        : "bg-slate-800 border-slate-700 text-slate-300"
                    }`}
                  >
                    <span className="material-symbols-outlined text-xs">{reqIcon}</span>
                    {reqLabel}
                  </span>
                </div>

                {h.imageUrl && (() => {
                  let imgUrl = h.imageUrl;
                  let note = "";
                  if (h.imageUrl.startsWith("{")) {
                    try {
                      const p = JSON.parse(h.imageUrl);
                      imgUrl = p.url || h.imageUrl;
                      note = (p.note || "").trim();
                    } catch {
                      // plain
                    }
                  }
                  return (
                    <div className="space-y-1.5">
                      {note && (
                        <p className="text-xs text-slate-300 bg-slate-900/90 p-2 rounded-lg border border-slate-800 leading-relaxed font-medium">
                          &ldquo;{note}&rdquo;
                        </p>
                      )}
                      {imgUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imgUrl}
                          alt={`Doubt photo from ${h.studentName}`}
                          className="w-full max-h-44 object-cover rounded-lg border border-[#2d2e3b]"
                        />
                      )}
                    </div>
                  );
                })()}

                <div className="flex items-center justify-between pt-1 border-t border-[#1e202e]">
                  <span className="text-[10px] text-gray-500">
                    {isApproved ? (
                      <span className="text-emerald-400 font-medium flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                        Speaking Permission Active
                      </span>
                    ) : h.imageUrl ? (
                      "Photographed doubt"
                    ) : (
                      "Waiting for approval"
                    )}
                  </span>

                  {h.imageUrl ? (
                    <div className="flex items-center gap-1.5">
                      {onPick && (
                        <button
                          type="button"
                          onClick={() => onPick(h)}
                          className="flex items-center gap-1 text-xs font-bold text-blue-300 bg-blue-950/60 hover:bg-blue-900/80 border border-blue-700/60 px-2.5 py-1 rounded-lg transition active:scale-95"
                          title="Bring this doubt onto a new slide"
                        >
                          <span className="material-symbols-outlined text-xs">add_photo_alternate</span>
                          Pick
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => (onDelete ? onDelete(h.id) : onResolve(h.id))}
                        className="flex items-center gap-1 text-xs font-medium text-rose-300 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/40 px-2.5 py-1 rounded-lg transition"
                        title="Delete this doubt"
                      >
                        <span className="material-symbols-outlined text-xs">delete</span>
                        Delete
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      {!isApproved && onAction && (
                        <button
                          type="button"
                          onClick={() => onAction(h.id, "approve")}
                          className="flex items-center gap-1 text-xs font-bold text-emerald-300 bg-emerald-950/60 hover:bg-emerald-900/80 border border-emerald-700/60 px-2.5 py-1 rounded-lg transition active:scale-95"
                          title="Allow student to speak"
                        >
                          <span className="material-symbols-outlined text-xs">check</span>
                          Approve
                        </button>
                      )}

                      {!isApproved && onAction && (
                        <button
                          type="button"
                          onClick={() => onAction(h.id, "reject")}
                          className="flex items-center gap-1 text-xs font-medium text-rose-300 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/40 px-2 py-1 rounded-lg transition"
                          title="Decline request"
                        >
                          <span className="material-symbols-outlined text-xs">close</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => (onAction ? onAction(h.id, "clear") : onResolve(h.id))}
                        className="text-xs text-gray-400 hover:text-white px-2 py-1 rounded hover:bg-gray-800 transition"
                        title={isApproved ? "Revoke speaking permission" : "Dismiss"}
                      >
                        {isApproved ? "End Turn" : "Clear"}
                      </button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}


function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div>
        <p className="text-sm font-medium text-gray-200">{label}</p>
        <p className="text-xs text-gray-500 mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={onChange}
        className={`w-11 h-6 rounded-full relative transition-colors shrink-0 disabled:opacity-50 ${
          checked ? "bg-blue-600" : "bg-gray-700"
        }`}
      >
        <span
          className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
            checked ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

function SettingsModal({
  activeTab,
  setActiveTab,
  onClose,
  wbSession,
  onToggleChat,
  onToggleHandRaise,
  togglingChat,
  togglingHandRaise,
  settingsPortalRef,
}: {
  activeTab: SettingsTab;
  setActiveTab: (t: SettingsTab) => void;
  onClose: () => void;
  wbSession: WhiteboardSession;
  onToggleChat: () => void;
  onToggleHandRaise: () => void;
  togglingChat: boolean;
  togglingHandRaise: boolean;
  settingsPortalRef: React.RefObject<HTMLDivElement>;
}) {
  const TABS: { id: SettingsTab; label: string }[] = [
    { id: "chatpoll", label: "Chat & Poll controls" },
    { id: "audio", label: "Audio & Video" },
    { id: "shortcuts", label: "Shortcuts" },
    { id: "broadcast", label: "YouTube Live Broadcast" },
  ];

  const [ytLink, setYtLink] = useState("");
  const [ytSaving, setYtSaving] = useState(false);
  const [ytMessage, setYtMessage] = useState<string | null>(null);

  async function handleSaveYouTubeBroadcast() {
    if (!ytLink.trim()) return;
    setYtSaving(true);
    setYtMessage(null);
    try {
      const res = await fetch(`/api/team/live-class/${wbSession.id}/broadcast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          youtubeVideoId: ytLink.trim(),
          videoTransport: "YOUTUBE",
          livePhase: "LIVE",
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setYtMessage("YouTube stream configured & set to LIVE!");
      } else {
        setYtMessage(data.error || "Failed to update broadcast.");
      }
    } catch {
      setYtMessage("Network error saving broadcast.");
    } finally {
      setYtSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
      <div className="bg-[#1a1b23] w-full max-w-3xl rounded-xl shadow-2xl flex flex-col md:flex-row overflow-hidden border border-[#2d2e3b] h-[500px] max-h-[90vh]">
        <div className="w-full md:w-1/3 bg-[#1e1f2b] p-6 border-r border-[#2d2e3b] flex flex-col shrink-0">
          <div className="flex items-center gap-3 mb-8">
            <button type="button" onClick={onClose} className="text-gray-400 hover:text-white">
              <span className="material-symbols-outlined text-xl">close</span>
            </button>
            <h2 className="text-lg font-semibold">Class Settings</h2>
          </div>
          <nav className="space-y-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`w-full text-left px-4 py-2.5 rounded-lg text-sm font-medium transition ${
                  activeTab === t.id
                    ? "bg-blue-900/20 text-blue-400 border border-blue-800/50"
                    : "text-gray-400 hover:bg-gray-800 hover:text-white border border-transparent"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
        <div className="w-full md:w-2/3 p-8 overflow-y-auto">
          {activeTab === "audio" && (
            <div>
              <h3 className="text-base font-semibold mb-1">Audio &amp; Video</h3>
              <p className="text-xs text-gray-400 mb-4">
                Choose your preferred microphone and camera — changes apply live to the class.
              </p>
              <div ref={settingsPortalRef} className="space-y-6 max-w-xs" />
            </div>
          )}
          {activeTab === "chatpoll" && (
            <div>
              <h3 className="text-base font-semibold mb-1">Chat &amp; Poll controls</h3>
              <p className="text-xs text-gray-400 mb-4">
                Turn features on or off for students. You can always send messages and see raised hands as the
                teacher, regardless of these switches.
              </p>
              <div className="divide-y divide-[#2d2e3b]">
                <ToggleRow
                  label="Student chat"
                  description="Let students send messages in the Messages tab."
                  checked={wbSession.chatEnabled}
                  onChange={onToggleChat}
                  disabled={togglingChat}
                />
                <ToggleRow
                  label="Questions (hand raise)"
                  description="Let students raise their hand to ask a question."
                  checked={wbSession.handRaiseEnabled}
                  onChange={onToggleHandRaise}
                  disabled={togglingHandRaise}
                />
              </div>
            </div>
          )}
          {activeTab === "broadcast" && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold mb-1">YouTube Live Broadcast</h3>
                <p className="text-xs text-gray-400 mb-3">
                  Broadcast this class to students via an Unlisted YouTube live stream. Students will watch the stream embedded directly in the Atomic OPS classroom with synchronized chat &amp; polls.
                </p>
              </div>

              <div className="space-y-2 bg-[#12131a] p-4 rounded-xl border border-[#2d2e3b]">
                <label className="text-xs font-semibold text-gray-300 block">
                  YouTube Video / Live Stream ID or URL
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="https://youtube.com/live/... or Video ID"
                    value={ytLink}
                    onChange={(e) => setYtLink(e.target.value)}
                    className="flex-1 bg-[#1e1f2b] border border-[#2d2e3b] rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    disabled={ytSaving || !ytLink.trim()}
                    onClick={handleSaveYouTubeBroadcast}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors"
                  >
                    {ytSaving ? "Saving..." : "Go Live on YouTube"}
                  </button>
                </div>
                {ytMessage && (
                  <p className="text-xs text-blue-400 mt-1">{ytMessage}</p>
                )}
              </div>

              <div className="text-xs text-gray-400 space-y-1 bg-[#10131b]/60 p-3 rounded-lg border border-[#2d2e3b]/50">
                <p className="font-semibold text-gray-300">Streaming Instructions:</p>
                <p>1. In YouTube Studio, create a new stream set to <strong>Unlisted</strong>.</p>
                <p>2. Paste your live stream URL or video ID above and click <strong>Go Live on YouTube</strong>.</p>
                <p>3. Start streaming from OBS or your encoder. Students will see the live video stream instantly.</p>
              </div>
            </div>
          )}
          {activeTab === "shortcuts" && (
            <div>
              <h3 className="text-base font-semibold mb-3">Keyboard shortcuts</h3>
              <div className="space-y-2">
                {SHORTCUTS.map((s) => (
                  <div key={s.combo} className="flex items-center justify-between text-sm">
                    <span className="text-gray-400">{s.label}</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[#10131b] border border-[#2d2e3b] text-[10px] font-mono text-gray-300">
                      {s.combo}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const OFFICIAL_THEMES: {
  id: SlideTheme;
  label: string;
  preview: React.CSSProperties;
  isOfficial?: boolean;
}[] = [
  {
    id: "atomic_white",
    label: "Atomic Pathshala (White)",
    preview: {
      backgroundColor: "#ffffff",
      backgroundImage: "linear-gradient(to bottom, #fff7ed 0px, #fff7ed 12px, #ea580c 12px, #ea580c 14px, transparent 14px)",
    },
    isOfficial: true,
  },
  {
    id: "atomic_dark",
    label: "Atomic Pathshala (Dark)",
    preview: {
      backgroundColor: "#0d0f17",
      backgroundImage: "linear-gradient(to bottom, #1e293b 0px, #1e293b 12px, #ea580c 12px, #ea580c 14px, transparent 14px)",
    },
    isOfficial: true,
  },
  {
    id: "atomic_ruled",
    label: "Atomic Pathshala (Ruled)",
    preview: {
      backgroundColor: "#ffffff",
      backgroundImage:
        "linear-gradient(to bottom, #fff7ed 0px, #fff7ed 12px, #ea580c 12px, #ea580c 14px, transparent 14px), repeating-linear-gradient(to bottom, transparent, transparent 10px, #e2e8f0 10px, #e2e8f0 11px)",
    },
    isOfficial: true,
  },
];

const STANDARD_THEMES: {
  id: SlideTheme;
  label: string;
  preview: React.CSSProperties;
  overlay?: boolean;
}[] = [
  {
    id: "grid",
    label: "Math Grid",
    preview: {
      backgroundColor: "#ffffff",
      backgroundImage:
        "linear-gradient(#9ca3af 1px, transparent 1px), linear-gradient(90deg, #9ca3af 1px, transparent 1px)",
      backgroundSize: "12px 12px",
    },
  },
  { id: "dark", label: "Deep Slate Dark", preview: { backgroundColor: "#1a1b23" } },
  { id: "light", label: "Pure White", preview: { backgroundColor: "#ffffff" } },
  {
    id: "coordinate",
    label: "Coordinate Plane (XY)",
    preview: {
      backgroundColor: "#ffffff",
      backgroundImage:
        "linear-gradient(#d1d5db 1px, transparent 1px), linear-gradient(90deg, #d1d5db 1px, transparent 1px)",
      backgroundSize: "12px 12px",
      backgroundPosition: "center center",
    },
    overlay: true,
  },
  {
    id: "ruled",
    label: "Notebook Ruled",
    preview: {
      backgroundColor: "#ffffff",
      backgroundImage: "repeating-linear-gradient(to bottom, transparent, transparent 10px, #e2e8f0 10px, #e2e8f0 11px)",
    },
  },
];

function ThemeModal({
  current,
  onSelect,
  onClose,
}: {
  current: string | undefined;
  onSelect: (t: SlideTheme) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
      <div className="bg-[#12131c] w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-[#2d2e3b] max-h-[90vh] text-white">
        {/* Header (Screenshot 4) */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#252836] bg-[#171924]">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-amber-500 text-xl">palette</span>
            <div>
              <h2 className="text-sm font-bold text-gray-100">Choose Slide Theme</h2>
              <p className="text-[11px] text-gray-400">
                Select Atomic Pathshala official branded background or standard template
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-[#252836] transition"
          >
            <span className="material-symbols-outlined text-base">close</span>
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto flex-1">
          {/* Section 1: Official Atomic Pathshala Templates (Screenshot 4) */}
          <div className="space-y-3">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
              <span className="material-symbols-outlined text-sm">school</span>
              OFFICIAL ATOMIC PATHSHALA TEMPLATES
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {OFFICIAL_THEMES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelect(p.id);
                    onClose();
                  }}
                  className={`flex flex-col text-left rounded-2xl border p-2.5 transition gap-2 group ${
                    current === p.id
                      ? "border-orange-500 ring-2 ring-orange-500/30 bg-orange-950/10"
                      : "border-[#252836] hover:border-orange-500/60 bg-[#161724]"
                  }`}
                >
                  <div
                    className="w-full aspect-video rounded-xl shadow-inner relative overflow-hidden border border-black/20"
                    style={p.preview}
                  >
                    <div className="absolute top-1 left-1.5 flex items-center gap-1">
                      <span className="text-[8px] font-black text-orange-600 bg-orange-100 px-1 rounded">A</span>
                    </div>
                    <div className="absolute top-1 right-1.5 text-[7px] font-black text-slate-700">
                      ATOMIC
                    </div>
                  </div>
                  <span className="text-xs font-bold text-gray-200 group-hover:text-orange-400 transition">
                    {p.label}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Section 2: Standard Classroom Themes (Screenshot 4) */}
          <div className="space-y-3">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
              <span className="material-symbols-outlined text-sm">grid_view</span>
              STANDARD CLASSROOM THEMES
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {STANDARD_THEMES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelect(p.id);
                    onClose();
                  }}
                  className={`flex flex-col text-left rounded-2xl border p-2.5 transition gap-2 group ${
                    current === p.id
                      ? "border-blue-500 ring-2 ring-blue-500/30 bg-blue-950/10"
                      : "border-[#252836] hover:border-blue-500/60 bg-[#161724]"
                  }`}
                >
                  <div
                    className="w-full aspect-video rounded-xl shadow-inner relative overflow-hidden border border-black/20"
                    style={p.preview}
                  >
                    {p.overlay && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="w-full h-[1.5px] bg-blue-500/60" />
                        <div className="absolute h-full w-[1.5px] bg-blue-500/60" />
                      </div>
                    )}
                  </div>
                  <span className="text-xs font-semibold text-gray-200 group-hover:text-blue-400 transition truncate">
                    {p.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PollModal({
  onClose,
  sessionId,
  activeQuiz,
  quizMetrics,
  form,
  setForm,
  error,
  launching,
  onLaunch,
  onReveal,
  onClose2,
  pollModalTab,
  setPollModalTab,
  pollType,
  setPollType,
  onLeaderboardPublished,
}: {
  onLeaderboardPublished?: (leaderboard: PublishedLeaderboard) => void;
  onClose: () => void;
  sessionId?: string;
  activeQuiz: ActiveQuiz | null;
  quizMetrics: QuizMetricsView | null;
  form: {
    isQuickQuiz: boolean;
    questionText: string;
    options: string[];
    correctOption: string;
    timeLimitSec: number;
  };
  setForm: (
    updater: (prev: {
      isQuickQuiz: boolean;
      questionText: string;
      options: string[];
      correctOption: string;
      timeLimitSec: number;
    }) => typeof form
  ) => void;
  error: string | null;
  launching: boolean;
  onLaunch: () => void;
  onReveal: (chosenCorrectOption?: string) => void;
  onClose2: () => void;
  pollModalTab: "quiz" | "ranks";
  setPollModalTab: (t: "quiz" | "ranks") => void;
  pollType: "mcq4" | "yesno";
  setPollType: (t: "mcq4" | "yesno") => void;
}) {
  const [leaderboardScope, setLeaderboardScope] = useState<"session" | "chapter">("session");
  const [leaderboardData, setLeaderboardData] = useState<{
    rankings: Array<{
      studentId: string;
      name: string;
      photoUrl: string | null;
      totalAttempted: number;
      correctCount: number;
      accuracyPct: number;
      avgResponseTimeMs: number;
      rank: number;
      source?: "APP" | "YOUTUBE";
    }>;
    stats: {
      totalParticipants: number;
      totalPolls: number;
      averageAccuracy: number;
    };
  } | null>(null);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [publishingLeaderboard, setPublishingLeaderboard] = useState(false);
  const [publishSuccessMessage, setPublishSuccessMessage] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const handlePublishLeaderboard = async () => {
    if (!sessionId) return;
    setPublishingLeaderboard(true);
    setPublishSuccessMessage(null);
    setPublishError(null);
    try {
      const res = await fetch(`/api/whiteboard/sessions/${sessionId}/quiz/leaderboard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: leaderboardScope, durationSec: 30 }),
      });
      const json = await res.json();
      if (json.success) {
        if (isPublishedLeaderboard(json.data)) onLeaderboardPublished?.(json.data);
        setPublishSuccessMessage("Leaderboard published to students (30s)!");
        setTimeout(() => setPublishSuccessMessage(null), 6000);
      } else {
        setPublishError(json.error || "Could not publish the leaderboard.");
      }
    } catch (err) {
      console.error("Leaderboard publish failed:", err);
      setPublishError("Could not publish the leaderboard — check the connection.");
    } finally {
      setPublishingLeaderboard(false);
    }
  };

  useEffect(() => {
    if (pollModalTab === "ranks" && sessionId) {
      setLeaderboardLoading(true);
      fetch(`/api/whiteboard/sessions/${sessionId}/quiz/leaderboard?scope=${leaderboardScope}`)
        .then((res) => res.json())
        .then((json) => {
          if (json.success && json.data) {
            setLeaderboardData(json.data);
          }
        })
        .catch((err) => console.error("Leaderboard load error:", err))
        .finally(() => setLeaderboardLoading(false));
    }
  }, [pollModalTab, sessionId, leaderboardScope, activeQuiz?.status]);

  return (
    <div className="fixed z-50 bottom-20 right-3 lg:right-[calc(var(--live-panel-w)+0.75rem)] pointer-events-none">
      <div className="pointer-events-auto bg-[#12131c]/95 backdrop-blur-md w-[17rem] rounded-2xl shadow-2xl border border-[#2d2e3b] flex flex-col max-h-[min(60vh,30rem)] text-white overflow-hidden text-[13px]">
        {/* Header (Screenshot 1) */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#252836] bg-[#171924]">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-blue-500 text-lg">equalizer</span>
            <h2 className="text-sm font-bold text-gray-100">Poll / Quiz</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={publishingLeaderboard}
              onClick={handlePublishLeaderboard}
              className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold transition disabled:opacity-50 cursor-pointer"
              title="Show the leaderboard to the whole class (30 s)"
            >
              <span className="material-symbols-outlined text-sm">military_tech</span>
              {publishingLeaderboard ? "Publishing…" : "Publish Leaderboard"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded text-gray-400 hover:text-white hover:bg-[#252836] transition"
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>
        </div>

        {publishError && (
          <p className="mx-3 mt-3 text-[11px] text-amber-300 bg-amber-950/40 border border-amber-900/50 rounded-lg px-2.5 py-1.5">{publishError}</p>
        )}

        {/* Top Switcher Tabs: Live Quiz vs Leaderboard */}
        <div className="p-3 pb-0">
          <div className="grid grid-cols-2 gap-1 bg-[#10111a] p-1 rounded-xl border border-[#242634]">
            <button
              type="button"
              onClick={() => setPollModalTab("quiz")}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition ${
                pollModalTab === "quiz"
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                  : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <span className="material-symbols-outlined text-base">quiz</span>
              Live Quiz
            </button>
            <button
              type="button"
              onClick={() => setPollModalTab("ranks")}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition ${
                pollModalTab === "ranks"
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                  : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <span className="material-symbols-outlined text-base">military_tech</span>
              Leaderboard
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          {pollModalTab === "quiz" ? (
            <QuizPanel
              activeQuiz={activeQuiz}
              quizMetrics={quizMetrics}
              form={form}
              setForm={setForm}
              error={error}
              launching={launching}
              onLaunch={onLaunch}
              onReveal={onReveal}
              onClose={onClose2}
              pollType={pollType}
              setPollType={setPollType}
            />
          ) : (
            <div className="space-y-3">
              {/* Leaderboard Scope Switcher (Session vs Full Chapter) */}
              <div className="flex items-center justify-between gap-1 bg-[#10111a] p-1 rounded-xl border border-[#242634]">
                <button
                  type="button"
                  onClick={() => setLeaderboardScope("session")}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold transition ${
                    leaderboardScope === "session"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-gray-400 hover:text-gray-200"
                  }`}
                >
                  This Class Session
                </button>
                <button
                  type="button"
                  onClick={() => setLeaderboardScope("chapter")}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold transition ${
                    leaderboardScope === "chapter"
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-gray-400 hover:text-gray-200"
                  }`}
                >
                  Full Chapter
                </button>
              </div>

              {/* Stats Summary Strip */}
              {leaderboardData && (
                <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-[#171924] border border-[#2d2e3b] text-gray-300">
                  <span>{leaderboardData.stats.totalParticipants} Participants</span>
                  <span>{leaderboardData.stats.totalPolls} Polls</span>
                  <span className="text-emerald-400 font-bold">{leaderboardData.stats.averageAccuracy}% Avg Accuracy</span>
                </div>
              )}

              {leaderboardLoading ? (
                <div className="py-12 text-center text-xs text-gray-400">
                  <span className="material-symbols-outlined animate-spin text-xl text-blue-400 mb-2 block">
                    progress_activity
                  </span>
                  Loading real-time rankings…
                </div>
              ) : !leaderboardData?.rankings.length ? (
                <div className="py-10 text-center text-xs text-gray-400 space-y-1.5 bg-[#171924]/60 rounded-xl p-4 border border-[#2d2e3b]">
                  <span className="material-symbols-outlined text-2xl text-gray-500 block">leaderboard</span>
                  <p className="font-semibold text-gray-300">No poll responses recorded yet</p>
                  <p className="text-[11px] text-gray-500">
                    Launch a poll in the Live Quiz tab and have students submit answers to populate the leaderboard.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                  {leaderboardData.rankings.map((student) => {
                    const isTop3 = student.rank <= 3;
                    const badgeColor =
                      student.rank === 1
                        ? "bg-amber-500/20 text-amber-300 border-amber-400/40"
                        : student.rank === 2
                        ? "bg-slate-400/20 text-slate-200 border-slate-300/40"
                        : student.rank === 3
                        ? "bg-amber-800/30 text-amber-500 border-amber-700/40"
                        : "bg-gray-800 text-gray-400 border-gray-700";

                    return (
                      <div
                        key={student.studentId}
                        className={`flex items-center justify-between p-2.5 rounded-xl border transition ${
                          student.rank === 1
                            ? "bg-gradient-to-r from-amber-500/10 to-[#171924] border-amber-500/30"
                            : "bg-[#171924] border-[#2d2e3b]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-6 h-6 rounded-full text-xs font-black font-mono flex items-center justify-center shrink-0 border ${badgeColor}`}
                          >
                            {student.rank}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-200 truncate flex items-center gap-1.5">
                              <span className="truncate">{student.name}</span>
                              {student.source === "YOUTUBE" && <YouTubeBadge />}
                            </p>
                            <p className="text-[10px] text-gray-400 font-mono">
                              {student.correctCount}/{student.totalAttempted} correct · {(student.avgResponseTimeMs / 1000).toFixed(1)}s avg
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-xs font-mono font-black text-emerald-400">
                            {student.accuracyPct}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Publish to Students Action */}
              {!leaderboardLoading && (
                <div className="pt-2 border-t border-[#252836] space-y-1.5">
                  <button
                    type="button"
                    disabled={publishingLeaderboard || !leaderboardData?.rankings.length}
                    onClick={handlePublishLeaderboard}
                    className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs shadow-lg transition flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-sm">campaign</span>
                    <span>
                      {publishingLeaderboard
                        ? "Publishing to Students..."
                        : publishSuccessMessage
                        ? publishSuccessMessage
                        : "Publish Leaderboard to Students (30s)"}
                    </span>
                  </button>
                  {publishSuccessMessage && (
                    <p className="text-[11px] text-emerald-400 text-center font-medium">
                      ✓ Students are now viewing this leaderboard with a 30s timer
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function QuizPanel({
  activeQuiz,
  quizMetrics,
  form,
  setForm,
  error,
  launching,
  onLaunch,
  onReveal,
  onClose,
  pollType,
  setPollType,
}: {
  activeQuiz: ActiveQuiz | null;
  quizMetrics: QuizMetricsView | null;
  form: {
    isQuickQuiz: boolean;
    questionText: string;
    options: string[];
    correctOption: string;
    timeLimitSec: number;
  };
  setForm: (
    updater: (prev: {
      isQuickQuiz: boolean;
      questionText: string;
      options: string[];
      correctOption: string;
      timeLimitSec: number;
    }) => typeof form
  ) => void;
  error: string | null;
  launching: boolean;
  onLaunch: () => void;
  onReveal: (chosenCorrectOption?: string) => void;
  onClose: () => void;
  pollType: "mcq4" | "yesno";
  setPollType: (t: "mcq4" | "yesno") => void;
}) {
  const [selectedRevealOption, setSelectedRevealOption] = useState<string>(
    activeQuiz?.correctOption || form.correctOption || ""
  );

  useEffect(() => {
    if (activeQuiz?.correctOption) {
      setSelectedRevealOption(activeQuiz.correctOption);
    } else if (form.correctOption) {
      setSelectedRevealOption(form.correctOption);
    }
  }, [activeQuiz?.id, activeQuiz?.correctOption, form.correctOption]);

  if (activeQuiz && activeQuiz.status !== "CLOSED") {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold text-gray-200">
            {activeQuiz.questionText || "Live Quick Quiz (Board-Driven)"}
          </p>
          <span className="text-[10px] font-mono font-bold text-blue-400 bg-blue-950/60 px-2 py-0.5 rounded border border-blue-800">
            {activeQuiz.status}
          </span>
        </div>

        {/* Option selection bar while active before reveal */}
        {activeQuiz.status === "ACTIVE" && (
          <div className="bg-[#10111a] border border-[#2d2e3b] p-2.5 rounded-xl space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-gray-300">
              <span className="flex items-center gap-1">
                <span className="material-symbols-outlined text-xs text-amber-400">check_circle</span>
                SET CORRECT ANSWER FOR REVEAL:
              </span>
              <span className="text-slate-200 font-mono font-bold">{selectedRevealOption ? `Option ${selectedRevealOption}` : "Pick one"}</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {activeQuiz.options.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => setSelectedRevealOption(o.key)}
                  className={`py-1.5 rounded-lg text-xs font-bold font-mono transition border ${
                    selectedRevealOption === o.key
                      ? "bg-slate-600 text-white border-slate-300"
                      : "bg-[#171924] text-gray-300 border-[#2b2d3c] hover:border-slate-400"
                  }`}
                >
                  {o.key}
                </button>
              ))}
            </div>
          </div>
        )}

        <ul className="space-y-2">
          {activeQuiz.options.map((o) => {
            const count = quizMetrics?.counts[o.key] ?? 0;
            const total = quizMetrics?.totalResponses ?? 0;
            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
            const isRevealed = activeQuiz.status === "REVEALED";
            const isCorrect = isRevealed && activeQuiz.correctOption === o.key;

            return (
              <li
                key={o.key}
                className={`relative overflow-hidden rounded-xl border transition ${
                  isCorrect
                    ? "border-emerald-500/80 bg-[#10111a] ring-1 ring-emerald-500/50"
                    : "border-[#2d2e3b] bg-[#10111a]"
                }`}
              >
                <div
                  className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                    isCorrect
                      ? "bg-emerald-500/25"
                      : "bg-blue-500/15"
                  }`}
                  style={{ width: `${pct}%` }}
                />
                <div className="relative flex items-center justify-between px-3.5 py-2.5 text-xs">
                  <span className={`font-semibold flex items-center gap-1.5 ${isCorrect ? "text-emerald-400" : "text-gray-200"}`}>
                    <span
                      className={`inline-block w-5 h-5 rounded-md text-center leading-5 font-mono ${
                        isCorrect ? "bg-emerald-600 text-white font-bold" : "bg-white/10"
                      }`}
                    >
                      {o.key}
                    </span>
                    <span>{o.label}</span>
                    {isCorrect && (
                      <span className="text-[10px] text-emerald-400 font-bold ml-1">✓ Correct</span>
                    )}
                  </span>
                  <span className="font-mono text-gray-400">
                    {count} {total > 0 ? `(${pct}%)` : ""}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>

        <p className="text-[11px] text-gray-400 text-center">
          {quizMetrics?.totalResponses ?? 0} response{(quizMetrics?.totalResponses ?? 0) === 1 ? "" : "s"} collected
          {(quizMetrics?.youtubeResponses ?? 0) > 0 && (
            <span className="text-red-400"> · {quizMetrics?.youtubeResponses} from YouTube chat</span>
          )}
        </p>

        {activeQuiz.status === "ACTIVE" ? (
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => onReveal(selectedRevealOption)}
              disabled={!selectedRevealOption}
              className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white py-2.5 rounded-xl text-xs font-bold transition"
            >
              {selectedRevealOption ? `Reveal Answer (${selectedRevealOption})` : "Pick the answer to reveal"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 bg-[#202230] hover:bg-[#2c2f42] text-gray-300 hover:text-white rounded-xl text-xs font-semibold transition"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="text-center pt-1">
            <p className="text-xs text-emerald-400 font-bold mb-2">Answer revealed to class. Closing automatically…</p>
            <button
              type="button"
              onClick={onClose}
              className="w-full bg-blue-600 hover:bg-blue-500 text-white py-2 rounded-xl text-xs font-bold transition"
            >
              Next Quiz →
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-xs text-rose-400 font-semibold bg-rose-950/40 p-2.5 rounded-xl border border-rose-900/50">{error}</p>}

      

      {/* Timer dropdown (Screenshot 1) */}
      <div className="flex items-center justify-between pt-1">
        <span className="text-xs text-gray-300 font-medium">Timer:</span>
        <select
          value={form.timeLimitSec}
          onChange={(e) => setForm((f) => ({ ...f, timeLimitSec: Number(e.target.value) }))}
          className="bg-[#10111a] border border-[#2d2e3b] rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-blue-500 font-mono font-bold cursor-pointer"
        >
          <option value={15}>15s</option>
          <option value={30}>30s</option>
          <option value={45}>45s</option>
          <option value={60}>60s</option>
          <option value={90}>90s</option>
          <option value={120}>120s</option>
        </select>
      </div>

      {/* Primary Action Button (Screenshot 1) */}
      <button
        type="button"
        disabled={launching}
        onClick={onLaunch}
        className="w-full bg-blue-600 hover:bg-blue-500 active:scale-98 text-white py-3 rounded-xl text-xs font-bold shadow-lg shadow-blue-600/30 transition disabled:opacity-60"
      >
        {launching
          ? "Launching…"
          : `Launch ${pollType === "mcq4" ? "4-Option Quiz" : "YES / NO Poll"}`}
      </button>
    </div>
  );
}

/** Isolated 1-second clock so the 7,600-line TeacherLiveClassRoom does not re-render every second. */
function ClassHeaderClock({
  isClassLive,
  youtubeGateActive,
  actualStartedAtMs,
  scheduledStartMs,
  serverTimeOffsetRef,
}: {
  isClassLive: boolean;
  youtubeGateActive: boolean;
  actualStartedAtMs: number | null;
  scheduledStartMs: number;
  serverTimeOffsetRef: React.MutableRefObject<number>;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverTimeOffsetRef.current);
  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now() + serverTimeOffsetRef.current);
    }, 1000);
    return () => clearInterval(id);
  }, [serverTimeOffsetRef]);

  const elapsedSeconds = actualStartedAtMs ? Math.max(0, Math.floor((nowMs - actualStartedAtMs) / 1000)) : 0;
  const secondsUntilStart = scheduledStartMs > 0 ? Math.floor((scheduledStartMs - nowMs) / 1000) : 0;

  return (
    <span className="tabular-nums font-mono">
      {isClassLive
        ? youtubeGateActive
          ? "CONNECTING"
          : formatHms(elapsedSeconds)
        : secondsUntilStart > 0
        ? formatHms(secondsUntilStart)
        : "READY"}
    </span>
  );
}
