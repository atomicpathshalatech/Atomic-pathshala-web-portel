"use client";

import { useDeviceOrientationClass } from "@/lib/ui/use-device-orientation";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useBackNavigation, useBlockBrowserBack } from "@/lib/navigation/useBackNavigation";
import { registerBackGuard } from "@/lib/navigation/back-guards";
import { getPusherClient } from "@/lib/realtime/pusher-client";
import { sessionChannel, WB_EVENTS } from "@/lib/realtime/events";
import { STUDENT_HEARTBEAT_MS } from "@/lib/whiteboard/constants";
import { CanvasEngine, type StrokeObject } from "@/lib/canvas/canvas-engine";
import { MessagesPanel } from "@/components/live-class/MessagesPanel";
import { YouTubeLivePlayer } from "@/components/live-class/YouTubeLivePlayer";
import { LeaderboardPopup, isPublishedLeaderboard, type PublishedLeaderboard } from "./LeaderboardPopup";
import { VideoPollOverlay, type VideoPollData } from "@/components/live-class/VideoPollOverlay";
import {
  startFloatingPollSession,
  checkOverlayPermission,
  requestOverlayPermission,
  showNativeFloatingPoll,
  updateNativeFloatingPollResults,
  dismissNativeFloatingPoll,
  stopNativeFloatingPollService,
} from "@/lib/platform/floating-poll";
import { isAndroid, isNativeApp } from "@/lib/platform";
import { VideoStrip } from "@/components/live-class/VideoStrip";
import { RecordingPlayer } from "@/components/live-class/RecordingPlayer";
import { StudentPostClassFeedback } from "@/components/live-class/StudentPostClassFeedback";
import {
  playPollAlert,
  playPollRevealChime,
  playCallIncomingRingtone,
} from "@/lib/live-class/live-sound-effects";


type QuizOption = { key: string; label: string };
type LiveQuiz = {
  id: string;
  questionText: string | null;
  isQuickQuiz: boolean;
  options: QuizOption[];
  timeLimitSec: number;
  status: "ACTIVE" | "REVEALED" | "CLOSED";
  startedAt: string;
  correctOption?: string | null;
};

interface WhiteboardSessionData {
  id: string;
  title: string;
  status: "ACTIVE" | "ENDED";
  livePhase: "SCHEDULED" | "PREPARING" | "LIVE" | "ENDED" | string;
  videoTransport?: "LIVEKIT" | "YOUTUBE" | "BOTH";
  youtubeVideoId?: string | null;
  presentationUrl?: string | null;
  presentationName?: string | null;
  presentationType?: string | null;
  classroomTheme?: "LIGHT" | "DARK" | string;
  cameraShape?: "SQUARE" | "CIRCULAR" | string;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  actualStartedAt?: string | null;
  totalExtendedMinutes?: number;
  chatEnabled?: boolean;
}

// Diameter (px) of the floating teacher-camera bubble shown when the
// teacher's Material & Setup camera shape is Circular — see floatCamPos
// in StudentLiveClassRoom.
const FLOAT_CAM_SIZE = 128;

/** base ± spread ms — spreads 500 students' fallback polls instead of synchronising them. */
function jitter(baseMs: number, spreadMs: number) {
  return baseMs - spreadMs + Math.round(Math.random() * 2 * spreadMs);
}

function isBackgroundImageUrl(background: string | null | undefined): background is string {
  if (typeof background !== "string" || !background.trim()) return false;
  const bg = background.trim().toLowerCase();
  if (["blank", "light", "dark", "grid", "lines", "dots", "graph"].includes(bg)) {
    return false;
  }
  return (
    bg.startsWith("http://") ||
    bg.startsWith("https://") ||
    bg.startsWith("/") ||
    bg.startsWith("data:image/") ||
    bg.startsWith("blob:")
  );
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

export type WhiteboardMirrorHandle = {
  // Laser pointer is local-only in the canvas engine (never persisted/
  // autosaved), so it needs an escape hatch straight to this mirror's own
  // engine instance rather than flowing through boardObjects/setState like
  // every other stroke — see the Pusher LASER_POINTER binding below.
  setRemoteLaserActive: (points: { x: number; y: number }[]) => void;
  pushRemoteLaserStroke: (points: { x: number; y: number }[]) => void;
};

const StudentWhiteboardMirror = forwardRef<WhiteboardMirrorHandle, {
  boardBackground: string;
  boardEmpty: boolean;
  isLive: boolean;
  objects: StrokeObject[];
}>(function StudentWhiteboardMirror({ boardBackground, boardEmpty, isLive, objects }, ref) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const [mirrorDim, setMirrorDim] = useState<{ width: number; height: number }>({ width: 960, height: 540 });

  useImperativeHandle(ref, () => ({
    setRemoteLaserActive: (points) => engineRef.current?.setRemoteLaserActive(points),
    pushRemoteLaserStroke: (points) => engineRef.current?.pushRemoteLaserStroke(points),
  }), []);

  useEffect(() => {
    if (!containerRef.current) return;
    const compute = () => {
      const parent = containerRef.current?.parentElement;
      if (!parent) return;
      const { clientWidth, clientHeight } = parent;
      if (clientWidth <= 0 || clientHeight <= 0) return;
      const padW = 16;
      const padH = 16;
      const availW = Math.max(100, clientWidth - padW);
      const availH = Math.max(100, clientHeight - padH);
      let w = availW;
      let h = Math.round(w * (9 / 16));
      if (h > availH) {
        h = availH;
        w = Math.round(h * (16 / 9));
      }
      setMirrorDim({ width: w, height: h });
    };
    compute();
    const ro = new ResizeObserver(compute);
    if (containerRef.current.parentElement) {
      ro.observe(containerRef.current.parentElement);
    }
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!baseRef.current || !activeRef.current) return;
    const engine = new CanvasEngine(baseRef.current, activeRef.current, undefined, undefined, {
      readOnly: true,
    });
    engineRef.current = engine;
    engine.syncSize();
    engine.loadObjects(objects);

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastLoadedLenRef = useRef<number>(-1);
  const lastLoadedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.syncSize();
      const len = objects?.length ?? 0;
      const lastId = len > 0 ? objects[len - 1]?.id ?? null : null;
      if (len !== lastLoadedLenRef.current || lastId !== lastLoadedIdRef.current) {
        lastLoadedLenRef.current = len;
        lastLoadedIdRef.current = lastId;
        engineRef.current.loadObjects(objects);
      }
    }
  }, [mirrorDim, objects]);

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-xl border border-slate-800/60 shadow-2xl shrink-0 transition-all ${boardBackground === "dark" ? "bg-[#10131d]" : "bg-white"}`}
      style={{
        width: `${mirrorDim.width}px`,
        height: `${mirrorDim.height}px`,
      }}
    >
      {isBackgroundImageUrl(boardBackground) && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={boardBackground}
          alt=""
          className="absolute inset-0 w-full h-full object-contain pointer-events-none"
        />
      )}
      <canvas ref={baseRef} className="absolute inset-0 w-full h-full" />
      <canvas ref={activeRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      {/* Standby Watermark */}
      {boardEmpty && !isBackgroundImageUrl(boardBackground) && (
        <div className={`absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none text-center p-6 ${
          boardBackground === "dark"
            ? "bg-gradient-to-b from-transparent via-[#10131d]/40 to-[#10131d]/80 text-slate-300"
            : "bg-gradient-to-b from-transparent via-slate-100/40 to-slate-200/80 text-slate-700"
        }`}>
          <div className="w-12 h-12 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-500 flex items-center justify-center mb-1">
            <span className="material-symbols-outlined text-2xl">draw</span>
          </div>
          <p className="text-sm font-bold">Atomic Whiteboard Studio Connected</p>
          <p className="text-xs text-slate-500 max-w-md">
            {isLive
              ? "Teacher canvas is active. Slides, notes, and strokes appear here in real time."
              : "Waiting for teacher to start presentation. You are connected to the live studio canvas."}
          </p>
        </div>
      )}
    </div>
  );
});

/**
 * The one shared "people & engagement" panel — same two tabs (Live Chat,
 * Questions), same content, rendered under the teacher's camera dock on
 * both the desktop sidebar and the mobile bottom section, mirroring the
 * teacher room's own camera-on-top-tabs-below pattern. A live poll shows
 * as an inline card here instead of floating over the whiteboard/canvas —
 * it used to be a separate overlay drawer positioned outside this panel
 * entirely, which is what made it feel disconnected from "the class".
 * Doubt submission (previously a separate modal) is now the Questions
 * tab's own body, so raising a hand never leaves this screen either.
 */
function StudentEngagementPanel({
  wbSessionId,
  currentUserId,
  isThemeDark,
  activeTab,
  setActiveTab,
  quiz,
  quizError,
  mySelection,
  remainingSec,
  submitAnswer,
  submittingAnswer,
  quizDismissed,
  setQuizDismissed,
  handRaised,
  handRaiseBusy,
  participationType,
  onToggleHandRaise,
  onSubmitHandRaise,
  doubtImageInputRef,
  onDoubtImageSelected,
  uploadingDoubtImage,
  doubtImageError,
  pendingDoubtPreviewUrl,
  pendingDoubtNote,
  onNoteChange,
  onConfirmSendDoubt,
  onCancelPendingDoubt,
}: {
  wbSessionId?: string;
  currentUserId: string;
  isThemeDark: boolean;
  activeTab: "chat" | "questions";
  setActiveTab: (t: "chat" | "questions") => void;
  quiz: LiveQuiz | null;
  quizError: string | null;
  mySelection: string | null;
  remainingSec: number;
  submitAnswer: (optionKey: string) => void;
  submittingAnswer: boolean;
  quizDismissed: boolean;
  setQuizDismissed: (v: boolean) => void;
  handRaised: boolean;
  handRaiseBusy: boolean;
  participationType: "CHAT" | "AUDIO" | "VIDEO";
  onToggleHandRaise: () => void;
  onSubmitHandRaise: (type: "CHAT" | "AUDIO" | "VIDEO") => void;
  doubtImageInputRef: React.RefObject<HTMLInputElement>;
  onDoubtImageSelected: (e: React.ChangeEvent<HTMLInputElement>) => void;
  uploadingDoubtImage: boolean;
  doubtImageError: string | null;
  pendingDoubtPreviewUrl?: string | null;
  pendingDoubtNote?: string;
  onNoteChange?: (note: string) => void;
  onConfirmSendDoubt?: () => void;
  onCancelPendingDoubt?: () => void;
}) {
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* The live poll is NOT drawn here: the room has one poll layer (see the
          VideoPollOverlay at the end of StudentLiveClassRoom). A copy here put
          the same poll on screen twice. */}
      {/* Tab bar — exactly two tabs */}
      <div className="flex border-b border-slate-800 px-2 pt-2 shrink-0 bg-[#0a0b12] gap-1">
        <button
          type="button"
          onClick={() => setActiveTab("chat")}
          className={`flex-1 px-3 py-2 text-xs font-bold rounded-t-lg flex items-center justify-center gap-1.5 transition-colors border-b-2 ${
            activeTab === "chat"
              ? "text-blue-400 border-blue-500 bg-blue-950/20"
              : "text-slate-400 border-transparent hover:text-slate-200"
          }`}
        >
          <span className="material-symbols-outlined text-sm">chat</span>
          Live Chat
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("questions")}
          className={`flex-1 px-3 py-2 text-xs font-bold rounded-t-lg flex items-center justify-center gap-1.5 transition-colors border-b-2 relative ${
            activeTab === "questions"
              ? "text-blue-400 border-blue-500 bg-blue-950/20"
              : "text-slate-400 border-transparent hover:text-slate-200"
          }`}
        >
          <span className="material-symbols-outlined text-sm">help_center</span>
          Questions
          {handRaised && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse absolute top-1.5 right-3" />}
        </button>
      </div>

      {/* Tab body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === "chat" ? (
          <div className="flex-1 min-h-0 p-2 flex flex-col">
            {wbSessionId ? (
              <MessagesPanel
                whiteboardSessionId={wbSessionId}
                currentUserId={currentUserId}
                role="STUDENT"
                theme={isThemeDark ? "dark" : "light"}
              />
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Connecting live chat...
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            {handRaised ? (
              <div className="bg-amber-950/60 border border-amber-500/50 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                  {participationType === "AUDIO"
                    ? "Requested to speak (audio)"
                    : participationType === "VIDEO"
                    ? "Requested to speak (video)"
                    : "Doubt sent to teacher"}
                  — waiting for teacher
                </div>
                <button
                  type="button"
                  disabled={handRaiseBusy}
                  onClick={onToggleHandRaise}
                  className="w-full py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition disabled:opacity-60"
                >
                  Lower Hand / Cancel
                </button>
              </div>
            ) : pendingDoubtPreviewUrl ? (
              <div className="bg-[#13172b] border border-blue-500/50 rounded-xl p-3 space-y-2.5 animate-in fade-in duration-200 shadow-xl">
                <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm text-blue-400">image</span>
                    Doubt Photo Preview
                  </span>
                  <button
                    type="button"
                    onClick={onCancelPendingDoubt}
                    className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={pendingDoubtPreviewUrl}
                  alt="Doubt Preview"
                  className="w-full max-h-40 object-contain rounded-lg bg-black/60 border border-slate-700/80"
                />
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Add a Question Note (Optional)
                  </label>
                  <textarea
                    value={pendingDoubtNote || ""}
                    onChange={(e) => onNoteChange?.(e.target.value)}
                    placeholder="e.g. Sir please explain step 2, or help me with this question..."
                    className="w-full bg-[#0a0b12] border border-slate-700 rounded-lg p-2 text-xs text-white placeholder-slate-500 resize-none outline-none focus:border-blue-500"
                    rows={2}
                  />
                </div>
                {doubtImageError && <p className="text-[11px] text-rose-400">{doubtImageError}</p>}
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onCancelPendingDoubt}
                    className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={uploadingDoubtImage}
                    onClick={onConfirmSendDoubt}
                    className="flex-1 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md shadow-blue-600/30 cursor-pointer disabled:opacity-60"
                  >
                    {uploadingDoubtImage ? (
                      <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>
                    ) : (
                      <span className="material-symbols-outlined text-sm">send</span>
                    )}
                    <span>{uploadingDoubtImage ? "Uploading…" : "Send Doubt"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-xs text-slate-400">Choose how you&apos;d like to ask your doubt:</p>
                <button
                  type="button"
                  onClick={() => onSubmitHandRaise("AUDIO")}
                  disabled={handRaiseBusy}
                  className="w-full flex items-center gap-3 p-3 rounded-xl border border-slate-700 hover:border-blue-500 bg-slate-800/60 hover:bg-blue-950/30 text-left transition group cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-lg">mic</span>
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white">Request to Speak (Audio)</h4>
                    <p className="text-[10px] text-slate-400">Mic enabled once the teacher approves.</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onSubmitHandRaise("VIDEO")}
                  disabled={handRaiseBusy}
                  className="w-full flex items-center gap-3 p-3 rounded-xl border border-slate-700 hover:border-blue-500 bg-slate-800/60 hover:bg-blue-950/30 text-left transition group cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-lg">videocam</span>
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white">Request Video + Audio</h4>
                    <p className="text-[10px] text-slate-400">Join as a live video participant.</p>
                  </div>
                </button>
                <div className="w-full flex items-stretch gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSubmitHandRaise("CHAT")}
                    disabled={handRaiseBusy || uploadingDoubtImage}
                    className="flex-1 flex items-center gap-3 p-3 rounded-xl border border-slate-700 hover:border-slate-500 bg-slate-800/60 hover:bg-slate-800 text-left transition cursor-pointer"
                  >
                    <div className="w-9 h-9 rounded-xl bg-slate-700/50 text-slate-300 flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-lg">chat</span>
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-xs font-bold text-white">Send Doubt to Teacher</h4>
                      <p className="text-[10px] text-slate-400">Text alert, or attach a photo.</p>
                    </div>
                  </button>
                  <input
                    ref={doubtImageInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={onDoubtImageSelected}
                  />
                  <button
                    type="button"
                    onClick={() => doubtImageInputRef.current?.click()}
                    disabled={handRaiseBusy || uploadingDoubtImage}
                    title="Attach a photo of your doubt (notebook/textbook page)"
                    className="w-14 shrink-0 flex flex-col items-center justify-center gap-1 rounded-xl border border-slate-700 hover:border-blue-500 bg-slate-800/60 hover:bg-blue-950/30 transition disabled:opacity-60 cursor-pointer"
                  >
                    {uploadingDoubtImage ? (
                      <span className="material-symbols-outlined text-lg text-blue-400 animate-spin">progress_activity</span>
                    ) : (
                      <span className="material-symbols-outlined text-lg text-blue-400">add_a_photo</span>
                    )}
                    <span className="text-[9px] font-bold text-slate-400">Photo</span>
                  </button>
                </div>
                {doubtImageError && <p className="text-[11px] text-rose-400">{doubtImageError}</p>}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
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

export function StudentLiveClassRoom({
  batchScheduleId,
  scheduleTitle,
  batchName,
  teacherName,
  subject = null,
  chapterTitle = null,
  currentUserId,
}: {
  batchScheduleId: string;
  scheduleTitle: string;
  batchName: string;
  teacherName: string | null;
  subject?: string | null;
  chapterTitle?: string | null;
  currentUserId: string;
}) {
  const [phase, setPhase] = useState<"waiting" | "lobby" | "live" | "ended">("waiting");
  const [wbSession, setWbSession] = useState<WhiteboardSessionData | null>(null);
  // Server-authoritative lifecycle state (LiveSession.state) from by-schedule.
  // When present it alone decides "live" — a YouTube id existing does not.
  // Null only for classes that have no lifecycle row yet (legacy data).
  const [liveState, setLiveState] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [handRaised, setHandRaised] = useState(false);
  const [handRaiseBusy, setHandRaiseBusy] = useState(false);
  const [participationType, setParticipationType] = useState<"CHAT" | "AUDIO" | "VIDEO">("AUDIO");
  const [isApprovedSpeaker, setIsApprovedSpeaker] = useState(false);
  const [speakerRequestType, setSpeakerRequestType] = useState<"AUDIO" | "VIDEO" | null>(null);
  const [speakerToken, setSpeakerToken] = useState<string | null>(null);

  // Teacher-initiated connect — independent of the hand-raise flow above
  // (teacher grants directly, no request from the student involved).
  const [teacherAudioConnected, setTeacherAudioConnected] = useState(false);
  const [teacherVideoConnected, setTeacherVideoConnected] = useState(false);
  const [teacherConnectionToken, setTeacherConnectionToken] = useState<string | null>(null);

  const [quiz, setQuiz] = useState<LiveQuiz | null>(null);
  const [mySelection, setMySelection] = useState<string | null>(null);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [remainingSec, setRemainingSec] = useState(0);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [quizDismissed, setQuizDismissed] = useState(false);
  // The poll currently on screen, by id (see the QUIZ_LAUNCHED handler).
  const activePollIdRef = useRef<string | null>(null);
  const [overlayPermissionGranted, setOverlayPermissionGranted] = useState(false);
  const [showOverlayModal, setShowOverlayModal] = useState(false);

  useEffect(() => {
    if (isNativeApp() && isAndroid()) {
      checkOverlayPermission().then(setOverlayPermissionGranted);
    }
  }, []);

  // Quiz leaderboard published by the teacher (the popup closes itself).
  const [publishedLeaderboard, setPublishedLeaderboard] = useState<PublishedLeaderboard | null>(null);
  const closeLeaderboard = useCallback(() => setPublishedLeaderboard(null), []);

  // Results remain visible until dismissed by teacher (auto-dismiss removed)

  const videoPollData: VideoPollData | null = useMemo(() => {
    if (!quiz || quizDismissed || quiz.status === "CLOSED") return null;
    return {
      id: quiz.id,
      questionText: quiz.questionText || (quiz.isQuickQuiz ? "Quick Quiz: Select your answer" : "Live Class Poll"),
      options: quiz.options,
      correctOption: quiz.status === "REVEALED" ? (quiz.correctOption || undefined) : undefined,
      timeLimitSec: quiz.timeLimitSec,
      startedAt: quiz.startedAt,
      status: quiz.status === "REVEALED" ? "REVEALED" : "ACTIVE",
      counts: (quiz as any).counts,
      totalVotes: (quiz as any).totalVotes,
      mySelection,
    };
  }, [quiz, quizDismissed, mySelection]);

  // Shared between the desktop sidebar and the mobile bottom panel — same
  // two tabs, same content, in both places (see StudentEngagementPanel).
  const [activeTab, setActiveTab] = useState<"chat" | "questions">("chat");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showChat, setShowChat] = useState(true);
  // Landscape phone: chat sits BESIDE the video like YouTube, open by default; the student can hide it.
  const [mobileLandscapeShowChat, setMobileLandscapeShowChat] = useState(true);
  const [mobileCamCorner, setMobileCamCorner] = useState<"top-left" | "top-right" | "bottom-right" | "bottom-left">("top-right");

  const toggleMobileCamCorner = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMobileCamCorner((prev) => {
      if (prev === "top-right") return "top-left";
      if (prev === "top-left") return "bottom-left";
      if (prev === "bottom-left") return "bottom-right";
      return "top-right";
    });
  };

  // Floating teacher camera position — used only on desktop when the
  // teacher's Material & Setup camera shape is Circular (see isCameraCircle
  // below). <VideoStrip> is mounted exactly once, in a single stable
  // wrapper div that never moves in the React tree; only that wrapper's
  // own CSS switches (docked in the sidebar vs. a fixed-position draggable
  // bubble over the main stage), so the LiveKit connection it holds is
  // never dropped by a camera-shape change arriving mid-class.
  const [floatCamPos, setFloatCamPos] = useState<{ x: number; y: number }>({ x: 16, y: 70 });
  const floatCamDraggingRef = useRef(false);
  const floatCamDragOffsetRef = useRef({ x: 0, y: 0 });
  // The actual PPT/slide stage element (see the div this ref is attached to
  // below) — the floating bubble's position is clamped to stay within it,
  // not the whole viewport, matching the teacher's own floating camera so
  // the student can drag it to different spots but only over the board.
  const stageContainerRef = useRef<HTMLDivElement>(null);

  function clampToStage(x: number, y: number): { x: number; y: number } {
    const rect = stageContainerRef.current?.getBoundingClientRect();
    if (!rect) return { x, y };
    const minX = rect.left + 8;
    const minY = rect.top + 8;
    const maxX = Math.max(minX, rect.right - FLOAT_CAM_SIZE - 8);
    const maxY = Math.max(minY, rect.bottom - FLOAT_CAM_SIZE - 8);
    return { x: Math.min(Math.max(x, minX), maxX), y: Math.min(Math.max(y, minY), maxY) };
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem("atomic_student_floating_cam_pos");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.x === "number" && typeof parsed.y === "number") {
          setFloatCamPos(clampToStage(parsed.x, parsed.y));
          return;
        }
      }
    } catch {
      // fallback below
    }
    const rect = stageContainerRef.current?.getBoundingClientRect();
    setFloatCamPos(
      rect
        ? clampToStage(rect.right - FLOAT_CAM_SIZE - 16, rect.top + 16)
        : { x: Math.max(16, window.innerWidth - FLOAT_CAM_SIZE - 16), y: 70 }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wbSession?.cameraShape]);

  function handleFloatCamPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button")) return;
    floatCamDraggingRef.current = true;
    const rect = e.currentTarget.getBoundingClientRect();
    floatCamDragOffsetRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleFloatCamPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!floatCamDraggingRef.current) return;
    const nx = e.clientX - floatCamDragOffsetRef.current.x;
    const ny = e.clientY - floatCamDragOffsetRef.current.y;
    setFloatCamPos(clampToStage(nx, ny));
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
        localStorage.setItem("atomic_student_floating_cam_pos", JSON.stringify(pos));
      } catch {
        // ignore
      }
      return pos;
    });
  }


  // The root shell deliberately does NOT track window.visualViewport height
  // anymore. It used to (a live-resized height so the bottom toolbar
  // wouldn't hide behind an opening mobile keyboard), but that resize is
  // exactly what showed up as "the whole screen changes while I'm typing" -
  // the camera dock, tabs and canvas all visibly compressed/jumped the
  // moment the keyboard opened. The chat/doubt inputs live inside their own
  // scrollable tab body (not pinned below unrelated chrome), so a plain
  // stable 100dvh is enough - the keyboard simply covers what it covers,
  // same as any normal scrollable page, with nothing else on screen moving.

  // Exactly one <VideoStrip> must ever be mounted per student
  // Client-only component (ssr: false), so the first render already picks
  // the right layout — a phone never mounts the desktop one, even briefly.
  // Layout follows how the phone is held, not the viewport's shape (keyboard-safe).
  // Require both min-width: 768px AND min-height: 500px so rotating a phone
  // to landscape (e.g. 844x390) never flips to desktop and remounts the player.
  useDeviceOrientationClass();
  const [isDesktopViewport, setIsDesktopViewport] = useState(
    () => typeof window === "undefined" || window.matchMedia("(min-width: 768px) and (min-height: 500px)").matches
  );
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 768px) and (min-height: 500px)");
    setIsDesktopViewport(mql.matches);
    const handler = (e: MediaQueryListEvent) => setIsDesktopViewport(e.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);

  const [fullscreenOverlayChat, setFullscreenOverlayChat] = useState(false);
  const [mobileLandscapeActive, setMobileLandscapeActive] = useState(false);

  // Time & countdown state (Synchronized with authoritative server clock)
  const [currentTimeMs, setCurrentTimeMs] = useState(Date.now());
  const serverTimeOffsetRef = useRef<number>(0);
  // Reaches whichever StudentWhiteboardMirror is currently mounted (desktop
  // or mobile — never both) so the LASER_POINTER Pusher binding below can
  // feed it directly, bypassing boardObjects/setState the way every other
  // synced stroke goes through, since the laser is never persisted.
  const mirrorRef = useRef<WhiteboardMirrorHandle>(null);
  const [scheduleTimes, setScheduleTimes] = useState<{ startTime?: string; endTime?: string } | null>(null);

  // Board mirror (read-only)
  const [boardEmpty, setBoardEmpty] = useState(true);
  const [boardBackground, setBoardBackground] = useState<string>("blank");
  const [boardObjects, setBoardObjects] = useState<StrokeObject[]>([]);
  const [activeViewMode, setActiveViewMode] = useState<"STREAM" | "WHITEBOARD">("STREAM");

  const classThumbnailUrl = useMemo(() => {
    if (boardBackground && boardBackground !== "blank" && boardBackground.startsWith("http")) {
      return boardBackground;
    }
    if (wbSession?.presentationUrl && wbSession.presentationUrl.startsWith("http")) {
      return wbSession.presentationUrl;
    }
    if (wbSession?.youtubeVideoId) {
      return `https://img.youtube.com/vi/${wbSession.youtubeVideoId}/hqdefault.jpg`;
    }
    return null;
  }, [boardBackground, wbSession?.presentationUrl, wbSession?.youtubeVideoId]);

  // Keep local clock ticking with server offset
  useEffect(() => {
    const interval = setInterval(() => setCurrentTimeMs(Date.now() + serverTimeOffsetRef.current), 1000);
    return () => clearInterval(interval);
  }, []);

  const toggleFullscreen = () => {
    if (typeof document === "undefined") return;
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const toggleMobileOrientation = async () => {
    if (typeof document === "undefined") return;
    try {
      const nextActive = !mobileLandscapeActive;
      setMobileLandscapeActive(nextActive);
      if (nextActive) {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen().catch(() => {});
        }
        setIsFullscreen(true);
        if (screen.orientation && "lock" in screen.orientation) {
          await (screen.orientation as any).lock("landscape").catch(() => {});
        }
      } else {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen().catch(() => {});
        }
        setIsFullscreen(false);
        if (screen.orientation && "unlock" in screen.orientation) {
          (screen.orientation as any).unlock();
        }
      }
    } catch {
      toggleFullscreen();
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const checkStreamStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/whiteboard/sessions/by-schedule/${batchScheduleId}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) return;
      const wb = json.data?.whiteboardSession;
      const serverLiveState: string | null = json.data?.liveState ?? null;
      if (serverLiveState) setLiveState(serverLiveState);
      if (wb) setWbSession(wb);
      if (serverLiveState === "LIVE" || serverLiveState === "ENDING") {
        setPhase("live");
      } else if (
        serverLiveState &&
        ["RECORDING_PROCESSING", "RECORDING_READY", "COMPLETED", "CANCELLED", "FAILED"].includes(serverLiveState)
      ) {
        setPhase("ended");
      }
    } catch {
      // best effort manual refresh
    }
  }, [batchScheduleId]);

  // Poll for the session state until live/ended
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let consecutiveFailures = 0;

    async function poll() {
      try {
        const res = await fetch(`/api/whiteboard/sessions/by-schedule/${batchScheduleId}`);
        const json = await res.json();
        if (!res.ok || !json.success) {
          consecutiveFailures += 1;
          // A handful of retries absorbs a transient blip (a slow deploy, a
          // dropped request) without flashing an error the student would
          // never actually see resolve itself. Past that, this stops being
          // transient — most commonly a real access-check failure — and
          // silently retrying forever left the student staring at an
          // indefinite "waiting" screen with zero camera/board and zero
          // explanation of why.
          if (consecutiveFailures >= 5 && !cancelled) {
            setError(
              res.status === 403
                ? "You don't have access to this class. If you believe this is a mistake, contact support."
                : "Could not connect to this class. Please refresh the page."
            );
          }
          if (!cancelled) timer = setTimeout(poll, jitter(15_000, 5_000));
          return;
        }
        consecutiveFailures = 0;
        setError(null);
        if (json.data?.serverTimeMs) {
          serverTimeOffsetRef.current = json.data.serverTimeMs - Date.now();
          setCurrentTimeMs(Date.now() + serverTimeOffsetRef.current);
        } else if (json.data?.serverTime) {
          serverTimeOffsetRef.current = new Date(json.data.serverTime).getTime() - Date.now();
          setCurrentTimeMs(Date.now() + serverTimeOffsetRef.current);
        }
        if (json.data.schedule) {
          setScheduleTimes({
            startTime: json.data.schedule.startsAt,
            endTime: json.data.schedule.endsAt,
          });
        }
        const wb = json.data.whiteboardSession;
        if (cancelled) return;
        const serverLiveState: string | null = json.data.liveState ?? null;
        setLiveState(serverLiveState);
        if (serverLiveState) {
          if (wb) setWbSession(wb);
          if (serverLiveState === "LIVE" || serverLiveState === "ENDING") {
            setPhase("live");
            if (!cancelled) timer = setTimeout(poll, jitter(60_000, 15_000));
            return;
          }
          if (["RECORDING_PROCESSING", "RECORDING_READY", "COMPLETED", "CANCELLED", "FAILED"].includes(serverLiveState)) {
            setPhase("ended");
            return; // class is over, stop polling
          }
          // SCHEDULED … YOUTUBE_ACTIVE: not live yet, even if a broadcast exists.
          setPhase(wb ? "lobby" : "waiting");
          if (!cancelled) timer = setTimeout(poll, jitter(15_000, 5_000));
          return;
        }
        if (wb && wb.status === "ENDED") {
          setWbSession(wb);
          setPhase("ended");
          return; // class is over, stop polling
        }
        if (wb && (wb.status === "ACTIVE" || wb.livePhase === "LIVE")) {
          setWbSession(wb);
          const hasStartedLegacy = Boolean(wb.actualStartedAt && wb.livePhase !== "ENDED" && wb.status !== "ENDED");
          if (wb.livePhase === "LIVE" || json.data.schedule?.status === "LIVE" || hasStartedLegacy) {
            setPhase("live");
            // Keep polling at a slower rate to catch ENDED state
            if (!cancelled) timer = setTimeout(poll, jitter(60_000, 15_000));
            return;
          }
          setPhase("lobby");
        } else if (json.data.schedule?.status === "LIVE") {
          if (wb) setWbSession(wb);
          setPhase("live");
        }
      } catch {
        // Network error — keep retrying silently
      }
      if (!cancelled) timer = setTimeout(poll, jitter(15_000, 5_000));
    }

    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [batchScheduleId]);

  // Announce arrival once a session exists
  useEffect(() => {
    if (!wbSession?.id) return;
    postJson(`/api/whiteboard/sessions/${wbSession.id}/join`).catch(() => {});

    // Periodic attendance heartbeat while viewing class
    const hbInterval = setInterval(() => {
      fetch(`/api/whiteboard/sessions/${wbSession.id}/heartbeat`, { method: "POST" }).catch(() => {});
    }, STUDENT_HEARTBEAT_MS);
    return () => clearInterval(hbInterval);
  }, [wbSession?.id]);


  // Board mirror refresh. When the class video comes from YouTube the
  // board is already IN the video, so students don't fetch it at all (500
  // students × a 2.5 s poll was ~200 requests/second for nothing). For the
  // legacy room view it is coalesced: at most one request in flight and at
  // most one per second, however many "board changed" signals arrive.
  const youtubeCarriesBoard =
    (wbSession?.videoTransport === "YOUTUBE" || wbSession?.videoTransport === "BOTH") && Boolean(wbSession?.youtubeVideoId);
  const youtubeCarriesBoardRef = useRef(youtubeCarriesBoard);
  youtubeCarriesBoardRef.current = youtubeCarriesBoard;
  const boardFetchRef = useRef<{ inFlight: boolean; lastAt: number; pending: boolean }>({ inFlight: false, lastAt: 0, pending: false });

  async function refreshBoard() {
    if (!wbSession?.id || youtubeCarriesBoardRef.current) return;
    const gate = boardFetchRef.current;
    if (gate.inFlight || Date.now() - gate.lastAt < 1000) {
      if (!gate.pending) {
        gate.pending = true;
        setTimeout(() => {
          gate.pending = false;
          refreshBoard();
        }, 1000);
      }
      return;
    }
    gate.inFlight = true;
    gate.lastAt = Date.now();
    try {
      const res = await fetch(`/api/whiteboard/sessions/${wbSession.id}/board`);
      const json = await res.json();
      if (!res.ok || !json.success) return;
      const objects: StrokeObject[] = json.data.page?.objects ?? [];
      setBoardObjects(objects);
      setBoardEmpty(objects.length === 0);
      setBoardBackground(json.data.page?.background ?? "blank");
    } catch {
      // best effort
    } finally {
      boardFetchRef.current.inFlight = false;
    }
  }

  // Load board objects only when class is LIVE (never before class starts)
  useEffect(() => {
    if (wbSession?.id && phase === "live") {
      refreshBoard();
    }
  }, [wbSession?.id, phase]);

  // Periodic fallback sync while live to ensure board stays 100% synchronized
  useEffect(() => {
    if (phase !== "live" || !wbSession?.id || youtubeCarriesBoard) return;
    const interval = setInterval(() => {
      refreshBoard();
    }, 10_000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, wbSession?.id, youtubeCarriesBoard]);

  // Subscribe to realtime Pusher session events
  useEffect(() => {
    const channelId = wbSession?.id || batchScheduleId;
    if (!channelId) return;
    const client = getPusherClient();
    let cleanupPollResync: () => void = () => {};
    if (typeof window !== "undefined") {
      startFloatingPollSession({ sessionId: channelId, apiUrl: window.location.origin });
    }
    const channel = client.subscribe(sessionChannel(channelId));
    const secondaryChannel =
      wbSession?.id && wbSession.id !== batchScheduleId
        ? client.subscribe(sessionChannel(batchScheduleId))
        : null;

    const handleSessionEnded = () => {
      setPhase("ended");
      setQuiz(null);
    };

    const handleLivePhaseChanged = (data: any) => {
      const p = data.livePhase || data.phase;
      if (p === "LIVE") {
        setPhase("live");
        setWbSession((prev) =>
          prev
            ? {
                ...prev,
                livePhase: "LIVE",
                videoTransport: data.videoTransport ?? prev.videoTransport,
                youtubeVideoId: data.youtubeVideoId !== undefined ? data.youtubeVideoId : prev.youtubeVideoId,
                actualStartedAt: data.actualStartedAt ?? prev.actualStartedAt,
              }
            : prev
        );
        refreshBoard();
      }
      if (p === "ENDED") setPhase("ended");
    };

    const handleSessionExtended = (data: { newScheduledEnd: string; totalExtendedMinutes: number }) => {
      setWbSession((prev) =>
        prev
          ? {
              ...prev,
              scheduledEnd: data.newScheduledEnd,
              totalExtendedMinutes: data.totalExtendedMinutes,
            }
          : prev
      );
    };

    const handleConfigUpdated = (data: any) => {
      setWbSession((prev) =>
        prev
          ? {
              ...prev,
              presentationUrl: data.presentationUrl ?? prev.presentationUrl,
              presentationName: data.presentationName ?? prev.presentationName,
              presentationType: data.presentationType ?? prev.presentationType,
              classroomTheme: data.classroomTheme ?? prev.classroomTheme,
              cameraShape: data.cameraShape ?? prev.cameraShape,
              videoTransport: data.videoTransport ?? prev.videoTransport,
              youtubeVideoId: data.youtubeVideoId !== undefined ? data.youtubeVideoId : prev.youtubeVideoId,
            }
          : prev
      );
    };

    const handleBoardUpdated = (data?: { pageNumber?: number; objects?: StrokeObject[]; background?: string }) => {
      if (data?.objects && Array.isArray(data.objects)) {
        setBoardObjects(data.objects);
        setBoardEmpty(data.objects.length === 0);
        if (data.background) setBoardBackground(data.background);
      } else {
        refreshBoard();
      }
    };

    channel.bind(WB_EVENTS.SESSION_ENDED, handleSessionEnded);
    channel.bind(WB_EVENTS.LIVE_PHASE_CHANGED, handleLivePhaseChanged);
    channel.bind(WB_EVENTS.SESSION_EXTENDED, handleSessionExtended);
    channel.bind(WB_EVENTS.CONFIG_UPDATED, handleConfigUpdated);
    channel.bind(WB_EVENTS.BOARD_UPDATED, handleBoardUpdated);
    channel.bind(WB_EVENTS.PAGE_CHANGED, () => refreshBoard());

    if (secondaryChannel) {
      secondaryChannel.bind(WB_EVENTS.SESSION_ENDED, handleSessionEnded);
      secondaryChannel.bind(WB_EVENTS.LIVE_PHASE_CHANGED, handleLivePhaseChanged);
      secondaryChannel.bind(WB_EVENTS.SESSION_EXTENDED, handleSessionExtended);
      secondaryChannel.bind(WB_EVENTS.CONFIG_UPDATED, handleConfigUpdated);
      secondaryChannel.bind(WB_EVENTS.BOARD_UPDATED, handleBoardUpdated);
    }

    // Laser pointer — never persisted, so it bypasses boardObjects/setState
    // entirely and goes straight into whichever mirror is mounted (see
    // mirrorRef / WhiteboardMirrorHandle).
    channel.bind(
      WB_EVENTS.LASER_POINTER,
      (data: { points?: { x: number; y: number }[]; phase?: "move" | "end" }) => {
        if (!Array.isArray(data?.points) || data.points.length === 0) return;
        if (data.phase === "end") {
          mirrorRef.current?.pushRemoteLaserStroke(data.points);
        } else {
          mirrorRef.current?.setRemoteLaserActive(data.points);
        }
      }
    );

        channel.bind(WB_EVENTS.QUIZ_LAUNCHED, (data: LiveQuiz) => {
      if (activePollIdRef.current === data.id) return;
      activePollIdRef.current = data.id;
      setQuiz({ ...data, status: "ACTIVE" });
      setMySelection(null);
      setQuizError(null);
      setQuizDismissed(false);
      playPollAlert();

      if (wbSession?.id && typeof window !== "undefined") {
        showNativeFloatingPoll({
          id: data.id,
          questionText: data.questionText || (data.isQuickQuiz ? "Quick Quiz" : "Live Poll"),
          options: data.options,
          timeLimitSec: data.timeLimitSec,
          startedAt: data.startedAt,
          sessionId: wbSession.id,
          apiUrl: window.location.origin,
          mySelection: null,
        });
      }
    });

        channel.bind(
      WB_EVENTS.QUIZ_REVEALED,
      (data: { id: string; correctOption: string | null; counts?: Record<string, number>; totalResponses?: number; correctCount?: number }) => {
        setQuiz((prev) => {
          if (prev && prev.id === data.id) {
            playPollRevealChime(mySelection === data.correctOption);
            return {
              ...prev,
              status: "REVEALED",
              correctOption: data.correctOption,
              counts: data.counts,
              totalVotes: data.totalResponses,
            } as any;
          }
          return prev;
        });

        updateNativeFloatingPollResults({
          id: data.id,
          correctOption: data.correctOption || undefined,
          counts: data.counts,
          totalResponses: data.totalResponses,
        });
      }
    );

        const handlePollDismissed = (data: { id: string }) => {
      setQuiz((prev) => (prev && prev.id === data.id ? null : prev));
      dismissNativeFloatingPoll(data.id);
    };
    channel.bind(WB_EVENTS.QUIZ_CLOSED, handlePollDismissed);
    channel.bind(WB_EVENTS.QUIZ_DISMISSED, handlePollDismissed);

    if (secondaryChannel) {
      secondaryChannel.bind(WB_EVENTS.QUIZ_LAUNCHED, (data: LiveQuiz) => {
        if (activePollIdRef.current === data.id) return;
        activePollIdRef.current = data.id;
        setQuiz({ ...data, status: "ACTIVE" });
        setMySelection(null);
        setQuizError(null);
        setQuizDismissed(false);
        playPollAlert();
      });
      secondaryChannel.bind(
        WB_EVENTS.QUIZ_REVEALED,
        (data: { id: string; correctOption: string | null; counts?: Record<string, number>; totalResponses?: number; correctCount?: number }) => {
          setQuiz((prev) => {
            if (prev && prev.id === data.id) {
              playPollRevealChime(mySelection === data.correctOption);
              return {
                ...prev,
                status: "REVEALED",
                correctOption: data.correctOption,
                counts: data.counts,
                totalVotes: data.totalResponses,
              } as any;
            }
            return prev;
          });
        }
      );
      secondaryChannel.bind(WB_EVENTS.QUIZ_CLOSED, handlePollDismissed);
      secondaryChannel.bind(WB_EVENTS.QUIZ_DISMISSED, handlePollDismissed);
    }

    // Poll resync: whatever was missed while the phone slept / the network
    // dropped (a launch, a reveal, a close) is read from the server again.
    const resyncPoll = () => {
      if (!wbSession?.id || document.visibilityState === "hidden") return;
      fetch(`/api/whiteboard/sessions/${wbSession.id}/quiz`, { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => {
          if (!j?.success) return;
          const q = j.data?.quiz;
          if (q && q.status !== "CLOSED") {
            const samePoll = activePollIdRef.current === q.id;
            if (!samePoll) {
              activePollIdRef.current = q.id;
              setQuizDismissed(false);
            }
            setQuiz(q);
            // The server may not have this student's answer yet (it is still
            // on its way): never wipe an answer just tapped on the same poll —
            // the options came back, a second tap then failed with
            // "You have already answered this quiz."
            setMySelection((prev) => j.data.mySelection ?? (samePoll ? prev : null));
          } else {
            setQuiz((prev) => (prev && (!q || prev.id === q.id) ? null : prev));
          }
        })
        .catch(() => {});
    };
    const onPusherState = (st: { current: string; previous: string }) => {
      if (st.current === "connected" && st.previous !== "connected") resyncPoll();
    };
    client.connection.bind("state_change", onPusherState);
    document.addEventListener("visibilitychange", resyncPoll);
    window.addEventListener("online", resyncPoll);
    cleanupPollResync = () => {
      client.connection.unbind("state_change", onPusherState);
      document.removeEventListener("visibilitychange", resyncPoll);
      window.removeEventListener("online", resyncPoll);
    };

    // Bound on both channels: the teacher publishes on the whiteboard
    // session id, which a student who joined early may only know as the
    // schedule id.
    const handleLeaderboard = (data: unknown) => {
      if (isPublishedLeaderboard(data)) setPublishedLeaderboard({ ...data });
    };
    channel.bind(WB_EVENTS.QUIZ_LEADERBOARD_PUBLISHED, handleLeaderboard);
    secondaryChannel?.bind(WB_EVENTS.QUIZ_LEADERBOARD_PUBLISHED, handleLeaderboard);

    // Handle teacher approving speaking permission for this student
    channel.bind(
      WB_EVENTS.SPEAKER_APPROVED,
      (data: { studentUserId: string; requestType: "AUDIO" | "VIDEO"; speakerToken?: string }) => {
        if (data.studentUserId === currentUserId) {
          setIsApprovedSpeaker(true);
          setSpeakerRequestType(data.requestType || "AUDIO");
          if (data.speakerToken) setSpeakerToken(data.speakerToken);
          playCallIncomingRingtone();
        }
      }
    );

    // Handle teacher revoking speaking permission
    channel.bind(WB_EVENTS.SPEAKER_REVOKED, (data: { studentUserId: string }) => {
      if (data.studentUserId === currentUserId) {
        setIsApprovedSpeaker(false);
        setSpeakerToken(null);
        setSpeakerRequestType(null);
        setHandRaised(false);
      }
    });

    // Teacher-initiated connect/disconnect — independent of hand-raise above.
    channel.bind(
      WB_EVENTS.TEACHER_CONNECT_UPDATED,
      (data: {
        studentUserId: string;
        audioConnected: boolean;
        videoConnected: boolean;
        connectionToken: string | null;
      }) => {
        if (data.studentUserId !== currentUserId) return;
        setTeacherAudioConnected(data.audioConnected);
        setTeacherVideoConnected(data.videoConnected);
        setTeacherConnectionToken(data.connectionToken);
        if (data.audioConnected || data.videoConnected) {
          playCallIncomingRingtone();
        }
      }
    );

    // Restore teacher-connect state after a refresh
    if (wbSession?.id) {
      fetch(`/api/whiteboard/sessions/${wbSession.id}/teacher-connect`)
        .then((r) => r.json())
        .then((j) => {
          if (j.success && j.data) {
            setTeacherAudioConnected(!!j.data.audioConnected);
            setTeacherVideoConnected(!!j.data.videoConnected);
            setTeacherConnectionToken(j.data.connectionToken ?? null);
          }
        })
        .catch(() => {});

      fetch(`/api/whiteboard/sessions/${wbSession.id}/quiz`)
        .then((r) => r.json())
        .then((j) => {
          if (j.success && j.data?.quiz && j.data.quiz.status !== "CLOSED") {
            activePollIdRef.current = j.data.quiz.id;
            setQuiz(j.data.quiz);
            setMySelection(j.data.mySelection ?? null);
          }
        })
        .catch(() => {});
    }

    return () => {
      cleanupPollResync();
      // Keep floating poll service active in background for external YouTube app compatibility
      client.unsubscribe(sessionChannel(channelId));
      if (secondaryChannel) {
        client.unsubscribe(sessionChannel(batchScheduleId));
      }
    };
  }, [wbSession?.id, batchScheduleId, currentUserId]);

  // Quiz countdown
  useEffect(() => {
    if (!quiz || quiz.status !== "ACTIVE") return;
    const tick = () => {
      const deadline = new Date(quiz.startedAt).getTime() + quiz.timeLimitSec * 1000;
      setRemainingSec(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [quiz]);

  async function handleRaiseHandClick() {
    if (handRaised) {
      // Lower hand directly
      if (!wbSession?.id || handRaiseBusy) return;
      setHandRaiseBusy(true);
      try {
        await fetch(`/api/whiteboard/sessions/${wbSession.id}/hand-raise`, { method: "DELETE" });
        setHandRaised(false);
        setIsApprovedSpeaker(false);
      } catch {
        // ignore
      } finally {
        setHandRaiseBusy(false);
      }
    } else {
      // Doubt submission now lives inline in the Questions tab (previously
      // a separate modal) — jump the student there instead of popping a
      // dialog over the class.
      setActiveTab("questions");
      setShowChat(true);
    }
  }

  async function submitHandRaise(type: "CHAT" | "AUDIO" | "VIDEO", imageUrl?: string) {
    if (!wbSession?.id || handRaiseBusy) return;
    setHandRaiseBusy(true);
    setHandRaised(true);
    setParticipationType(type);
    try {
      await postJson(`/api/whiteboard/sessions/${wbSession.id}/hand-raise`, {
        requestType: type,
        ...(imageUrl && { imageUrl }),
      });
    } catch {
      setHandRaised(false);
    } finally {
      setHandRaiseBusy(false);
    }
  }

  // A photographed doubt (notebook/textbook page) attached to the
  // "Chat Queue Only" option — preview and optional note before upload.
  const [uploadingDoubtImage, setUploadingDoubtImage] = useState(false);
  const [doubtImageError, setDoubtImageError] = useState<string | null>(null);
  const [pendingDoubtFile, setPendingDoubtFile] = useState<File | null>(null);
  const [pendingDoubtPreviewUrl, setPendingDoubtPreviewUrl] = useState<string | null>(null);
  const [pendingDoubtNote, setPendingDoubtNote] = useState<string>("");
  const doubtImageInputRef = useRef<HTMLInputElement | null>(null);

  function handleDoubtImageSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPendingDoubtFile(file);
    setPendingDoubtPreviewUrl(URL.createObjectURL(file));
    setPendingDoubtNote("");
    setDoubtImageError(null);
  }

  function handleCancelPendingDoubt() {
    if (pendingDoubtPreviewUrl) {
      URL.revokeObjectURL(pendingDoubtPreviewUrl);
    }
    setPendingDoubtFile(null);
    setPendingDoubtPreviewUrl(null);
    setPendingDoubtNote("");
    setDoubtImageError(null);
  }

  async function handleConfirmSendDoubt() {
    if (!pendingDoubtFile || !wbSession?.id || uploadingDoubtImage || handRaiseBusy) return;
    setUploadingDoubtImage(true);
    setDoubtImageError(null);
    try {
      const formData = new FormData();
      formData.append("attachment", pendingDoubtFile);
      const res = await fetch(`/api/whiteboard/sessions/${wbSession.id}/hand-raise/attachment`, {
        method: "POST",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? "Could not upload that image.");
      const uploadedUrl = json.data.url as string;
      const finalPayload = pendingDoubtNote.trim()
        ? JSON.stringify({ url: uploadedUrl, note: pendingDoubtNote.trim() })
        : uploadedUrl;
      await submitHandRaise("CHAT", finalPayload);
      handleCancelPendingDoubt();
    } catch (err) {
      setDoubtImageError(err instanceof Error ? err.message : "Could not upload that image.");
    } finally {
      setUploadingDoubtImage(false);
    }
  }

  async function toggleHandRaise() {
    return handleRaiseHandClick();
  }

  async function handleEndCall() {
    if (wbSession?.id) {
      // Two independent connection types can be active here (hand-raise
      // approval vs. a teacher-initiated connect) — clear whichever one
      // actually applies, best-effort. Previously only the hand-raise
      // DELETE happened; ending a teacher-initiated call only cleared
      // local state with no server call at all, so the teacher's own view
      // never learned the call had ended and the student's publish
      // permission was never revoked server-side ("call doesn't end").
      await fetch(`/api/whiteboard/sessions/${wbSession.id}/hand-raise`, { method: "DELETE" }).catch(() => {});
      if (teacherAudioConnected || teacherVideoConnected) {
        // "self" — the server resolves the caller's own connection for a
        // student caller regardless of what's in this URL slot.
        await fetch(`/api/whiteboard/sessions/${wbSession.id}/teacher-connect/self/disconnect`, {
          method: "POST",
        }).catch(() => {});
      }
    }
    setIsApprovedSpeaker(false);
    setSpeakerToken(null);
    setSpeakerRequestType(null);
    setHandRaised(false);
    setTeacherAudioConnected(false);
    setTeacherVideoConnected(false);
  }


  async function submitAnswer(optionKey: string) {
    if (!wbSession?.id || !quiz || submittingAnswer || mySelection) return;
    setSubmittingAnswer(true);
    setQuizError(null);
    // Optimistic: lock the button in immediately so one tap reads as one
    // tap. If the request turns out to have failed, mySelection is cleared
    // again below so the (still-ACTIVE) quiz becomes answerable once more.
    setMySelection(optionKey);
    try {
      await postJson(`/api/whiteboard/sessions/${wbSession.id}/quiz/${quiz.id}/respond`, {
        selectedOption: optionKey,
        optionKey,
      });
    } catch (err: any) {
      const message = err instanceof Error ? err.message : "Could not submit your answer.";
      // "Already answered" means the first tap did reach the server: keep it.
      if (/already answered/i.test(message)) return;
      setMySelection(null);
      setQuizError(message);
    } finally {
      setSubmittingAnswer(false);
    }
  }

  // Authoritative timers
  const scheduledStartMs = wbSession?.scheduledStart
    ? new Date(wbSession.scheduledStart).getTime()
    : scheduleTimes?.startTime
    ? new Date(scheduleTimes.startTime).getTime()
    : 0;
  const scheduledEndMs = wbSession?.scheduledEnd
    ? new Date(wbSession.scheduledEnd).getTime()
    : scheduleTimes?.endTime
    ? new Date(scheduleTimes.endTime).getTime()
    : 0;
  const actualStartedAtMs = wbSession?.actualStartedAt
    ? new Date(wbSession.actualStartedAt).getTime()
    : null;

  // With a server lifecycle state, only LIVE/ENDING (or a realtime "went
  // live" push that already moved `phase`) counts. The youtubeVideoId
  // heuristic below is kept only for legacy classes without that state.
  const isLive = liveState
    ? phase === "live" || liveState === "LIVE" || liveState === "ENDING"
    : phase === "live" ||
      wbSession?.livePhase === "LIVE" ||
      Boolean(wbSession?.actualStartedAt && wbSession?.livePhase !== "ENDED" && wbSession?.status !== "ENDED" && phase !== "ended");
  const secondsUntilStart = scheduledStartMs > 0 ? Math.floor((scheduledStartMs - currentTimeMs) / 1000) : 0;
  const elapsedSeconds = actualStartedAtMs ? Math.max(0, Math.floor((currentTimeMs - actualStartedAtMs) / 1000)) : 0;
  const remainingSeconds = scheduledEndMs > 0 ? Math.floor((scheduledEndMs - currentTimeMs) / 1000) : 0;

  const isThemeDark = wbSession?.classroomTheme !== "LIGHT";
  const isCameraCircle = wbSession?.cameraShape === "CIRCULAR";
  // YouTube mode is active ONLY when an actual YouTube video id exists.
  // If YouTube streaming failed or was unconfigured, we seamlessly fall back
  // to the interactive whiteboard canvas + LiveKit / WebRTC camera room so
  // students are never left with a blank or broken screen.
  const isYouTube =
    (wbSession?.videoTransport === "YOUTUBE" || wbSession?.videoTransport === "BOTH") &&
    Boolean(wbSession?.youtubeVideoId);
  // A class that had to run in the app's own video room (YouTube could not be
  // used): the teacher's camera is the class video, shown to every student.
  const isAppVideoClass = wbSession?.videoTransport === "LIVEKIT" && wbSession?.livePhase === "LIVE";

  // Navigation & Exit Handling (Universal Back / Leave Class)
  const { goBack } = useBackNavigation({ fallbackHref: "/schedule" });
  const [confirmingLeave, setConfirmingLeave] = useState(false);

  useBlockBrowserBack(wbSession?.livePhase === "LIVE");

  const handleLeaveClass = useCallback(() => {
    setConfirmingLeave(false);
    goBack();
  }, [goBack]);

  const onBackClick = useCallback(() => {
    if (isLive) {
      setConfirmingLeave(true);
    } else {
      handleLeaveClass();
    }
  }, [isLive, handleLeaveClass]);

  useEffect(() => {
    return registerBackGuard(async () => {
      if (confirmingLeave) {
        setConfirmingLeave(false);
        return true;
      }
      if (showOverlayModal) {
        setShowOverlayModal(false);
        return true;
      }
      if (mobileLandscapeActive) {
        toggleMobileOrientation();
        return true;
      }
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
          return true;
        } catch {}
      }
      if (pendingDoubtPreviewUrl) {
        handleCancelPendingDoubt();
        return true;
      }
      if (isLive) {
        setConfirmingLeave(true);
        return true;
      }
      return false;
    }, 10);
  }, [
    confirmingLeave,
    showOverlayModal,
    mobileLandscapeActive,
    pendingDoubtPreviewUrl,
    isLive,
    toggleMobileOrientation,
    handleCancelPendingDoubt,
  ]);

  // ---------------- CLASS ENDED ----------------
  // Students see ONLY "Class Ended" + Student Learning Feedback.
  // Strictly NO PDF or PPTX download buttons appear on this immediate post-class screen.
  if (phase === "ended") {
    return (
      <div className="min-h-screen-safe w-full bg-slate-50 flex flex-col justify-center px-4">
        <StudentPostClassFeedback
          sessionId={wbSession?.id || batchScheduleId}
          sessionTitle={scheduleTitle}
          teacherName={teacherName}
        />
      </div>
    );
  }

  // ---------------- ACCESS / CONNECTION ERROR ----------------
  // Set after several consecutive failed by-schedule polls (see the poll
  // effect above) — previously this failure mode retried silently forever
  // with no error ever surfaced, leaving the student on an indefinite blank
  // "waiting" screen with no camera/board and no explanation.
  if (error && phase === "waiting") {
    return (
      <div className="min-h-screen-safe w-full bg-[#0b0d14] flex flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="material-symbols-outlined text-4xl text-rose-400">error</span>
        <p className="text-sm font-semibold text-white max-w-sm">{error}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition"
        >
          Refresh
        </button>
      </div>
    );
  }



  // ---------------- COMPLETE WHITEBOARD STUDIO (ACTIVE FOR ALL STUDENTS ONCE LIVE) ----------------
  return (
    <div
      style={{ height: "100dvh", maxHeight: "100dvh" }}
      className={`fixed inset-0 w-full flex flex-col overflow-hidden select-none z-50 ${isThemeDark ? "bg-[#0b0d14] text-white" : "bg-slate-900 text-slate-100"}`}
    >
      {/* Top Authoritative Studio Header */}
      {/* Phones/tablets have their own compact mobile header below */}
      <header className="h-12 sm:h-14 px-3 sm:px-4 shrink-0 hidden md:flex items-center justify-between border-b border-slate-800/80 bg-[#10131d] z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackClick}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/80 text-xs font-bold transition shadow-xs cursor-pointer"
            title="Leave Live Class"
          >
            <span className="material-symbols-outlined text-base">arrow_back</span>
            <span>Leave Class</span>
          </button>
          <div className="w-8 h-8 rounded-xl overflow-hidden p-0.5 bg-white/5 border border-white/10 shrink-0 hidden xs:flex items-center justify-center">
            <img
              src="/brand/logo.png"
              alt="Atomic Pathshala Logo"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-400 truncate leading-tight">{batchName}</p>
            <h1 className="text-xs sm:text-sm font-bold truncate max-w-[140px] xs:max-w-[200px] sm:max-w-md text-white leading-tight">{scheduleTitle}</h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Status Badge */}
          {/* No LIVE pill while live — the video itself shows it's live. */}
          {isLive ? null : (
            <span className="flex items-center gap-1 text-[10px] sm:text-xs font-bold text-amber-400 border border-amber-500/40 bg-amber-950/60 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              CONNECTING
            </span>
          )}

          {/* Dynamic Timers */}
          {isLive ? (
            <span
              className="hidden sm:inline-flex items-center gap-1 text-xs font-mono font-semibold px-2.5 py-1 rounded-md bg-slate-800/90 border border-slate-700 text-slate-200"
              title={`Class runtime: ${formatDurationFriendly(elapsedSeconds)} since start`}
            >
              <span className="material-symbols-outlined text-xs text-emerald-400">schedule</span>
              Elapsed: {formatHms(elapsedSeconds)} <span className="text-[10px] text-slate-400 font-normal">({formatDurationFriendly(elapsedSeconds)})</span>
            </span>
          ) : secondsUntilStart > 0 ? (
            <span
              className="hidden sm:inline-flex items-center gap-1 text-xs font-mono font-semibold px-2.5 py-1 rounded-md bg-blue-950/60 border border-blue-500/40 text-blue-300"
              title="Time until scheduled class start"
            >
              <span className="material-symbols-outlined text-xs">hourglass_top</span>
              Starts in: {formatDurationFriendly(secondsUntilStart)} ({formatHms(secondsUntilStart)})
            </span>
          ) : null}

          {/* Raise Hand Button */}
          <button
            type="button"
            disabled={handRaiseBusy}
            onClick={toggleHandRaise}
            className={`flex items-center gap-1 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition shadow-sm ${
              handRaised
                ? "bg-amber-500 text-slate-950 ring-2 ring-amber-400/50"
                : "bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            }`}
            title={handRaised ? "Lower Hand" : "Raise Hand to ask Doubt"}
          >
            <span className="material-symbols-outlined text-sm">back_hand</span>
            <span className="hidden xs:inline">{handRaised ? "Raised" : "Raise"}</span>
          </button>

          {/* Mobile Fullscreen Rotate Button */}
          <button
            type="button"
            onClick={toggleMobileOrientation}
            className="lg:hidden flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] sm:text-xs font-semibold border border-slate-700 transition active:scale-95"
            title="Rotate to Landscape Fullscreen"
          >
            <span className="material-symbols-outlined text-sm">screen_rotation</span>
            <span className="text-[10px] uppercase font-bold hidden xs:inline">Rotate</span>
          </button>



          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition border border-slate-700"
            title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
          >
            <span className="material-symbols-outlined text-base">
              {isFullscreen ? "fullscreen_exit" : "fullscreen"}
            </span>
          </button>
        </div>
      </header>

      {/* ========================================================================= */}
      {/* DESKTOP & LAPTOP VIEW (lg and up): Fixed 2-Column Split */}
      {/* ========================================================================= */}
      {/* Only ONE layout is mounted. The other used to stay mounted but
          CSS-hidden, so on a phone the hidden desktop sidebar opened a second
          LiveKit connection with the same identity during a hand-raise call
          (the two kicked each other off: calls wouldn't connect or end
          cleanly) and a second YouTube player downloaded the stream. */}
      {isDesktopViewport && (
      <div className="hidden md:flex flex-1 min-h-0 flex-row p-3 gap-3 overflow-hidden bg-[#0b0d14]">
        {/* Left Main Stage (Whiteboard Canvas / YouTube Player + Overlaid Quiz Drawer) */}
        <div className="flex-1 min-w-0 h-full flex flex-col bg-[#10121d] rounded-2xl border border-slate-800/80 overflow-hidden relative shadow-2xl">
          {/* Presentation Title Banner */}
          <div className="flex items-center justify-between px-4 py-2 bg-[#0a0b12] border-b border-slate-800 text-xs text-slate-400 shrink-0">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-2 font-medium text-slate-300">
                <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                <span>{isYouTube && activeViewMode === "STREAM" ? "Live Stream Broadcast" : "Live Whiteboard & Presentation Stage"}</span>
              </span>

              {/* View Mode Switcher for YouTube Classes */}
              {isYouTube && (
                <div className="flex items-center rounded-lg bg-slate-900 border border-slate-700/80 p-0.5 shadow-xs">
                  <button
                    type="button"
                    onClick={() => setActiveViewMode("STREAM")}
                    className={`flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold transition cursor-pointer ${
                      activeViewMode === "STREAM"
                        ? "bg-red-600 text-white shadow-sm"
                        : "text-slate-400 hover:text-white"
                    }`}
                    title="Watch OBS YouTube Live Stream"
                  >
                    <span className="material-symbols-outlined text-xs">smart_display</span>
                    <span>Live Stream</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveViewMode("WHITEBOARD")}
                    className={`flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold transition cursor-pointer ${
                      activeViewMode === "WHITEBOARD"
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-slate-400 hover:text-white"
                    }`}
                    title="Switch to Interactive Whiteboard Canvas"
                  >
                    <span className="material-symbols-outlined text-xs">draw</span>
                    <span>Whiteboard</span>
                  </button>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {wbSession?.presentationName && (
                <span className="text-[11px] font-mono text-blue-300 bg-blue-950/60 border border-blue-500/30 px-2 py-0.5 rounded">
                  {wbSession.presentationName}
                </span>
              )}
              <span className="text-[10px] font-bold text-slate-500 bg-slate-800/60 px-2 py-0.5 rounded">
                16:9 HD Mirror
              </span>
              <button
                type="button"
                onClick={() => {
                  if (!stageContainerRef.current) return;
                  if (document.fullscreenElement) {
                    document.exitFullscreen().catch(() => {});
                  } else {
                    stageContainerRef.current.requestFullscreen().catch(() => {});
                  }
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[10px] sm:text-[11px] font-semibold border border-slate-700 transition cursor-pointer"
                title="Full Screen Presentation Stage"
              >
                <span className="material-symbols-outlined text-xs">fullscreen</span>
                <span className="hidden sm:inline">Stage Fullscreen</span>
              </button>
            </div>
          </div>

          {/* Canvas Center Stage */}
          <div
            ref={stageContainerRef}
            className="flex-1 min-h-0 w-full relative flex items-center justify-center p-2 bg-[#0d0e16] overflow-hidden"
          >
            {(!isLive || (isYouTube && activeViewMode === "STREAM")) ? (
              <div className="w-full h-full max-w-full max-h-full aspect-video flex items-center justify-center">
                <YouTubeLivePlayer
                  silenced={isApprovedSpeaker || teacherAudioConnected || teacherVideoConnected}
                  shareUrl={typeof window !== "undefined" ? `${window.location.origin}/live-class/${batchScheduleId}` : undefined}
                  youtubeVideoId={wbSession?.youtubeVideoId ?? null}
                  title={scheduleTitle}
                  subject={subject || batchName}
                  educatorName={teacherName}
                  thumbnailUrl={classThumbnailUrl}
                  scheduledStart={wbSession?.scheduledStart || scheduleTimes?.startTime}
                  livePhase={isLive ? "LIVE" : "PREPARING"}
                  onRefresh={checkStreamStatus}
                />
              </div>
            ) : isDesktopViewport ? (
              <StudentWhiteboardMirror
                ref={mirrorRef}
                boardBackground={boardBackground}
                boardEmpty={boardEmpty}
                isLive={isLive}
                objects={boardObjects}
              />
            ) : null}



            {/* In Stage Fullscreen: Floating chat toggle + overlay drawer */}
            <div className="absolute top-3 right-3 z-30 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFullscreenOverlayChat((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700/80 shadow-2xl backdrop-blur-md text-xs font-bold transition active:scale-95 cursor-pointer"
                title="Toggle chat in fullscreen"
              >
                <span className="material-symbols-outlined text-sm text-blue-400">chat</span>
                <span>{fullscreenOverlayChat ? "Hide Chat" : "Live Chat"}</span>
              </button>
            </div>
            {fullscreenOverlayChat && (
              <div className="absolute right-0 top-0 bottom-0 w-80 max-w-[90vw] z-40 bg-[#10121d]/95 backdrop-blur-xl border-l border-slate-800 shadow-2xl flex flex-col animate-in slide-in-from-right duration-200">
                <div className="flex items-center justify-between px-3 py-2 bg-[#0a0b12] border-b border-slate-800 shrink-0">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-sm text-blue-400">chat</span>
                    Live Chat
                  </span>
                  <button
                    type="button"
                    onClick={() => setFullscreenOverlayChat(false)}
                    className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-sm">close</span>
                  </button>
                </div>
                <StudentEngagementPanel
                  wbSessionId={wbSession?.id || batchScheduleId}
                  currentUserId={currentUserId}
                  isThemeDark={isThemeDark}
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                  quiz={quiz}
                  quizError={quizError}
                  mySelection={mySelection}
                  remainingSec={remainingSec}
                  submitAnswer={submitAnswer}
                  submittingAnswer={submittingAnswer}
                  quizDismissed={quizDismissed}
                  setQuizDismissed={setQuizDismissed}
                  handRaised={handRaised}
                  handRaiseBusy={handRaiseBusy}
                  participationType={participationType}
                  onToggleHandRaise={handleRaiseHandClick}
                  onSubmitHandRaise={submitHandRaise}
                  doubtImageInputRef={doubtImageInputRef}
                  onDoubtImageSelected={handleDoubtImageSelected}
                  uploadingDoubtImage={uploadingDoubtImage}
                  doubtImageError={doubtImageError}
                  pendingDoubtPreviewUrl={pendingDoubtPreviewUrl}
                  pendingDoubtNote={pendingDoubtNote}
                  onNoteChange={setPendingDoubtNote}
                  onConfirmSendDoubt={handleConfirmSendDoubt}
                  onCancelPendingDoubt={handleCancelPendingDoubt}
                />
              </div>
            )}
          </div>
        </div>

        {/* Right Fixed Sidebar (Teacher Video on Top + Live Chat Console on Bottom) */}
        <aside className="w-80 xl:w-88 h-full shrink-0 flex flex-col bg-[#10121d] rounded-2xl border border-slate-800/80 overflow-hidden shadow-2xl">
          <div className="flex items-center px-3 py-2 bg-[#0a0b12] border-b border-slate-800/80 shrink-0">
            <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <span className="material-symbols-outlined text-sm text-blue-400">chat</span>
              Live Chat & Questions
            </span>
          </div>
          {/* Every class is a YouTube class now: there is no LiveKit class video. This
              tile exists only while this student is on a call with the teacher. */}
          {!isYouTube && (isAppVideoClass || isApprovedSpeaker || teacherAudioConnected || teacherVideoConnected) ? (
            <div className="w-full shrink-0 border-b border-[#2d2e3b] p-3 bg-[#13151f]">
              <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-slate-700/80 bg-black shadow-lg">
                <VideoStrip
                  whiteboardSessionId={wbSession?.id || batchScheduleId}
                  variant="panel"
                  role="STUDENT"
                  teacherName={teacherName}
                  isApprovedSpeaker={isApprovedSpeaker}
                  speakerRequestType={speakerRequestType}
                  speakerToken={speakerToken}
                  teacherAudioConnected={teacherAudioConnected}
                  teacherVideoConnected={teacherVideoConnected}
                  teacherConnectionToken={teacherConnectionToken}
                  onEndCall={handleEndCall}
                />
              </div>
            </div>
          ) : (isApprovedSpeaker || teacherAudioConnected || teacherVideoConnected) ? (
            // YouTube class: the class is on the YouTube player, so only the
            // call itself mounts here — teacher's voice + a visible mic /
            // camera / end dock. (It used to sit in a display:none box, which
            // hid the student's own call controls on laptops.)
            <VideoStrip
              whiteboardSessionId={wbSession?.id || batchScheduleId}
              variant="panel"
              role="STUDENT"
              teacherName={teacherName}
              isApprovedSpeaker={isApprovedSpeaker}
              speakerRequestType={speakerRequestType}
              speakerToken={speakerToken}
              teacherAudioConnected={teacherAudioConnected}
              teacherVideoConnected={teacherVideoConnected}
              teacherConnectionToken={teacherConnectionToken}
              onEndCall={handleEndCall}
              callOnly
            />
          ) : null}

          {/* Approved Speaker Banner */}
          {isApprovedSpeaker && (
            <div className="mx-3 my-2 bg-emerald-950/80 border border-emerald-500/60 rounded-xl px-3 py-1.5 flex items-center justify-between text-xs text-emerald-200 font-bold shrink-0">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                Speaking Active
              </span>
              <span className="text-[10px] text-emerald-400 font-normal">Mic Connected</span>
            </div>
          )}

          {/* Teacher-Connected Banner — informational only, no accept/reject
              (same as hand-raise approval above, the teacher's action is
              already authoritative by the time this fires). */}
          {(teacherAudioConnected || teacherVideoConnected) && (
            <div className="mx-3 my-2 bg-blue-950/80 border border-blue-500/60 rounded-xl px-3 py-1.5 flex items-center justify-between text-xs text-blue-200 font-bold shrink-0">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
                {teacherVideoConnected ? "Teacher connected your camera & mic" : "Teacher connected your mic"}
              </span>
              <span className="text-[10px] text-blue-400 font-normal">
                {teacherVideoConnected ? "Camera + Mic" : "Mic Only"}
              </span>
            </div>
          )}

          <StudentEngagementPanel
            wbSessionId={wbSession?.id || batchScheduleId}
            currentUserId={currentUserId}
            isThemeDark={isThemeDark}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            quiz={quiz}
            quizError={quizError}
            mySelection={mySelection}
            remainingSec={remainingSec}
            submitAnswer={submitAnswer}
            submittingAnswer={submittingAnswer}
            quizDismissed={quizDismissed}
            setQuizDismissed={setQuizDismissed}
            handRaised={handRaised}
            handRaiseBusy={handRaiseBusy}
            participationType={participationType}
            onToggleHandRaise={handleRaiseHandClick}
            onSubmitHandRaise={submitHandRaise}
            doubtImageInputRef={doubtImageInputRef}
            onDoubtImageSelected={handleDoubtImageSelected}
            uploadingDoubtImage={uploadingDoubtImage}
            doubtImageError={doubtImageError}
            pendingDoubtPreviewUrl={pendingDoubtPreviewUrl}
            pendingDoubtNote={pendingDoubtNote}
            onNoteChange={setPendingDoubtNote}
            onConfirmSendDoubt={handleConfirmSendDoubt}
            onCancelPendingDoubt={handleCancelPendingDoubt}
          />
        </aside>
      </div>
      )}

      {/* ========================================================================= */}
      {/* MOBILE & TABLET VIEW (< lg): Top Video/Canvas Stage + Bottom Tabbed Console */}
      {/* ========================================================================= */}
      {/* ========================================================================= */}
      {/* MOBILE & TABLET VIEW (< lg): Fullscreen Landscape / Tabbed Portrait View */}
      {/* ========================================================================= */}
      {!isDesktopViewport && (
      <div className={`md:hidden flex-1 min-h-0 flex flex-col ls:flex-row overflow-hidden bg-[#0b0d14] relative ${
        mobileLandscapeActive ? "fixed inset-0 z-[80] w-screen h-screen bg-black" : ""
      }`}>
        {/* Mobile Top Header (Portrait only) */}
        {!mobileLandscapeActive && (
          <header className="h-11 px-3 shrink-0 flex items-center justify-between border-b border-slate-800/80 bg-[#10131d] z-20">
            <button
              type="button"
              onClick={onBackClick}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
              title="Leave Live Class"
            >
              <span className="material-symbols-outlined text-sm">arrow_back</span>
              <span>Leave</span>
            </button>
            <div className="min-w-0 flex-1 px-2 text-center">
              <p className="text-[11px] font-bold text-white truncate">{scheduleTitle}</p>
            </div>
            <div className="shrink-0">
              {isLive ? (
                <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-950/60 border border-emerald-500/40 px-2 py-0.5 rounded-full">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE
                </span>
              ) : (
                <span className="text-[10px] font-bold text-amber-400 bg-amber-950/60 border border-amber-500/40 px-2 py-0.5 rounded-full">
                  CONNECTING
                </span>
              )}
            </div>
          </header>
        )}

        {/* Mobile Media Area: In portrait takes top 40-45dvh; in LANDSCAPE takes 100% FULL SCREEN */}
        <div className={`w-full aspect-video ${
          mobileLandscapeActive
            ? "w-full h-full max-h-full border-0"
            : "max-h-[45vh] border-b border-slate-800/80"
        } ls:w-auto ls:flex-1 ls:min-w-0 ls:h-full ls:max-h-full ls:aspect-auto shrink-0 bg-black relative flex items-center justify-center overflow-hidden ls:border-0`}>
          {isYouTube ? (
            <div className="relative w-full h-full flex items-center justify-center">
              <YouTubeLivePlayer
                silenced={isApprovedSpeaker || teacherAudioConnected || teacherVideoConnected}
                shareUrl={typeof window !== "undefined" ? `${window.location.origin}/live-class/${batchScheduleId}` : undefined}
                onFullscreen={toggleMobileOrientation}
                youtubeVideoId={wbSession?.youtubeVideoId ?? null}
                title={scheduleTitle}
                subject={subject || batchName}
                educatorName={teacherName}
                thumbnailUrl={classThumbnailUrl}
                scheduledStart={wbSession?.scheduledStart || scheduleTimes?.startTime}
                livePhase={isLive ? "LIVE" : "PREPARING"}
                onRefresh={checkStreamStatus}
              />
              {mobileLandscapeActive && (
                <div className="absolute top-3 left-3 z-30 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleMobileOrientation}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/20 text-xs font-semibold backdrop-blur-md shadow-xl cursor-pointer"
                    title="Exit Landscape"
                  >
                    <span className="material-symbols-outlined text-sm">fullscreen_exit</span>
                    <span>Exit</span>
                  </button>
                  <button
                    type="button"
                    onClick={onBackClick}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-red-950/80 hover:bg-red-900 text-red-200 border border-red-500/40 text-xs font-bold backdrop-blur-md shadow-xl cursor-pointer"
                    title="Leave Live Class"
                  >
                    <span className="material-symbols-outlined text-sm">arrow_back</span>
                    <span>Leave</span>
                  </button>
                </div>
              )}

              {/* Teacher's camera is already baked into the YouTube video via
                  OBS, so this stays hidden the rest of the time — it only
                  appears for the on-demand LiveKit audio connection while a
                  hand raise (or teacher-connect) is actively granted. */}
              {(isApprovedSpeaker || teacherAudioConnected || teacherVideoConnected) && (
                <div
                  className={`absolute ${
                    mobileCamCorner === "top-right"
                      ? "top-2 right-2"
                      : mobileCamCorner === "bottom-right"
                      ? "bottom-2 right-2"
                      : mobileCamCorner === "bottom-left"
                      ? "bottom-2 left-2"
                      : "top-2 left-2"
                  } w-28 xs:w-32 aspect-video rounded-lg overflow-hidden border border-emerald-500/60 shadow-xl bg-[#10121d] z-20 transition-all duration-200`}
                >
                  <button
                    type="button"
                    onClick={toggleMobileCamCorner}
                    className="absolute top-1 right-1 z-30 w-5 h-5 rounded bg-black/60 hover:bg-black/80 text-white/90 flex items-center justify-center text-[10px]"
                    title="Reposition camera to next corner"
                  >
                    <span className="material-symbols-outlined text-xs">sync_alt</span>
                  </button>
                  <VideoStrip
                    whiteboardSessionId={wbSession?.id || batchScheduleId}
                    variant="panel"
                    role="STUDENT"
                    teacherName={teacherName}
                    isApprovedSpeaker={isApprovedSpeaker}
                    speakerRequestType={speakerRequestType}
                    speakerToken={speakerToken}
                    teacherAudioConnected={teacherAudioConnected}
                    teacherVideoConnected={teacherVideoConnected}
                    teacherConnectionToken={teacherConnectionToken}
                    onEndCall={handleEndCall}
                    compact
                  />
                </div>
              )}
            </div>
          ) : !isDesktopViewport ? (
            <div className="relative aspect-[16/9] w-full h-full max-w-full max-h-full overflow-hidden flex items-center justify-center">
              <StudentWhiteboardMirror
                ref={mirrorRef}
                boardBackground={boardBackground}
                boardEmpty={boardEmpty}
                isLive={isLive}
                objects={boardObjects}
              />
              {/* Only while this student is on a call with the teacher (no LiveKit class video). */}
              {!isYouTube && (isAppVideoClass || isApprovedSpeaker || teacherAudioConnected || teacherVideoConnected) && (
                <div
                  className={`absolute ${
                    mobileCamCorner === "top-right"
                      ? "top-2 right-2"
                      : mobileCamCorner === "bottom-right"
                      ? "bottom-2 right-2"
                      : mobileCamCorner === "bottom-left"
                      ? "bottom-2 left-2"
                      : "top-2 left-2"
                  } w-28 xs:w-32 aspect-video rounded-lg overflow-hidden border border-blue-500/60 shadow-xl bg-[#10121d] z-20 transition-all duration-200`}
                >
                  <button
                    type="button"
                    onClick={toggleMobileCamCorner}
                    className="absolute top-1 right-1 z-30 w-5 h-5 rounded bg-black/60 hover:bg-black/80 text-white/90 flex items-center justify-center text-[10px]"
                    title="Reposition camera to next corner"
                  >
                    <span className="material-symbols-outlined text-xs">sync_alt</span>
                  </button>
                  <VideoStrip
                    whiteboardSessionId={wbSession?.id || batchScheduleId}
                    variant="panel"
                    role="STUDENT"
                    teacherName={teacherName}
                    isApprovedSpeaker={isApprovedSpeaker}
                    speakerRequestType={speakerRequestType}
                    speakerToken={speakerToken}
                    teacherAudioConnected={teacherAudioConnected}
                    teacherVideoConnected={teacherVideoConnected}
                    teacherConnectionToken={teacherConnectionToken}
                    onEndCall={handleEndCall}
                  />
                </div>
              )}
            </div>
          ) : null}

          {/* Landscape with the chat hidden: a small pill brings it back */}
          {!mobileLandscapeShowChat && (
          <button
            type="button"
            onClick={() => setMobileLandscapeShowChat(true)}
            className="hidden ls:flex items-center gap-1.5 absolute bottom-3 right-3 z-30 px-3 py-1.5 rounded-full bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700/80 shadow-2xl backdrop-blur-md text-xs font-bold transition active:scale-95 cursor-pointer"
          >
            <span className="material-symbols-outlined text-sm text-blue-400">chat</span>
            <span>Chat & Polls</span>
            {quiz && quiz.status === "ACTIVE" && !quizDismissed && (
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
            )}
          </button>
          )}
        </div>

        {/* In pt: normal bottom half console. In ls: floating slide-in drawer when requested */}
        <div
          className={`flex-1 min-h-0 bg-[#10121d] overflow-hidden ${
            mobileLandscapeShowChat
              ? "ls:w-72 ls:max-w-[40vw] ls:shrink-0 ls:border-l ls:border-slate-800 flex flex-col"
              : "pt:flex ls:hidden"
          }`}
        >
          {/* Header in landscape drawer to allow closing */}
          <div className="hidden ls:flex items-center justify-between px-3 py-2 bg-[#0a0b12] border-b border-slate-800 shrink-0">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <span className="material-symbols-outlined text-sm text-blue-400">forum</span>
              Live Interaction
            </span>
            <button
              type="button"
              onClick={() => setMobileLandscapeShowChat(false)}
              className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition cursor-pointer"
              title="Hide chat"
            >
              <span className="material-symbols-outlined text-sm">close</span>
            </button>
          </div>

          <StudentEngagementPanel
            wbSessionId={wbSession?.id || batchScheduleId}
            currentUserId={currentUserId}
            isThemeDark={isThemeDark}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            quiz={quiz}
            quizError={quizError}
            mySelection={mySelection}
            remainingSec={remainingSec}
            submitAnswer={submitAnswer}
            submittingAnswer={submittingAnswer}
            quizDismissed={quizDismissed}
            setQuizDismissed={setQuizDismissed}
            handRaised={handRaised}
            handRaiseBusy={handRaiseBusy}
            participationType={participationType}
            onToggleHandRaise={handleRaiseHandClick}
            onSubmitHandRaise={submitHandRaise}
            doubtImageInputRef={doubtImageInputRef}
            onDoubtImageSelected={handleDoubtImageSelected}
            uploadingDoubtImage={uploadingDoubtImage}
            doubtImageError={doubtImageError}
            pendingDoubtPreviewUrl={pendingDoubtPreviewUrl}
            pendingDoubtNote={pendingDoubtNote}
            onNoteChange={setPendingDoubtNote}
            onConfirmSendDoubt={handleConfirmSendDoubt}
            onCancelPendingDoubt={handleCancelPendingDoubt}
          />
        </div>
      </div>
      )}

      {/* THE poll layer — the only place a live poll is drawn on the student
          screen, in every class mode: fixed to the screen, deduplicated by
          poll id (videoPollData is one poll at most). */}
      <VideoPollOverlay
        fixedLayer
        poll={videoPollData}
        onVote={submitAnswer}
        onDismiss={() => setQuizDismissed(true)}
        voting={submittingAnswer}
        error={quizError}
      />
      {/* Android External YouTube Floating Poll Permission & Settings Modal (PART 4) */}
      {showOverlayModal && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-sm bg-[#11131f] border border-[#272b3c] rounded-2xl shadow-2xl p-5 text-white flex flex-col gap-3.5">
            <div className="flex items-center justify-between border-b border-[#232738] pb-2.5">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-amber-400 text-xl">picture_in_picture_alt</span>
                <h3 className="text-sm font-bold text-gray-100">YouTube Floating Poll</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOverlayModal(false)}
                className="p-1 rounded text-gray-400 hover:text-white"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            <p className="text-xs text-gray-300 leading-relaxed">
              When watching the live class in the external YouTube app, enable <strong>Display over other apps</strong> so live polls float directly on your screen without interrupting video playback.
            </p>

            <div className="flex items-center justify-between p-3 rounded-xl bg-[#171a28] border border-[#2b3044]">
              <span className="text-xs font-semibold text-gray-200">Overlay Permission:</span>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                  overlayPermissionGranted
                    ? "bg-emerald-950/60 text-emerald-400 border-emerald-800"
                    : "bg-amber-950/60 text-amber-400 border-amber-800"
                }`}
              >
                {overlayPermissionGranted ? "✓ Enabled" : "Not Enabled"}
              </span>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowOverlayModal(false)}
                className="flex-1 py-2 rounded-xl bg-[#1d2132] text-xs font-bold text-gray-300"
              >
                Close
              </button>
              {!overlayPermissionGranted ? (
                <button
                  type="button"
                  onClick={async () => {
                    await requestOverlayPermission();
                    setTimeout(async () => {
                      const granted = await checkOverlayPermission();
                      setOverlayPermissionGranted(granted);
                    }, 1200);
                  }}
                  className="flex-1 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition shadow-xs"
                >
                  Grant Permission
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowOverlayModal(false)}
                  className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
                >
                  Ready to Use
                </button>
              )}
            </div>
          </div>
        </div>
      )}


      {/* Quiz leaderboard published by the teacher */}
      {publishedLeaderboard && (
        <LeaderboardPopup leaderboard={publishedLeaderboard} onClose={closeLeaderboard} currentStudentId={currentUserId} />
      )}

      {/* Leave Class Confirmation Dialog */}
      {confirmingLeave && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-sm bg-[#11131f] border border-slate-700/80 rounded-2xl p-5 shadow-2xl text-white space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <span className="material-symbols-outlined text-xl">logout</span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Leave Live Class?</h3>
                <p className="text-xs text-slate-400">Your class will continue for other students.</p>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              You can return to this class at any time while it is in session.
            </p>
            <div className="flex items-center gap-2.5 pt-1">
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
                className="flex-1 py-2 px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition shadow-md shadow-red-600/30 cursor-pointer"
              >
                Leave Class
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

