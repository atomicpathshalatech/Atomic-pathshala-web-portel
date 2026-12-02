"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Video,
  FileText,
  HelpCircle,
  Plus,
  Play,
  Calendar,
  Clock,
  MoreVertical,
  Edit2,
  Trash2,
  Upload,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Layers,
  Sparkles,
  BookOpen,
  X,
  FileUp,
  Share2,
  ShieldCheck,
} from "lucide-react";
import { LectureItem } from "./ChapterLecturesTab";
import { DppItem } from "./ChapterDppsTab";
import { TestItem } from "./ChapterTestsTab";
import { ChapterReviewHistoryTimeline, ReviewHistoryItem } from "./ChapterReviewHistoryTimeline";
import { formatISTDate, formatISTTime, computeISTScheduleDates } from "@/lib/date-utils";
import { canTeacherStartClass } from "@/lib/schedule/access-rules";
import { uploadFileToR2 } from "@/lib/storage/upload-client";

const NOTES_MAX_BYTES = 50 * 1024 * 1024;
import { UnifiedStartClassModal } from "./UnifiedStartClassModal";

export interface UnifiedChapterScheduleTimelineProps {
  chapterId: string;
  chapterTitle: string;
  chapterMedium: string;
  chapterStatus: string;
  initialLectures: LectureItem[];
  initialDpps: DppItem[];
  initialTests: TestItem[];
  /** The chapter's subject — sets a new chapter test's default number of questions (Biology 90, else 45). */
  subjectTitle?: string;
  canEdit: boolean;
  /** Old classes (YouTube link) — only for whoever manages the schedule. */
  canManageSchedule?: boolean;
  /** Batches the chapter is in (its tests reach their students), all batches, and who may add more. */
  chapterBatches?: { id: string; name: string }[];
  batchOptions?: { id: string; name: string }[];
  canAssignBatches?: boolean;
  reviews?: ReviewHistoryItem[];
  assignedBatches?: { id: string; name: string }[];
}

export type TimelineFilter = "ALL" | "LECTURES" | "DPPS" | "TESTS";

interface TimelineEntry {
  id: string;
  type: "LECTURE" | "DPP" | "TEST";
  itemIndex: number;
  title: string;
  subtitle?: string;
  badge?: string;
  status: string;
  dateStr?: string;
  timeStr?: string;
  durationMin?: number | null;
  lectureData?: LectureItem;
  dppData?: DppItem;
  testData?: TestItem;
}

/** "2026-10-15T14:00" in this computer's time, for <input type="datetime-local">. */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function UnifiedChapterScheduleTimeline({
  chapterId,
  chapterTitle,
  chapterMedium,
  chapterStatus,
  initialLectures,
  initialDpps,
  initialTests,
  subjectTitle,
  canEdit,
  canManageSchedule = false,
  chapterBatches = [],
  batchOptions = [],
  canAssignBatches = false,
  reviews = [],
  assignedBatches = [],
}: UnifiedChapterScheduleTimelineProps) {
  const router = useRouter();

  const [lectures, setLectures] = useState<LectureItem[]>(initialLectures);
  const [dpps, setDpps] = useState<DppItem[]>(initialDpps);
  const [tests, setTests] = useState<TestItem[]>(initialTests);
  const [activeFilter, setActiveFilter] = useState<TimelineFilter>("ALL");
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [clientNow, setClientNow] = useState<Date>(() => new Date());

  React.useEffect(() => {
    const timer = setInterval(() => setClientNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);

  // Modals state
  const [startClassTarget, setStartClassTarget] = useState<LectureItem | null>(null);
  const [showAddLectureModal, setShowAddLectureModal] = useState(false);
  const [editingLecture, setEditingLecture] = useState<LectureItem | null>(null);
  const [notesModalLecture, setNotesModalLecture] = useState<LectureItem | null>(null);

  const [showAddDppModal, setShowAddDppModal] = useState(false);
  const [editingDpp, setEditingDpp] = useState<DppItem | null>(null);

  const [showAddTestModal, setShowAddTestModal] = useState(false);
  const [editingTest, setEditingTest] = useState<TestItem | null>(null);

  // Audit modal state
  const [showAuditModal, setShowAuditModal] = useState(false);

  // Delete modal state
  const [itemToDelete, setItemToDelete] = useState<{
    type: "LECTURE" | "DPP" | "TEST";
    id: string;
    title: string;
  } | null>(null);

  // Form states - Lecture
  const [lecTitle, setLecTitle] = useState("");
  const [lecScheduledDate, setLecScheduledDate] = useState<string>(
    new Date().toISOString().split("T")[0] || ""
  );
  const [lecStartTime, setLecStartTime] = useState("10:00");
  const [lecOrder, setLecOrder] = useState<number>(lectures.length + 1);
  const [lecLanguage, setLecLanguage] = useState(
    chapterMedium === "HINDI" ? "Hindi" : chapterMedium === "HINGLISH" ? "Hinglish" : "English"
  );
  const [lecVideoUrl, setLecVideoUrl] = useState("");
  // The class's YouTube live stream (scheduled / unlisted on YouTube) — whoever manages the schedule saves it here; the teacher then only presses Start.
  const [lecLiveLink, setLecLiveLink] = useState("");
  const [lecDuration, setLecDuration] = useState<number>(90);
  // Once a chapter has been submitted its classes are already in the batch
  // timetable, and it isn't submitted again — so a lecture added later gets
  // its own date, time and duration right here.
  const chapterIsScheduled = ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "PUBLISHED"].includes(chapterStatus);
  // A class may be moved only while it's still ahead (not taken, not
  // cancelled, start time not passed) — the server enforces the same rule.
  const lectureStillAhead = (lec: LectureItem | null) => {
    if (!lec) return true;
    if (["COMPLETED", "LIVE", "CANCELLED"].includes(lec.status)) return false;
    if (!lec.scheduledDate) return true;
    const { startsAt } = computeISTScheduleDates(new Date(lec.scheduledDate), lec.startTime || "10:00", lec.durationMin || 60);
    return startsAt.getTime() > Date.now();
  };
  // LECTURE: just the lecture (its date/time/duration come from the chapter's
  // weekday schedule on submit). OLD_CLASS: a past class from a YouTube link —
  // its date/time are when it was taught, its length comes from the video.
  const [lecMode, setLecMode] = useState<"LECTURE" | "OLD_CLASS">("LECTURE");
  const showLiveTiming = lecMode === "LECTURE" && (editingLecture ? Boolean(editingLecture.scheduledDate) : chapterIsScheduled);
  const timingLocked = lecMode === "LECTURE" && Boolean(editingLecture) && !lectureStillAhead(editingLecture);
  const [notesUrl, setNotesUrl] = useState("");
  // Notes are uploaded as a PDF file here (not pasted as a link).
  const [notesFile, setNotesFile] = useState<File | null>(null);
  const [notesProgress, setNotesProgress] = useState<number | null>(null);

  // Form states - DPP
  const [dppName, setDppName] = useState("");
  const [dppLevel, setDppLevel] = useState<number>(1);
  const [dppDifficulty, setDppDifficulty] = useState<"EASY" | "MEDIUM" | "HARD">("MEDIUM");
  const [dppTimeMin, setDppTimeMin] = useState<number>(30);
  const [dppCorrect, setDppCorrect] = useState<number>(4);
  const [dppIncorrect, setDppIncorrect] = useState<number>(-1);
  const [dppInstructions, setDppInstructions] = useState("");

  // Form states - Test
  const [testName, setTestName] = useState("");
  const [testDurationMin, setTestDurationMin] = useState<number>(60);
  const [testCorrect, setTestCorrect] = useState<number>(4);
  const [testIncorrect, setTestIncorrect] = useState<number>(-1);
  const [testExamType, setTestExamType] = useState("NEET");
  const [testInstructions, setTestInstructions] = useState("");
  // When the test is held ("datetime-local" text) and how many questions it has.
  const [testOpenTime, setTestOpenTime] = useState("");
  const [testQuestionCount, setTestQuestionCount] = useState<number>(45);
  const defaultQuestionCount = /bio|botany|zoology/i.test(subjectTitle ?? "") ? 90 : 45;
  // Batches whose students get the test (starts with the batches the chapter is already in).
  const [testBatchIds, setTestBatchIds] = useState<string[]>(() => chapterBatches.map((b) => b.id));
  const [linkedBatchIds, setLinkedBatchIds] = useState<string[]>(() => chapterBatches.map((b) => b.id));

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // Construct interleaved unified schedule sequence
  const unifiedTimeline: TimelineEntry[] = useMemo(() => {
    const entries: TimelineEntry[] = [];
    const maxItems = Math.max(lectures.length, dpps.length);

    let seqCounter = 1;

    for (let i = 0; i < maxItems; i++) {
      // 1. Lecture item for this sequence
      const lec = lectures[i];
      if (lec) {
        let dateFormatted = "";
        let timeFormatted = "";

        if (lec.scheduledDate || lec.startTime) {
          const { startsAt, endsAt } = computeISTScheduleDates(
            lec.scheduledDate,
            lec.startTime,
            lec.durationMin || 60
          );
          if (lec.scheduledDate) {
            dateFormatted = formatISTDate(startsAt);
          }
          if (lec.startTime) {
            timeFormatted = `${formatISTTime(startsAt)} – ${formatISTTime(endsAt)} (IST)`;
          }
        }

        entries.push({
          id: `lec-${lec.id}`,
          type: "LECTURE",
          itemIndex: seqCounter++,
          title: lec.title,
          subtitle: lec.slidesUrl ? "Class Notes Attached" : undefined,
          status: lec.status || "SCHEDULED",
          dateStr: dateFormatted || undefined,
          timeStr: timeFormatted || undefined,
          durationMin: lec.durationMin || 60,
          lectureData: lec,
        });
      }

      // 2. Corresponding DPP for this sequence
      const dpp = dpps[i];
      if (dpp) {
        entries.push({
          id: `dpp-${dpp.id}`,
          type: "DPP",
          itemIndex: seqCounter++,
          title: dpp.name,
          subtitle: `${dpp._count?.questions || 0} Questions • +${dpp.correctMarks} / ${dpp.incorrectMarks}`,
          badge: dpp.difficulty,
          status: dpp.status || "ACTIVE",
          durationMin: dpp.estimatedTimeMin,
          dppData: dpp,
        });
      }
    }

    // 3. Append Chapter Tests
    tests.forEach((t) => {
      entries.push({
        id: `test-${t.id}`,
        type: "TEST",
        itemIndex: seqCounter++,
        title: t.name,
        subtitle: `${t.questionCount ? `${t.questionCount} questions • ` : ""}${t.durationMin} mins • +${t.correctMarks} / ${t.incorrectMarks}${
          t.status === "DRAFT" && t.openTime && new Date(t.openTime).getTime() > Date.now()
            ? " • Scheduled — questions can be changed until then"
            : t.status === "DRAFT" && t.openTime
            ? " • Not published — no questions"
            : ""
        }`,
        badge: t.examType || "NEET",
        status: t.status || "SCHEDULED",
        ...(t.openTime && { dateStr: formatISTDate(new Date(t.openTime)), timeStr: formatISTTime(new Date(t.openTime)) }),
        durationMin: t.durationMin,
        testData: t,
      });
    });

    return entries;
  }, [lectures, dpps, tests]);

  // Filtered entries
  const filteredTimeline = useMemo(() => {
    if (activeFilter === "LECTURES") return unifiedTimeline.filter((t) => t.type === "LECTURE");
    if (activeFilter === "DPPS") return unifiedTimeline.filter((t) => t.type === "DPP");
    if (activeFilter === "TESTS") return unifiedTimeline.filter((t) => t.type === "TEST");
    return unifiedTimeline;
  }, [unifiedTimeline, activeFilter]);

  // Schedule Summary Calculation
  const scheduleSummary = useMemo(() => {
    let startDate: Date | undefined;
    let endDate: Date | undefined;
    let totalMins = 0;

    lectures.forEach((l) => {
      if (l.durationMin) totalMins += l.durationMin;
      if (l.scheduledDate) {
        const d = new Date(l.scheduledDate);
        if (!startDate || d < startDate) startDate = d;
        if (!endDate || d > endDate) endDate = d;
      }
    });

    let dateRange = "Active Academic Schedule";
    if (startDate instanceof Date && endDate instanceof Date) {
      const sStr = startDate.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
      const eStr = endDate.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
      dateRange = `${sStr} - ${eStr}`;
    }

    const totalHours = (totalMins / 60).toFixed(1);

    return {
      dateRange,
      totalHours: Number(totalHours) > 0 ? `${totalHours} hrs` : `${lectures.length * 1.5} hrs`,
      lessonCount: `${lectures.length} lessons`,
    };
  }, [lectures]);

  // Handle Create Lecture
  const handleCreateLecture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lecTitle.trim()) {
      setFormError("Please enter lecture title.");
      return;
    }
    if (lecMode === "OLD_CLASS" && (!lecVideoUrl.trim() || !lecScheduledDate)) {
      setFormError("Paste the YouTube link and the date the class was taught.");
      return;
    }
    if (showLiveTiming) {
      if (!lecScheduledDate || !lecStartTime) {
        setFormError("Pick the class date and time.");
        return;
      }
      const { startsAt } = computeISTScheduleDates(new Date(lecScheduledDate), lecStartTime, lecDuration);
      if (startsAt.getTime() <= Date.now()) {
        setFormError("Pick a date and time in the future.");
        return;
      }
    }
    setSubmitting(true);
    setFormError("");

    try {
      const res = await fetch(`/api/team/chapters/${chapterId}/lectures`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          lecMode === "OLD_CLASS"
            ? {
                title: lecTitle.trim(),
                scheduledDate: lecScheduledDate ? new Date(lecScheduledDate).toISOString() : null,
                startTime: lecStartTime || null,
                language: lecLanguage,
                order: Number(lecOrder) || lectures.length + 1,
                videoUrl: lecVideoUrl.trim(),
              }
            : {
                title: lecTitle.trim(),
                language: lecLanguage,
                order: Number(lecOrder) || lectures.length + 1,
                ...(showLiveTiming && {
                  scheduledDate: new Date(lecScheduledDate).toISOString(),
                  startTime: lecStartTime,
                  durationMin: lecDuration,
                }),
                ...(canManageSchedule && lecLiveLink.trim() && { liveYoutubeUrl: lecLiveLink.trim() }),
              }
        ),
      });
      const json = await res.json();
      if (json.success && json.data?.liveLinkError) toast.error(json.data.liveLinkError);
      if (!json.success) {
        setFormError(json.error || "Failed to schedule lecture.");
        return;
      }

      setLectures((prev) => [...prev, json.data.lecture]);
      setShowAddLectureModal(false);
      setLecVideoUrl("");
      toast.success(
        lecMode === "OLD_CLASS"
          ? "Old class recording added successfully!"
          : showLiveTiming
          ? "Lecture added and scheduled in the batch timetable."
          : "Lecture added — it is scheduled when you submit the chapter."
      );
      router.refresh();
    } catch (err: any) {
      setFormError(err.message || "Network error");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Edit Lecture
  const handleUpdateLecture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLecture || !lecTitle.trim()) return;
    setSubmitting(true);
    setFormError("");

    try {
      const res = await fetch(`/api/team/chapters/${chapterId}/lectures/${editingLecture.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          lecMode === "OLD_CLASS"
            ? {
                title: lecTitle.trim(),
                scheduledDate: lecScheduledDate ? new Date(lecScheduledDate).toISOString() : null,
                startTime: lecStartTime || null,
                language: lecLanguage,
                videoUrl: lecVideoUrl.trim(),
              }
            : {
                title: lecTitle.trim(),
                language: lecLanguage,
                // Timing is sent only while the class can still be moved.
                ...(showLiveTiming && !timingLocked && {
                  scheduledDate: new Date(lecScheduledDate).toISOString(),
                  startTime: lecStartTime,
                  durationMin: lecDuration,
                }),
                ...(canManageSchedule && !timingLocked && { liveYoutubeUrl: lecLiveLink.trim() }),
              }
        ),
      });
      const json = await res.json();
      if (!json.success) {
        setFormError(json.error || "Failed to update lecture.");
        return;
      }

      setLectures((prev) =>
        prev.map((l) => (l.id === editingLecture.id ? json.data.lecture : l))
      );
      setEditingLecture(null);
      setLecVideoUrl("");
      toast.success("Lecture updated successfully!");
      router.refresh();
    } catch (err: any) {
      setFormError(err.message || "Network error");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Notes PDF
  const handleSaveNotes = async (e: React.FormEvent, remove = false) => {
    e.preventDefault();
    if (!notesModalLecture) return;
    if (!remove) {
      if (!notesFile) {
        setFormError("Choose the notes PDF to upload.");
        return;
      }
      if (notesFile.type !== "application/pdf" && !notesFile.name.toLowerCase().endsWith(".pdf")) {
        setFormError("Notes must be a PDF file.");
        return;
      }
      if (notesFile.size > NOTES_MAX_BYTES) {
        setFormError("The PDF is larger than 50 MB.");
        return;
      }
    }
    setSubmitting(true);
    setFormError("");

    try {
      let slidesUrl: string | null = null;
      if (!remove && notesFile) {
        setNotesProgress(0);
        const up = await uploadFileToR2(notesFile, {
          prefix: "notes",
          fileType: "NOTES",
          subPath: "lecture-notes",
          entityId: notesModalLecture.id,
          visibility: "PROTECTED",
          onProgress: setNotesProgress,
        });
        slidesUrl = `/api/files/${up.fileAssetId}/open`;
      }
      const res = await fetch(`/api/team/chapters/${chapterId}/lectures/${notesModalLecture.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slidesUrl }),
      });
      const json = await res.json();
      if (!json.success) {
        setFormError(json.error || "Failed to save notes.");
        return;
      }

      setLectures((prev) =>
        prev.map((l) => (l.id === notesModalLecture.id ? json.data.lecture : l))
      );
      setNotesModalLecture(null);
      setNotesFile(null);
      toast.success(remove ? "Class notes removed." : "Class notes uploaded!");
      router.refresh();
    } catch (err: any) {
      setFormError(err.message || "Upload failed — try again.");
    } finally {
      setSubmitting(false);
      setNotesProgress(null);
    }
  };

  // Handle Create DPP
  const handleCreateDpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dppName.trim()) {
      setFormError("Please provide a name for this DPP.");
      return;
    }
    setSubmitting(true);
    setFormError("");

    try {
      const res = await fetch(`/api/team/chapters/${chapterId}/dpps`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: dppName.trim(),
          level: Number(dppLevel),
          difficulty: dppDifficulty,
          estimatedTimeMin: Number(dppTimeMin),
          correctMarks: Number(dppCorrect),
          incorrectMarks: Number(dppIncorrect),
          instructions: dppInstructions.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setFormError(json.error || "Failed to create DPP.");
        return;
      }

      setDpps((prev) => [...prev, json.data.dpp]);
      setShowAddDppModal(false);
      toast.success("DPP created successfully!");
      router.refresh();
    } catch (err: any) {
      setFormError(err.message || "Network error");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Edit DPP
  const handleUpdateDpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDpp || !dppName.trim()) return;
    setSubmitting(true);
    setFormError("");

    try {
      const res = await fetch(`/api/team/chapters/${chapterId}/dpps/${editingDpp.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: dppName.trim(),
          level: Number(dppLevel),
          difficulty: dppDifficulty,
          estimatedTimeMin: Number(dppTimeMin),
          correctMarks: Number(dppCorrect),
          incorrectMarks: Number(dppIncorrect),
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setFormError(json.error || "Failed to update DPP.");
        return;
      }

      setDpps((prev) => (prev.map((d) => (d.id === editingDpp.id ? json.data.dpp : d))));
      setEditingDpp(null);
      toast.success("DPP updated successfully!");
      router.refresh();
    } catch (err: any) {
      setFormError(err.message || "Network error");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Create Test
  const handleCreateTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testName.trim()) {
      setFormError("Please provide a name for this chapter test.");
      return;
    }
    if (!testOpenTime) {
      setFormError("Choose the date and time of the test.");
      return;
    }
    setSubmitting(true);
    setFormError("");

    try {
      const res = await fetch(`/api/team/chapters/${chapterId}/tests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: testName.trim(),
          durationMin: Number(testDurationMin),
          correctMarks: Number(testCorrect),
          incorrectMarks: Number(testIncorrect),
          examType: testExamType,
          instructions: testInstructions.trim() || undefined,
          openTime: new Date(testOpenTime).toISOString(),
          questionCount: Number(testQuestionCount),
          ...(canAssignBatches && { batchIds: testBatchIds }),
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setFormError(json.error || "Failed to create test.");
        return;
      }

      setTests((prev) => [...prev, { ...json.data.test, questionCount: Number(testQuestionCount) }]);
      setShowAddTestModal(false);
      if (json.data.warning) toast.warning(json.data.warning);
      else toast.success("Test scheduled. Add its questions — it publishes itself at the set time.");
      if (canAssignBatches) setLinkedBatchIds((prev) => Array.from(new Set([...prev, ...testBatchIds])));
      router.refresh();
    } catch (err: any) {
      setFormError(err.message || "Network error");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Edit Test
  const handleUpdateTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTest || !testName.trim()) return;
    setSubmitting(true);
    setFormError("");

    try {
      const res = await fetch(`/api/team/chapters/${chapterId}/tests/${editingTest.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: testName.trim(),
          durationMin: Number(testDurationMin),
          correctMarks: Number(testCorrect),
          incorrectMarks: Number(testIncorrect),
          examType: testExamType,
          questionCount: Number(testQuestionCount),
          ...(canAssignBatches && { batchIds: testBatchIds }),
          ...(editingTest.status === "DRAFT" && testOpenTime && { openTime: new Date(testOpenTime).toISOString() }),
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setFormError(json.error || "Failed to update test.");
        return;
      }

      setTests((prev) => prev.map((t) => (t.id === editingTest.id ? { ...json.data.test, questionCount: Number(testQuestionCount) } : t)));
      setEditingTest(null);
      toast.success("Chapter test updated successfully!");
      if (canAssignBatches) setLinkedBatchIds((prev) => Array.from(new Set([...prev, ...testBatchIds])));
      router.refresh();
    } catch (err: any) {
      setFormError(err.message || "Network error");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Delete Direct
  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    setSubmitting(true);

    try {
      if (itemToDelete.type === "LECTURE") {
        const res = await fetch(`/api/team/chapters/${chapterId}/lectures/${itemToDelete.id}`, {
          method: "DELETE",
        });
        const json = await res.json();
        if (!json.success) {
          toast.error(json.error || "Failed to delete lecture.");
          return;
        }
        setLectures((prev) => prev.filter((l) => l.id !== itemToDelete.id));
        toast.success("Lecture deleted.");
      } else if (itemToDelete.type === "DPP") {
        const res = await fetch(`/api/team/chapters/${chapterId}/dpps/${itemToDelete.id}`, {
          method: "DELETE",
        });
        const json = await res.json();
        if (!json.success) {
          toast.error(json.error || "Failed to delete DPP.");
          return;
        }
        setDpps((prev) => prev.filter((d) => d.id !== itemToDelete.id));
        toast.success("DPP deleted.");
      } else if (itemToDelete.type === "TEST") {
        const res = await fetch(`/api/team/chapters/${chapterId}/tests/${itemToDelete.id}`, {
          method: "DELETE",
        });
        const json = await res.json();
        if (!json.success) {
          toast.error(json.error || "Failed to delete test.");
          return;
        }
        setTests((prev) => prev.filter((t) => t.id !== itemToDelete.id));
        toast.success("Test deleted.");
      }

      setItemToDelete(null);
      router.refresh();
    } catch {
      toast.error("Network error during deletion.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Schedule Header & Filter Tabs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2.5">
              <span>Schedule</span>
              <span className="text-sm font-medium text-slate-400">&middot;</span>
              <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                {scheduleSummary.dateRange}
              </span>
              <span className="text-sm font-medium text-slate-400">&middot;</span>
              <span className="text-sm font-semibold text-blue-600 dark:text-blue-400">
                {scheduleSummary.lessonCount}
              </span>
              <span className="text-sm font-medium text-slate-400">&middot;</span>
              <span className="text-sm font-semibold text-blue-600 dark:text-blue-400">
                {scheduleSummary.totalHours}
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Unified chronological learning path: Lectures, Practice DPPs, and Assessments in continuous sequence.
            </p>

            {/* Scheduled In Batches Indicator */}
            <div className="flex items-center gap-2 flex-wrap pt-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-blue-600" />
                Scheduled in:
              </span>
              {assignedBatches && assignedBatches.length > 0 ? (
                assignedBatches.map((b) => (
                  <span
                    key={b.id}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-bold bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    {b.name}
                  </span>
                ))
              ) : (
                <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                  Not assigned to any batch yet
                </span>
              )}
            </div>
          </div>

          {/* Quick Add Action Buttons */}
          {canEdit && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setLecMode("LECTURE");
                  setLecScheduledDate(new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
                  setLecStartTime("10:00");
                  setLecDuration(90);
                  setLecTitle(`${chapterTitle} — Lecture ${String(lectures.length + 1).padStart(2, "0")}`);
                  setLecOrder(lectures.length + 1);
                  setLecVideoUrl("");
                  setLecLiveLink("");
                  setFormError("");
                  setShowAddLectureModal(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md shadow-blue-500/20 transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Lecture</span>
              </button>

              {canManageSchedule && (
              <button
                type="button"
                onClick={() => {
                  setLecMode("OLD_CLASS");
                  setLecTitle(`${chapterTitle} — Lecture ${String(lectures.length + 1).padStart(2, "0")} (Recorded)`);
                  setLecScheduledDate(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
                  setLecStartTime("10:00");
                  setLecOrder(lectures.length + 1);
                  setLecVideoUrl("");
                  setFormError("");
                  setShowAddLectureModal(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-md shadow-purple-500/20 transition cursor-pointer"
                title="Add past recorded class by pasting unlisted YouTube URL"
              >
                <Video className="w-3.5 h-3.5" />
                <span>Add Old Class (YouTube)</span>
              </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setDppName(`DPP ${String(dpps.length + 1).padStart(2, "0")} — ${chapterTitle}`);
                  setDppLevel(1);
                  setDppDifficulty("MEDIUM");
                  setDppTimeMin(30);
                  setDppCorrect(4);
                  setDppIncorrect(-1);
                  setDppInstructions("Solve all questions within the allotted time.");
                  setFormError("");
                  setShowAddDppModal(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800 text-xs font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Upload DPP</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setTestName(`Chapter Assessment — ${chapterTitle}`);
                  setTestDurationMin(60);
                  setTestCorrect(4);
                  setTestIncorrect(-1);
                  setTestExamType("NEET");
                  setTestInstructions("Standard timed computer-based assessment.");
                  setTestQuestionCount(defaultQuestionCount);
                  setTestBatchIds(linkedBatchIds);
                  {
                    const d = new Date(Date.now() + 24 * 3600 * 1000);
                    d.setHours(10, 0, 0, 0);
                    setTestOpenTime(toLocalInput(d));
                  }
                  setFormError("");
                  setShowAddTestModal(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800 text-xs font-bold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Test</span>
              </button>

              {reviews && reviews.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAuditModal(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 text-xs font-bold transition cursor-pointer shadow-xs"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                  <span>Audit Log</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-mono font-bold">
                    {reviews.length}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-2 border-t border-slate-100 dark:border-slate-800 pt-4 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveFilter("ALL")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
              activeFilter === "ALL"
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <span>All Content</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-200/60 dark:bg-slate-700 font-mono">
              {unifiedTimeline.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("LECTURES")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
              activeFilter === "LECTURES"
                ? "bg-blue-600 text-white shadow-sm shadow-blue-500/20"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            <span>Lectures</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 font-mono">
              {lectures.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("DPPS")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
              activeFilter === "DPPS"
                ? "bg-blue-600 text-white shadow-sm shadow-blue-500/20"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>DPPs</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 font-mono">
              {dpps.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("TESTS")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
              activeFilter === "TESTS"
                ? "bg-emerald-600 text-white shadow-sm shadow-emerald-500/20"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Chapter Tests</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 font-mono">
              {tests.length}
            </span>
          </button>
        </div>
      </div>

      {/* Unified Timeline Item List */}
      <div className="space-y-3">
        {filteredTimeline.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
              <Layers className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">
              No content items found
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Start structuring this chapter by adding live lectures, daily practice problems (DPPs), and chapter assessments.
            </p>
          </div>
        ) : (
          filteredTimeline.map((item) => {
            const isMenuOpen = activeMenuId === item.id;

            return (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-4 sm:p-5 transition-all shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 group"
              >
                {/* Left: Sequence Number + Icon + Title & Meta */}
                <div className="flex items-start sm:items-center gap-3.5">
                  {/* Sequence Number */}
                  <span className="text-xs font-black font-mono text-slate-400 dark:text-slate-500 w-6 shrink-0 pt-0.5 sm:pt-0">
                    {String(item.itemIndex).padStart(2, "0")}
                  </span>

                  {/* Icon Indicator */}
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      item.type === "LECTURE"
                        ? "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 border border-blue-200/60 dark:border-blue-800"
                        : item.type === "DPP"
                        ? "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 border border-blue-200/60 dark:border-blue-800"
                        : "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800"
                    }`}
                  >
                    {item.type === "LECTURE" && <Video className="w-5 h-5" />}
                    {item.type === "DPP" && <FileText className="w-5 h-5" />}
                    {item.type === "TEST" && <HelpCircle className="w-5 h-5" />}
                  </div>

                  {/* Title & Metadata */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md ${
                          item.type === "LECTURE"
                            ? "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300"
                            : item.type === "DPP"
                            ? "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300"
                            : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300"
                        }`}
                      >
                        {item.type}
                      </span>

                      <h4 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        {item.title}
                      </h4>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
                      {item.dateStr && (
                        <span className="flex items-center gap-1 font-medium">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>{item.dateStr}</span>
                        </span>
                      )}

                      {item.timeStr && (
                        <span className="flex items-center gap-1 font-medium">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          <span>{item.timeStr}</span>
                        </span>
                      )}

                      {item.durationMin && (
                        <span className="font-mono text-[11px]">
                          {item.durationMin} min
                        </span>
                      )}

                      {item.subtitle && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                          &bull; {item.subtitle}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Primary Action Buttons + Three Dot Menu */}
                <div className="flex items-center gap-2 sm:self-center pl-9 sm:pl-0">
                  {/* Context-Sensitive Primary Buttons */}
                  {item.type === "LECTURE" && item.lectureData && (
                    <>
                      {/* Same state & T-15 to T+Grace window as My Schedule */}
                      {(() => {
                        const lec = item.lectureData!;
                        const isRecordedLecture =
                          lec.status === "RECORDED" ||
                          Boolean((lec as { recordedMedia?: unknown }).recordedMedia) ||
                          Boolean(lec.videoUrl && lec.videoUrl.trim() && !lec.videoUrl.startsWith("/live-class") && !lec.videoUrl.startsWith("/classroom"));
                        if (isRecordedLecture) {
                          const recHref = (lec as { recordedMedia?: unknown }).recordedMedia
                            ? `/team/recorded-lectures/${lec.id}`
                            : lec.videoUrl || "#";
                          return (
                            <a
                              href={recHref}
                              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
                            >
                              <Play className="w-3.5 h-3.5 fill-white" />
                              <span>Watch Lecture</span>
                            </a>
                          );
                        }
                        if (lec.status === "COMPLETED") {
                          return (
                            <span className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold">
                              Completed
                            </span>
                          );
                        }

                        let teacherEval = null;
                        if (lec.scheduledDate) {
                          const { startsAt, endsAt } = computeISTScheduleDates(
                            new Date(lec.scheduledDate),
                            lec.startTime || "10:00",
                            lec.durationMin || 60
                          );
                          teacherEval = canTeacherStartClass(
                            {
                              id: lec.scheduleId || lec.id,
                              startsAt,
                              endsAt,
                              status: lec.status,
                              type: "LIVE_CLASS",
                            },
                            clientNow
                          );
                        }

                        if (lec.status === "CANCELLED" || teacherEval?.isCancelled) {
                          return (
                            <span className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 text-xs font-bold">
                              {lec.status === "CANCELLED" ? "Cancelled" : "Expired / Missed"}
                            </span>
                          );
                        }

                        if (teacherEval && !teacherEval.allowed) {
                          return (
                            <button
                              type="button"
                              disabled
                              title={teacherEval.reason || `Class start opens 15 minutes before scheduled time`}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-xs font-semibold flex items-center gap-1.5 cursor-not-allowed"
                            >
                              <Clock className="w-3.5 h-3.5" />
                              <span>Start from {formatISTTime(teacherEval.opensAt)}</span>
                            </button>
                          );
                        }

                        return (
                          <button
                            type="button"
                            onClick={() => setStartClassTarget(lec)}
                            title={lec.timetableOnly ? "Class from the batch timetable" : undefined}
                            className={`px-3.5 py-1.5 rounded-xl text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer ${
                              lec.status === "LIVE"
                                ? "bg-rose-600 hover:bg-rose-500 shadow-rose-500/20"
                                : "bg-blue-600 hover:bg-blue-500 shadow-blue-500/20"
                            }`}
                          >
                            <Play className="w-3.5 h-3.5 fill-white" />
                            <span>{lec.status === "LIVE" ? "Resume Class" : "Start Class"}</span>
                          </button>
                        );
                      })()}

                      {item.lectureData.slidesUrl ? (
                        <a
                          href={item.lectureData.slidesUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition"
                          title="View attached class notes"
                        >
                          <FileText className="w-3.5 h-3.5 text-blue-600" />
                          <span>Notes</span>
                        </a>
                      ) : item.lectureData.timetableOnly ? null : (
                        <button
                          type="button"
                          onClick={() => {
                            setNotesModalLecture(item.lectureData!);
                            setNotesUrl(""); setNotesFile(null);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                          title="Attach PDF Notes"
                        >
                          <FileUp className="w-3.5 h-3.5" />
                          <span>+ Notes</span>
                        </button>
                      )}
                    </>
                  )}

                  {item.type === "DPP" && item.dppData && (
                    <Link
                      href={`/team/dpp/${item.dppData.id}/author`}
                      className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm shadow-blue-500/20 transition"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Manage Questions ({item.dppData._count?.questions || 0})</span>
                    </Link>
                  )}

                  {item.type === "DPP" && item.dppData && (item.dppData._count?.questions || 0) > 0 && (
                    <a
                      href={`/api/team/dpp/${item.dppData.id}/pdf?type=solutions`}
                      title="Download this DPP with solutions (PDF)"
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1.5 transition"
                    >
                      <FileUp className="w-3.5 h-3.5 rotate-180" />
                      <span>PDF</span>
                    </a>
                  )}

                  {item.type === "TEST" && item.testData && (
                    <Link
                      href={`/team/tests/${item.testData.id}/author`}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm shadow-emerald-500/20 transition"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>Manage Questions</span>
                    </Link>
                  )}

                  {/* Three Dot Action Dropdown */}
                  {(canEdit || (item.lectureData?.timetableOnly && canManageSchedule)) && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          setActiveMenuId((cur) => (cur === item.id ? null : item.id))
                        }
                        className="w-8 h-8 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 transition cursor-pointer"
                        title="More options"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {isMenuOpen && (
                        <>
                          <div
                            className="fixed inset-0 z-20"
                            onClick={() => setActiveMenuId(null)}
                          />
                          <div className="absolute right-0 top-10 z-30 w-52 bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-1.5 space-y-1">
                            {/* Lecture Actions (full edit/notes only for DB Lecture rows) */}
                            {item.type === "LECTURE" && item.lectureData && !item.lectureData.timetableOnly && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    const lec = item.lectureData!;
                                    setEditingLecture(lec);
                                    setLecTitle(lec.title);
                                    setLecScheduledDate(
                                      lec.scheduledDate
                                        ? new Date(lec.scheduledDate).toISOString().split("T")[0] || ""
                                        : new Date().toISOString().split("T")[0] || ""
                                    );
                                    setLecStartTime(lec.startTime || "10:00");
                                    setLecDuration(lec.durationMin || 90);
                                    setLecMode(lec.videoUrl ? "OLD_CLASS" : "LECTURE");
                                    setLecLanguage(lec.language || "Hindi");
                                    setLecVideoUrl(lec.videoUrl || "");
                                    setLecLiveLink(lec.liveYoutubeUrl || "");
                                    setFormError("");
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5 text-blue-600" />
                                  <span>Edit Lecture</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    setNotesModalLecture(item.lectureData!);
                                    setNotesUrl(item.lectureData!.slidesUrl || ""); setNotesFile(null);
                                    setFormError("");
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left cursor-pointer"
                                >
                                  <FileUp className="w-3.5 h-3.5 text-blue-600" />
                                  <span>Attach Notes PDF</span>
                                </button>

                                {item.lectureData.status !== "COMPLETED" && item.lectureData.status !== "RECORDED" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveMenuId(null);
                                      setStartClassTarget(item.lectureData!);
                                    }}
                                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left cursor-pointer"
                                  >
                                    <Play className="w-3.5 h-3.5 text-blue-600" />
                                    <span>Start Live Class</span>
                                  </button>
                                )}
                              </>
                            )}

                            {/* DPP Actions */}
                            {item.type === "DPP" && item.dppData && (
                              <>
                                <Link
                                  href={`/team/dpp/${item.dppData.id}/author`}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left"
                                >
                                  <Layers className="w-3.5 h-3.5 text-blue-600" />
                                  <span>Author Questions</span>
                                </Link>

                                <Link
                                  href={`/team/dpp/${item.dppData.id}`}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left"
                                >
                                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                                  <span>DPP Overview</span>
                                </Link>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    const d = item.dppData!;
                                    setEditingDpp(d);
                                    setDppName(d.name);
                                    setDppLevel(d.level || 1);
                                    setDppDifficulty((d.difficulty as any) || "MEDIUM");
                                    setDppTimeMin(d.estimatedTimeMin || 30);
                                    setDppCorrect(d.correctMarks || 4);
                                    setDppIncorrect(d.incorrectMarks || -1);
                                    setFormError("");
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5 text-blue-600" />
                                  <span>Edit DPP Settings</span>
                                </button>
                              </>
                            )}

                            {/* Test Actions */}
                            {item.type === "TEST" && item.testData && (
                              <>
                                <Link
                                  href={`/team/tests/${item.testData.id}/author`}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left"
                                >
                                  <Layers className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Author Questions</span>
                                </Link>

                                <Link
                                  href={`/team/tests/${item.testData.id}`}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left"
                                >
                                  <HelpCircle className="w-3.5 h-3.5 text-slate-500" />
                                  <span>Test Submissions &amp; Stats</span>
                                </Link>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    const t = item.testData!;
                                    setEditingTest(t);
                                    setTestName(t.name);
                                    setTestDurationMin(t.durationMin || 60);
                                    setTestCorrect(t.correctMarks || 4);
                                    setTestIncorrect(t.incorrectMarks || -1);
                                    setTestExamType(t.examType || "NEET");
                                    setTestQuestionCount(t.questionCount || defaultQuestionCount);
                                    setTestBatchIds(linkedBatchIds);
                                    setTestOpenTime(t.openTime ? toLocalInput(new Date(t.openTime)) : "");
                                    setFormError("");
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Edit Test Settings</span>
                                </button>
                              </>
                            )}

                            {/* Delete Action */}
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null);
                                setItemToDelete({
                                  type: item.type,
                                  id: item.type === "LECTURE" ? item.lectureData!.id : item.type === "DPP" ? item.dppData!.id : item.testData!.id,
                                  title: item.title,
                                });
                              }}
                              className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition text-left cursor-pointer border-t border-slate-100 dark:border-slate-800 pt-1.5"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete {item.type.toLowerCase()}</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* MODALS */}

      {/* 1. Add / Edit Lecture Modal */}
      {(showAddLectureModal || editingLecture) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                  <Video className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {lecMode === "OLD_CLASS"
                      ? editingLecture ? "Edit Old Class (YouTube)" : "Add Old Class (YouTube)"
                      : editingLecture ? "Edit Lecture" : "Add Lecture"}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {lecMode === "OLD_CLASS"
                      ? "When it was taught and its YouTube link — the length comes from the video."
                      : showLiveTiming
                      ? "Class date, time and duration — it goes straight into the batch timetable."
                      : "Dates, time and duration are set when you submit the chapter (weekdays + duration)."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddLectureModal(false);
                  setEditingLecture(null);
                }}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form
              onSubmit={editingLecture ? handleUpdateLecture : handleCreateLecture}
              className="space-y-4 text-xs"
            >
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Lecture Title *
                </label>
                <input
                  type="text"
                  value={lecTitle}
                  onChange={(e) => setLecTitle(e.target.value)}
                  placeholder="e.g. Chemical Bonding Lec 01: Octet Rule & Lewis Structure"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                  required
                />
              </div>

              {lecMode === "OLD_CLASS" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Class Date *
                    </label>
                    <input
                      type="date"
                      value={lecScheduledDate}
                      onChange={(e) => setLecScheduledDate(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Class Time (IST)
                    </label>
                    <input
                      type="time"
                      value={lecStartTime}
                      onChange={(e) => setLecStartTime(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                    />
                  </div>
                </div>
              )}

              {showLiveTiming && timingLocked && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[11px] leading-relaxed">
                  This class&apos;s time has passed (or it was already taken), so it can&apos;t be rescheduled. You can change its
                  title, delete it, or update its notes.
                </div>
              )}

              {showLiveTiming && !timingLocked && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Class Date *</label>
                    <input
                      type="date"
                      value={lecScheduledDate}
                      min={new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}
                      onChange={(e) => setLecScheduledDate(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Start Time (IST) *</label>
                    <input
                      type="time"
                      value={lecStartTime}
                      onChange={(e) => setLecStartTime(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Duration *</label>
                    <select
                      value={lecDuration}
                      onChange={(e) => setLecDuration(Number(e.target.value))}
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                    >
                      {[45, 60, 75, 90, 105, 120, 150, 180].map((m) => (
                        <option key={m} value={m}>
                          {m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Delivery Medium
                  </label>
                  <select
                    value={lecLanguage}
                    onChange={(e) => setLecLanguage(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                  >
                    <option value="Hinglish">Hinglish</option>
                    <option value="Hindi">Hindi</option>
                    <option value="English">English</option>
                  </select>
              </div>

              {lecMode === "LECTURE" && canManageSchedule && (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">YouTube live link</label>
                  <input
                    type="url"
                    value={lecLiveLink}
                    disabled={timingLocked}
                    onChange={(e) => setLecLiveLink(e.target.value)}
                    placeholder="https://youtube.com/live/… (the stream scheduled on YouTube for this class)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-mono text-xs disabled:opacity-60"
                  />
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                    Schedule the stream on YouTube (Unlisted is fine), paste its link here, and stream to it from OBS / the Teacher app. Every batch&apos;s class of this lecture uses it — the teacher only presses Start. Leave empty for an app-made stream.
                  </p>
                </div>
              )}

              {lecMode === "OLD_CLASS" && (
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Unlisted YouTube Recording Link *
                </label>
                <input
                  type="url"
                  value={lecVideoUrl}
                  onChange={(e) => setLecVideoUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=... or https://youtu.be/..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-mono text-xs"
                />
                <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                  Paste the unlisted YouTube link. Students can play it from the class&apos;s date and time; its length is read from the video.
                </p>
              </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddLectureModal(false);
                    setEditingLecture(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md shadow-blue-500/20 transition disabled:opacity-50"
                >
                  {submitting
                    ? "Saving..."
                    : editingLecture
                    ? "Save"
                    : lecMode === "OLD_CLASS"
                    ? "Add Old Class"
                    : "Add Lecture"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2. Attach Class Notes Modal */}
      {notesModalLecture && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                  <FileUp className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Attach Class Notes PDF
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {notesModalLecture.title}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNotesModalLecture(null)}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSaveNotes} className="space-y-4 text-xs">
              {notesUrl && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
                  <a href={notesUrl} target="_blank" rel="noreferrer" className="font-bold text-emerald-700 dark:text-emerald-300 hover:underline">
                    Current notes PDF — open
                  </a>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={(e) => handleSaveNotes(e, true)}
                    className="text-rose-600 font-bold hover:underline disabled:opacity-50"
                  >
                    Remove
                  </button>
                </div>
              )}
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {notesUrl ? "Replace with a new PDF" : "Upload notes PDF *"}
                </label>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => setNotesFile(e.target.files?.[0] ?? null)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-blue-600 file:text-white file:font-bold"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  PDF up to 50 MB. Students can read and download it from the class.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setNotesModalLecture(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md shadow-blue-500/20 transition disabled:opacity-50"
                >
                  {submitting
                    ? notesProgress !== null && notesProgress < 100
                      ? `Uploading ${notesProgress}%`
                      : "Saving..."
                    : "Upload Notes PDF"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. Add / Edit DPP Modal */}
      {(showAddDppModal || editingDpp) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {editingDpp ? "Edit Practice DPP" : "Upload Practice DPP"}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Define scoring, time limit, and difficulty tier.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddDppModal(false);
                  setEditingDpp(null);
                }}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form
              onSubmit={editingDpp ? handleUpdateDpp : handleCreateDpp}
              className="space-y-4 text-xs"
            >
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  DPP Name *
                </label>
                <input
                  type="text"
                  value={dppName}
                  onChange={(e) => setDppName(e.target.value)}
                  placeholder="e.g. DPP 01 — Chemical Bonding Basics"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Difficulty Level
                  </label>
                  <select
                    value={dppDifficulty}
                    onChange={(e) => setDppDifficulty(e.target.value as any)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                  >
                    <option value="EASY">Easy (Foundational)</option>
                    <option value="MEDIUM">Medium (NEET Standard)</option>
                    <option value="HARD">Hard (Advanced / Olympiad)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Estimated Time (Mins)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={180}
                    value={dppTimeMin}
                    onChange={(e) => setDppTimeMin(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Correct Marks
                  </label>
                  <input
                    type="number"
                    value={dppCorrect}
                    onChange={(e) => setDppCorrect(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Negative Marks
                  </label>
                  <input
                    type="number"
                    value={dppIncorrect}
                    onChange={(e) => setDppIncorrect(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-medium"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddDppModal(false);
                    setEditingDpp(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md shadow-blue-500/20 transition disabled:opacity-50"
                >
                  {submitting ? "Saving..." : editingDpp ? "Update DPP" : "Upload DPP"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4. Add / Edit Test Modal */}
      {(showAddTestModal || editingTest) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
                  <HelpCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {editingTest ? "Edit Chapter Assessment" : "Create Chapter Assessment"}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Setup timed CBT assessment for this chapter.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddTestModal(false);
                  setEditingTest(null);
                }}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form
              onSubmit={editingTest ? handleUpdateTest : handleCreateTest}
              className="space-y-4 text-xs"
            >
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Assessment Name *
                </label>
                <input
                  type="text"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  placeholder="e.g. Chapter Assessment 01 — Full Mastery"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-medium"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Exam Target Pattern
                  </label>
                  <select
                    value={testExamType}
                    onChange={(e) => setTestExamType(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-medium"
                  >
                    <option value="NEET">NEET Pattern</option>
                    <option value="JEE">JEE Main Pattern</option>
                    <option value="BOARD">CBSE / Board Pattern</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Duration (Minutes)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={300}
                    value={testDurationMin}
                    onChange={(e) => setTestDurationMin(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-medium"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Test date &amp; time *
                  </label>
                  <input
                    type="datetime-local"
                    required={!editingTest}
                    disabled={!!editingTest && editingTest.status !== "DRAFT"}
                    value={testOpenTime}
                    onChange={(e) => setTestOpenTime(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-medium disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Number of questions *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    required
                    value={testQuestionCount}
                    onChange={(e) => setTestQuestionCount(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-medium"
                  />
                </div>
              </div>
              <p className="-mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {subjectTitle ? `${subjectTitle} only (${defaultQuestionCount} is the NEET-style default; choose any number from 1 to 200). ` : ""}
                Students see the test as Upcoming right away. Add and correct its questions until the set time — then it publishes itself and can no longer be changed.
              </p>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Batches</label>
                {canAssignBatches ? (
                  <div className="flex flex-wrap gap-1.5">
                    {batchOptions.map((b) => {
                      const on = testBatchIds.includes(b.id);
                      const locked = linkedBatchIds.includes(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          disabled={locked}
                          onClick={() => setTestBatchIds((prev) => (on ? prev.filter((x) => x !== b.id) : [...prev, b.id]))}
                          className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition ${
                            on
                              ? "bg-emerald-600 border-emerald-600 text-white"
                              : "bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500"
                          } disabled:opacity-80 disabled:cursor-default`}
                          title={locked ? "This chapter is already in this batch" : on ? "Students of this batch get the test" : "Put this chapter (and its test) in this batch"}
                        >
                          {on ? "✓ " : ""}
                          {b.name}
                        </button>
                      );
                    })}
                  </div>
                ) : linkedBatchIds.length ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300">{chapterBatches.map((b) => b.name).join(", ")}</p>
                ) : null}
                {testBatchIds.length === 0 && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600">
                    This chapter is in no batch — no student will see this test in a schedule.{" "}
                    {canAssignBatches ? "Choose a batch above." : "Ask someone who manages batches to add the chapter to a batch."}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Correct Marks
                  </label>
                  <input
                    type="number"
                    value={testCorrect}
                    onChange={(e) => setTestCorrect(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-medium"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Negative Marks
                  </label>
                  <input
                    type="number"
                    value={testIncorrect}
                    onChange={(e) => setTestIncorrect(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-medium"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddTestModal(false);
                    setEditingTest(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md shadow-emerald-500/20 transition disabled:opacity-50"
                >
                  {submitting ? "Saving..." : editingTest ? "Update Test" : "Create Test"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 5. Delete Item Modal */}
      {itemToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Delete {itemToDelete.type.toLowerCase()}?
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Are you sure you want to delete <strong className="text-slate-800 dark:text-slate-200">&ldquo;{itemToDelete.title}&rdquo;</strong>? This action cannot be undone.
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 pt-3">
              <button
                type="button"
                onClick={() => setItemToDelete(null)}
                disabled={submitting}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={submitting}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md shadow-rose-500/20 transition disabled:opacity-50"
              >
                {submitting ? "Deleting..." : "Yes, Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Governance Audit Trail Modal */}
      {showAuditModal && reviews && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-3xl w-full p-6 sm:p-8 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-6 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Governance Audit Trail &amp; Traceability Log
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Complete chronological record of all submissions, approvals, rejections &amp; feedback.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAuditModal(false)}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <ChapterReviewHistoryTimeline reviews={reviews} />

            <div className="flex justify-end pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowAuditModal(false)}
                className="px-5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold transition"
              >
                Close Audit Log
              </button>
            </div>
          </div>
        </div>
      )}

      {startClassTarget && (
        <UnifiedStartClassModal
          isOpen={!!startClassTarget}
          onClose={() => setStartClassTarget(null)}
          scheduleId={startClassTarget.scheduleId || startClassTarget.id}
          title={startClassTarget.title}
          subjectName={chapterTitle}
          assignedBatches={assignedBatches}
          dateStr={
            startClassTarget.scheduledDate
              ? formatISTDate(startClassTarget.scheduledDate)
              : null
          }
          timeStr={startClassTarget.startTime || null}
          isLive={startClassTarget.status === "LIVE"}
        />
      )}
    </div>
  );
}