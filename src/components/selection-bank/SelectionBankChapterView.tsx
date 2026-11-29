"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Eye,
  FileDown,
  Layers,
  ListPlus,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  SELECTION_BANK_REFERENCE_TYPES,
  SELECTION_BANK_VERIFICATION_STATUSES,
  formatSelectionBankReference,
  type SelectionBankReferenceItem,
} from "@/lib/selection-bank/constants";
import { SelectionBankPdfModal } from "./SelectionBankPdfModal";
import { UnifiedQuestionEditor } from "@/components/questions/UnifiedQuestionEditor";

interface SubtopicItem {
  id: string;
  topicId: string;
  title: string;
  titleHindi: string | null;
  subtopicNumber: string | null;
  order: number;
}

interface TopicItem {
  id: string;
  title: string;
  titleHindi: string | null;
  topicNumber: string | null;
  order: number;
  subtopics?: SubtopicItem[];
  _count?: { questions: number };
}

interface QuestionEntry {
  id: string;
  chapterId: string;
  topicId: string;
  subtopicId: string | null;
  questionId: string;
  order: number;
  referenceType: string;
  examName: string | null;
  examYear: string | null;
  sourceBook: string | null;
  chapterRef: string | null;
  topicRef: string | null;
  pageNumber: string | null;
  questionNumber: string | null;
  sourceUrl: string | null;
  additionalDetails: string | null;
  additionalReferences?: SelectionBankReferenceItem[] | null;
  verificationStatus: string;
  verificationNotes: string | null;
  checkQuestionAccuracy: boolean;
  checkAnswerAccuracy: boolean;
  checkSolutionAccuracy: boolean;
  checkHindiAccuracy: boolean;
  checkEnglishAccuracy: boolean;
  checkReferenceVerified: boolean;
  topic: { id: string; title: string; titleHindi: string | null; topicNumber: string | null; order: number };
  subtopic?: { id: string; title: string; titleHindi: string | null; subtopicNumber: string | null } | null;
  question: {
    id: string;
    questionCode: string | null;
    type: string;
    difficulty: string;
    imageUrl: string | null;
    translations: Array<{
      language: string;
      statement: string;
      options: any;
      correctOptionIds: any;
      solution: string | null;
    }>;
  };
}

interface ChapterDetail {
  id: string;
  subjectId: string;
  title: string;
  titleHindi: string | null;
  chapterNumber: number;
  ncertReference: string | null;
  classLevel: string | null;
  academicChapterId: string | null;
  subject: { id: string; name: string; nameHindi: string | null };
  topics: TopicItem[];
  questions: QuestionEntry[];
}

const PAGE_SIZE = 20;

export function SelectionBankChapterView({
  initialChapter,
  permissions,
}: {
  initialChapter: ChapterDetail;
  permissions: {
    canCreate: boolean;
    canUpdate: boolean;
    canDelete: boolean;
    canVerify: boolean;
    canImport: boolean;
  };
}) {
  const [chapter, setChapter] = useState<ChapterDetail>(initialChapter);
  const [activeTab, setActiveTab] = useState<"questions" | "topics">("questions");

  // Filters & Search & Pagination
  const [selectedTopicId, setSelectedTopicId] = useState<string>("ALL");
  const [selectedSubtopicId, setSelectedSubtopicId] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [difficultyFilter, setDifficultyFilter] = useState<string>("ALL");
  const [refFilter, setRefFilter] = useState<string>("ALL");
  const [examYearFilter, setExamYearFilter] = useState<string>("");
  const [langAvailFilter, setLangAvailFilter] = useState<"ALL" | "EN" | "HI" | "BOTH">("ALL");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [qSearch, setQSearch] = useState("");
  const [langView, setLangView] = useState<"BOTH" | "EN" | "HI">("BOTH");
  const [page, setPage] = useState(1);

  // Bulk Selection
  const [selectedEntryIds, setSelectedEntryIds] = useState<string[]>([]);
  const [bulkMoveTopicId, setBulkMoveTopicId] = useState<string>(initialChapter.topics[0]?.id || "");
  const [showPdfModal, setShowPdfModal] = useState(false);

  // Topic & Subtopic Modals
  const [newTopicTitle, setNewTopicTitle] = useState("");
  const [newTopicHindi, setNewTopicHindi] = useState("");
  const [newTopicNum, setNewTopicNum] = useState("");
  const [showBulkTopics, setShowBulkTopics] = useState(false);
  const [bulkTopicsText, setBulkTopicsText] = useState("");
  const [bulkTopicPreview, setBulkTopicPreview] = useState<Array<{ topicNumber: string; title: string; titleHindi: string }>>([]);
  const [editingTopic, setEditingTopic] = useState<TopicItem | null>(null);
  const [addingSubtopicForId, setAddingSubtopicForId] = useState<string | null>(null);
  const [newSubtopicTitle, setNewSubtopicTitle] = useState("");
  const [newSubtopicNum, setNewSubtopicNum] = useState("");

  // Question Editor / Preview / Import / Reference / Verify Modals
  const [editorState, setEditorState] = useState<{ open: boolean; questionId?: string }>({ open: false });
  const [previewEntry, setPreviewEntry] = useState<QuestionEntry | null>(null);
  const [pendingNewQuestionId, setPendingNewQuestionId] = useState<string | null>(null);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importMode, setImportMode] = useState<"ids" | "search">("ids");
  const [rawIdsInput, setRawIdsInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [previewQuestions, setPreviewQuestions] = useState<any[]>([]);
  const [reviewedMap, setReviewedMap] = useState<
    Record<string, { enStatement: string; hiStatement: string; enSolution: string; hiSolution: string }>
  >({});
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([]);
  const [searchingImport, setSearchingImport] = useState(false);

  // Shared Topic & Reference form
  const [targetTopicId, setTargetTopicId] = useState<string>(initialChapter.topics[0]?.id || "");
  const [targetSubtopicId, setTargetSubtopicId] = useState<string>("");
  const [refType, setRefType] = useState("NCERT");
  const [examName, setExamName] = useState("");
  const [examYear, setExamYear] = useState("");
  const [sourceBook, setSourceBook] = useState("");
  const [chapterRef, setChapterRef] = useState(initialChapter.ncertReference || "");
  const [topicRef, setTopicRef] = useState("");
  const [pageNumber, setPageNumber] = useState("");
  const [questionNumber, setQuestionNumber] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [additionalDetails, setAdditionalDetails] = useState("");
  const [extraRefs, setExtraRefs] = useState<SelectionBankReferenceItem[]>([]);
  const [editingEntry, setEditingEntry] = useState<QuestionEntry | null>(null);

  // Verification Modal
  const [verifyingEntry, setVerifyingEntry] = useState<QuestionEntry | null>(null);
  const [vStatus, setVStatus] = useState("VERIFIED");
  const [vNotes, setVNotes] = useState("");
  const [vChecks, setVChecks] = useState({
    checkQuestionAccuracy: true,
    checkAnswerAccuracy: true,
    checkSolutionAccuracy: true,
    checkHindiAccuracy: true,
    checkEnglishAccuracy: true,
    checkReferenceVerified: true,
  });

  const reloadChapter = async () => {
    const res = await fetch(`/api/selection-bank/chapters/${chapter.id}`);
    const data = await res.json();
    if (res.ok && data.chapter) {
      setChapter(data.chapter);
      if (!targetTopicId && data.chapter.topics.length > 0) {
        setTargetTopicId(data.chapter.topics[0].id);
      }
      if (!bulkMoveTopicId && data.chapter.topics.length > 0) {
        setBulkMoveTopicId(data.chapter.topics[0].id);
      }
    }
  };

  // Topic CRUD
  const handleAddTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/topics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTopicTitle,
          titleHindi: newTopicHindi,
          topicNumber: newTopicNum,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add topic");
      toast.success("Topic added");
      setNewTopicTitle("");
      setNewTopicHindi("");
      setNewTopicNum("");
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add topic");
    }
  };

  const handleParseBulkTopics = () => {
    const lines = bulkTopicsText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    const parsed = lines.map((line) => {
      const match = line.match(/^(\d+(?:\.\d+)*)\s+(.+)$/);
      if (match && match[1] && match[2]) {
        return { topicNumber: match[1], title: match[2].trim(), titleHindi: "" };
      }
      return { topicNumber: "", title: line, titleHindi: "" };
    });
    setBulkTopicPreview(parsed);
  };

  const handleSaveBulkTopics = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = bulkTopicPreview.filter((t) => t.title.trim().length > 0);
    if (valid.length === 0) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/topics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topics: valid }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import failed");
      toast.success(`Imported ${data.topics?.length ?? 0} topics`);
      setBulkTopicsText("");
      setBulkTopicPreview([]);
      setShowBulkTopics(false);
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to import topics");
    }
  };

  const handleAddSubtopic = async (topicId: string) => {
    if (!newSubtopicTitle.trim()) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/topics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_subtopic",
          topicId,
          title: newSubtopicTitle,
          subtopicNumber: newSubtopicNum,
        }),
      });
      if (!res.ok) throw new Error("Failed to add subtopic");
      toast.success("Subtopic added");
      setAddingSubtopicForId(null);
      setNewSubtopicTitle("");
      setNewSubtopicNum("");
      await reloadChapter();
    } catch {
      toast.error("Failed to add subtopic");
    }
  };

  const handleDeleteSubtopic = async (subtopicId: string) => {
    const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/topics?subtopicId=${subtopicId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      toast.success("Subtopic deleted");
      await reloadChapter();
    }
  };

  const handleSaveTopicEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTopic) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/topics`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topicId: editingTopic.id,
          title: editingTopic.title,
          titleHindi: editingTopic.titleHindi,
          topicNumber: editingTopic.topicNumber,
        }),
      });
      if (!res.ok) throw new Error("Update failed");
      toast.success("Topic updated");
      setEditingTopic(null);
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update topic");
    }
  };

  const handleDeleteTopic = async (topic: TopicItem) => {
    if (!confirm(`Delete topic "${topic.title}"? Questions in this topic will also be unlinked from Selection Bank.`)) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/topics?topicId=${topic.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete failed");
      toast.success("Topic deleted");
      if (selectedTopicId === topic.id) setSelectedTopicId("ALL");
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete topic");
    }
  };

  const handleMoveTopic = async (index: number, dir: -1 | 1) => {
    const next = [...chapter.topics];
    const target = index + dir;
    const a = next[index];
    const b = next[target];
    if (!a || !b) return;
    next[index] = b;
    next[target] = a;
    setChapter((prev) => ({ ...prev, topics: next }));
    await fetch(`/api/selection-bank/chapters/${chapter.id}/topics`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedTopicIds: next.map((t) => t.id) }),
    });
  };

  // Search / Lookup for Import
  const handleLookupImport = async () => {
    setSearchingImport(true);
    try {
      const params = new URLSearchParams();
      if (importMode === "ids") {
        params.set("rawIds", rawIdsInput);
      } else {
        params.set("q", searchQuery);
        params.set("subject", chapter.subject.name);
      }
      const res = await fetch(`/api/selection-bank/questions/search?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Lookup failed");
      const qs = data.questions || [];
      setPreviewQuestions(qs);
      setSelectedImportIds(qs.map((q: any) => q.id));
      const map: Record<string, { enStatement: string; hiStatement: string; enSolution: string; hiSolution: string }> = {};
      for (const pq of qs) {
        const en = pq.translations?.find((t: any) => t.language.toLowerCase().startsWith("en"));
        const hi = pq.translations?.find((t: any) => t.language.toLowerCase().startsWith("hi"));
        map[pq.id] = {
          enStatement: en?.statement || "",
          hiStatement: hi?.statement || "",
          enSolution: en?.solution || "",
          hiSolution: hi?.solution || "",
        };
      }
      setReviewedMap(map);
      if (data.missingTokens?.length) {
        toast.warning(`Not found: ${data.missingTokens.join(", ")}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Search failed");
    } finally {
      setSearchingImport(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!targetTopicId) {
      toast.error("Please select a target NCERT topic first");
      return;
    }
    if (selectedImportIds.length === 0) {
      toast.error("Select at least one question to import");
      return;
    }
    try {
      const reviewedItems = selectedImportIds.map((qId) => {
        const ed = reviewedMap[qId];
        return {
          questionId: qId,
          enStatement: ed?.enStatement,
          hiStatement: ed?.hiStatement,
          enSolution: ed?.enSolution,
          hiSolution: ed?.hiSolution,
        };
      });
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topicId: targetTopicId,
          subtopicId: targetSubtopicId || undefined,
          reviewedItems,
          referenceType: refType,
          examName,
          examYear,
          sourceBook,
          chapterRef,
          topicRef,
          pageNumber,
          questionNumber,
          sourceUrl,
          additionalDetails,
          additionalReferences: extraRefs,
          verificationStatus: "PENDING_VERIFICATION",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import failed");
      toast.success(`Imported ${data.addedCount} question(s) as Pending Verification`);
      setShowImportModal(false);
      setPreviewQuestions([]);
      setRawIdsInput("");
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to import questions");
    }
  };

  const resetRefForm = () => {
    setTargetSubtopicId("");
    setRefType("NCERT");
    setExamName("");
    setExamYear("");
    setSourceBook("");
    setChapterRef(chapter.ncertReference || "");
    setTopicRef("");
    setPageNumber("");
    setQuestionNumber("");
    setSourceUrl("");
    setAdditionalDetails("");
    setExtraRefs([]);
  };

  const handleLinkNewQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingNewQuestionId || !targetTopicId) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topicId: targetTopicId,
          subtopicId: targetSubtopicId || undefined,
          questionId: pendingNewQuestionId,
          referenceType: refType,
          examName,
          examYear,
          sourceBook,
          chapterRef,
          topicRef,
          pageNumber,
          questionNumber,
          sourceUrl,
          additionalDetails,
          additionalReferences: extraRefs,
          verificationStatus: "PENDING_VERIFICATION",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to link question");
      toast.success("Question added to Selection Bank");
      setPendingNewQuestionId(null);
      resetRefForm();
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to link question");
    }
  };

  const handleSaveEntryMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/questions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entryId: editingEntry.id,
          topicId: targetTopicId,
          subtopicId: targetSubtopicId || null,
          referenceType: refType,
          examName,
          examYear,
          sourceBook,
          chapterRef,
          topicRef,
          pageNumber,
          questionNumber,
          sourceUrl,
          additionalDetails,
          additionalReferences: extraRefs,
        }),
      });
      if (!res.ok) throw new Error("Update failed");
      toast.success("Question reference & topic updated");
      setEditingEntry(null);
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update");
    }
  };

  const handleDuplicateEntry = async (entryId: string) => {
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duplicateFromEntryId: entryId }),
      });
      if (!res.ok) throw new Error("Duplicate failed");
      toast.success("Question duplicated as Draft");
      await reloadChapter();
    } catch {
      toast.error("Failed to duplicate question");
    }
  };

  const handleBulkAction = async (bulkAction: "VERIFY" | "REJECT" | "MOVE_TOPIC" | "DELETE") => {
    if (selectedEntryIds.length === 0) return;
    if (bulkAction === "DELETE" && !confirm(`Remove ${selectedEntryIds.length} selected questions from Selection Bank?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/questions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bulkAction,
          entryIds: selectedEntryIds,
          topicId: bulkAction === "MOVE_TOPIC" ? bulkMoveTopicId : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Bulk action failed");
      toast.success(`Bulk action applied to ${data.count} question(s)`);
      setSelectedEntryIds([]);
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk action failed");
    }
  };

  const handleSaveVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyingEntry) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/questions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entryId: verifyingEntry.id,
          verificationStatus: vStatus,
          verificationNotes: vNotes,
          ...vChecks,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      toast.success(`Question marked as ${vStatus}`);
      setVerifyingEntry(null);
      await reloadChapter();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to verify");
    }
  };

  const handleRemoveEntry = async (entryId: string) => {
    if (!confirm("Remove this question from Atomic Selection Bank? (It will remain in Question Bank)")) return;
    const res = await fetch(`/api/selection-bank/chapters/${chapter.id}/questions?entryId=${entryId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      toast.success("Removed from Selection Bank");
      setSelectedEntryIds((prev) => prev.filter((id) => id !== entryId));
      await reloadChapter();
    }
  };

  const filteredQuestions = useMemo(() => {
    const qLower = qSearch.trim().toLowerCase();
    const yrLower = examYearFilter.trim().toLowerCase();
    return chapter.questions.filter((q) => {
      if (selectedTopicId !== "ALL" && q.topicId !== selectedTopicId) return false;
      if (selectedSubtopicId !== "ALL" && q.subtopicId !== selectedSubtopicId) return false;
      if (verifiedOnly && q.verificationStatus !== "VERIFIED") return false;
      if (statusFilter !== "ALL" && q.verificationStatus !== statusFilter) return false;
      if (typeFilter !== "ALL" && q.question.type !== typeFilter) return false;
      if (difficultyFilter !== "ALL" && q.question.difficulty !== difficultyFilter) return false;
      if (refFilter !== "ALL" && q.referenceType !== refFilter) return false;
      if (yrLower && !(q.examYear || "").toLowerCase().includes(yrLower)) return false;

      const hasEn = q.question.translations.some((t) => t.language.toLowerCase().startsWith("en") && t.statement.trim());
      const hasHi = q.question.translations.some((t) => t.language.toLowerCase().startsWith("hi") && t.statement.trim());
      if (langAvailFilter === "EN" && !hasEn) return false;
      if (langAvailFilter === "HI" && !hasHi) return false;
      if (langAvailFilter === "BOTH" && (!hasEn || !hasHi)) return false;

      if (qLower) {
        const refStr = formatSelectionBankReference(q).toLowerCase();
        const codeStr = (q.question.questionCode || q.questionId).toLowerCase();
        const topicStr = q.topic.title.toLowerCase();
        const textMatch = q.question.translations.some((t) => t.statement.toLowerCase().includes(qLower));
        if (!refStr.includes(qLower) && !codeStr.includes(qLower) && !topicStr.includes(qLower) && !textMatch) {
          return false;
        }
      }
      return true;
    });
  }, [
    chapter.questions,
    selectedTopicId,
    selectedSubtopicId,
    verifiedOnly,
    statusFilter,
    typeFilter,
    difficultyFilter,
    refFilter,
    examYearFilter,
    langAvailFilter,
    qSearch,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedQuestions = filteredQuestions.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const availableSubtopics = useMemo(() => {
    if (selectedTopicId === "ALL") return [];
    return chapter.topics.find((t) => t.id === selectedTopicId)?.subtopics || [];
  }, [chapter.topics, selectedTopicId]);

  const statusBadge = (status: string) => {
    const info = SELECTION_BANK_VERIFICATION_STATUSES.find((s) => s.value === status);
    const label = info?.label || status;
    const cls =
      status === "VERIFIED"
        ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
        : status === "PENDING_VERIFICATION"
        ? "bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300"
        : status === "REJECTED"
        ? "bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300"
        : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";
    return <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${cls}`}>{label}</span>;
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-5 dark:border-slate-800">
        <div>
          <Link
            href="/team/atomic-selection-bank"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to {chapter.subject.name}
          </Link>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            <span>{chapter.subject.name}</span>
            <span>·</span>
            <span>Chapter {chapter.chapterNumber}</span>
            {chapter.ncertReference && (
              <>
                <span>·</span>
                <span>{chapter.ncertReference}</span>
              </>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            {chapter.title}
          </h1>
          {chapter.titleHindi && (
            <p className="text-sm text-slate-500 dark:text-slate-400">{chapter.titleHindi}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPdfModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 cursor-pointer"
          >
            <FileDown className="h-4 w-4" />
            Export PDF {selectedEntryIds.length > 0 ? `(${selectedEntryIds.length})` : ""}
          </button>

          {permissions.canImport && (
            <button
              type="button"
              onClick={() => {
                if (chapter.topics.length === 0) {
                  toast.error("Define at least one NCERT topic before importing questions");
                  setActiveTab("topics");
                  return;
                }
                resetRefForm();
                setTargetTopicId(selectedTopicId !== "ALL" ? selectedTopicId : chapter.topics[0]?.id || "");
                setShowImportModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              Import Questions
            </button>
          )}

          {permissions.canCreate && (
            <button
              type="button"
              onClick={() => {
                if (chapter.topics.length === 0) {
                  toast.error("Define at least one NCERT topic before adding questions");
                  setActiveTab("topics");
                  return;
                }
                resetRefForm();
                setTargetTopicId(selectedTopicId !== "ALL" ? selectedTopicId : chapter.topics[0]?.id || "");
                setEditorState({ open: true });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-500 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Manually
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab("questions")}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition cursor-pointer ${
            activeTab === "questions"
              ? "border-emerald-600 text-emerald-600 dark:text-emerald-400"
              : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
          }`}
        >
          Questions ({chapter.questions.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("topics")}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition cursor-pointer ${
            activeTab === "topics"
              ? "border-emerald-600 text-emerald-600 dark:text-emerald-400"
              : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
          }`}
        >
          NCERT Topic Structure ({chapter.topics.length})
        </button>
      </div>

      {/* TAB 1: NCERT TOPIC & SUBTOPIC STRUCTURE */}
      {activeTab === "topics" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Define, reorder, or bulk-import NCERT topics and subtopics. Questions are grouped strictly by these topics in the final PDF.
            </p>
            {permissions.canCreate && (
              <button
                type="button"
                onClick={() => {
                  setBulkTopicPreview([]);
                  setShowBulkTopics(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
              >
                <ListPlus className="h-4 w-4" />
                Import Topic List
              </button>
            )}
          </div>

          {permissions.canCreate && (
            <form
              onSubmit={handleAddTopic}
              className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
            >
              <input
                value={newTopicNum}
                onChange={(e) => setNewTopicNum(e.target.value)}
                placeholder="No. (e.g. 12.1)"
                className="sm:col-span-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                required
                value={newTopicTitle}
                onChange={(e) => setNewTopicTitle(e.target.value)}
                placeholder="NCERT Topic Title (English) *"
                className="sm:col-span-5 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                value={newTopicHindi}
                onChange={(e) => setNewTopicHindi(e.target.value)}
                placeholder="Hindi Title (Optional)"
                className="sm:col-span-3 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="submit"
                className="sm:col-span-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer"
              >
                + Add Topic
              </button>
            </form>
          )}

          {chapter.topics.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-xs text-slate-500 dark:border-slate-700">
              No NCERT topics defined yet. Add topics above or click &ldquo;Import Topic List&rdquo;.
            </div>
          ) : (
            <div className="space-y-2">
              {chapter.topics.map((t, idx) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 space-y-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {t.topicNumber || `#${idx + 1}`}
                      </span>
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{t.title}</span>
                      {t.titleHindi && (
                        <span className="text-xs text-slate-500 dark:text-slate-400">({t.titleHindi})</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        {t._count?.questions ?? 0} Qs
                      </span>
                      {permissions.canCreate && (
                        <button
                          type="button"
                          onClick={() => setAddingSubtopicForId(addingSubtopicForId === t.id ? null : t.id)}
                          className="rounded border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                        >
                          + Subtopic
                        </button>
                      )}
                      {permissions.canUpdate && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleMoveTopic(idx, -1)}
                            disabled={idx === 0}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveTopic(idx, 1)}
                            disabled={idx === chapter.topics.length - 1}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTopic(t)}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      {permissions.canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteTopic(t)}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Subtopics list */}
                  {t.subtopics && t.subtopics.length > 0 && (
                    <div className="ml-6 flex flex-wrap gap-1.5">
                      {t.subtopics.map((st) => (
                        <span
                          key={st.id}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {st.subtopicNumber ? `${st.subtopicNumber} ` : ""}
                          {st.title}
                          {permissions.canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSubtopic(st.id)}
                              className="text-slate-400 hover:text-rose-600"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}

                  {addingSubtopicForId === t.id && (
                    <div className="ml-6 flex items-center gap-2 pt-1">
                      <input
                        value={newSubtopicNum}
                        onChange={(e) => setNewSubtopicNum(e.target.value)}
                        placeholder="No. (12.1.1)"
                        className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                      <input
                        value={newSubtopicTitle}
                        onChange={(e) => setNewSubtopicTitle(e.target.value)}
                        placeholder="Subtopic title..."
                        className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddSubtopic(t.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white"
                      >
                        Add
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: QUESTIONS */}
      {activeTab === "questions" && (
        <div className="space-y-4">
          {/* Search & Comprehensive Filters */}
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={qSearch}
                  onChange={(e) => {
                    setQSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search question text, topic, reference, or Question ID/Code..."
                  className="h-8 w-full rounded-xl border border-slate-200 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={verifiedOnly}
                    onChange={(e) => {
                      setVerifiedOnly(e.target.checked);
                      setPage(1);
                    }}
                    className="rounded text-emerald-600"
                  />
                  Verified Only
                </label>

                <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-0.5 dark:bg-slate-800">
                  {(["BOTH", "EN", "HI"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setLangView(m)}
                      className={`rounded-lg px-2 py-1 text-[10px] font-bold transition cursor-pointer ${
                        langView === m
                          ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                          : "text-slate-500"
                      }`}
                    >
                      {m === "BOTH" ? "EN+HI" : m}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedTopicId}
                onChange={(e) => {
                  setSelectedTopicId(e.target.value);
                  setSelectedSubtopicId("ALL");
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="ALL">All Topics ({chapter.questions.length})</option>
                {chapter.topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.topicNumber ? `${t.topicNumber} ` : ""}
                    {t.title} ({t._count?.questions ?? 0})
                  </option>
                ))}
              </select>

              {availableSubtopics.length > 0 && (
                <select
                  value={selectedSubtopicId}
                  onChange={(e) => {
                    setSelectedSubtopicId(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="ALL">All Subtopics</option>
                  {availableSubtopics.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.title}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="ALL">All Statuses</option>
                {SELECTION_BANK_VERIFICATION_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>

              <select
                value={refFilter}
                onChange={(e) => {
                  setRefFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="ALL">All References</option>
                {SELECTION_BANK_REFERENCE_TYPES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>

              <select
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="ALL">All Types</option>
                <option value="SINGLE_CORRECT">Single Correct</option>
                <option value="MULTIPLE_CORRECT">Multiple Correct</option>
                <option value="NUMERICAL">Numerical</option>
                <option value="ASSERTION_REASON">Assertion-Reason</option>
              </select>

              <select
                value={difficultyFilter}
                onChange={(e) => {
                  setDifficultyFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="ALL">All Difficulties</option>
                <option value="EASY">Easy</option>
                <option value="MEDIUM">Medium</option>
                <option value="HARD">Hard</option>
                <option value="ULTRA">Ultra</option>
              </select>

              <select
                value={langAvailFilter}
                onChange={(e) => {
                  setLangAvailFilter(e.target.value as any);
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="ALL">Any Language</option>
                <option value="EN">English Available</option>
                <option value="HI">Hindi Available</option>
                <option value="BOTH">Bilingual (EN + HI)</option>
              </select>

              <input
                value={examYearFilter}
                onChange={(e) => {
                  setExamYearFilter(e.target.value);
                  setPage(1);
                }}
                placeholder="Year (e.g. 2023)"
                className="w-24 rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          {/* Bulk Selection Toolbar */}
          {filteredQuestions.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/50">
              <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    paginatedQuestions.length > 0 &&
                    paginatedQuestions.every((q) => selectedEntryIds.includes(q.id))
                  }
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedEntryIds(Array.from(new Set([...selectedEntryIds, ...paginatedQuestions.map((q) => q.id)])));
                    } else {
                      const pageIds = new Set(paginatedQuestions.map((q) => q.id));
                      setSelectedEntryIds(selectedEntryIds.filter((id) => !pageIds.has(id)));
                    }
                  }}
                  className="rounded"
                />
                Select Page ({selectedEntryIds.length} selected)
              </label>

              {selectedEntryIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {permissions.canVerify && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleBulkAction("VERIFY")}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                      >
                        Bulk Verify
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBulkAction("REJECT")}
                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500"
                      >
                        Bulk Reject
                      </button>
                    </>
                  )}
                  {permissions.canUpdate && chapter.topics.length > 0 && (
                    <div className="flex items-center gap-1">
                      <select
                        value={bulkMoveTopicId}
                        onChange={(e) => setBulkMoveTopicId(e.target.value)}
                        className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      >
                        {chapter.topics.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleBulkAction("MOVE_TOPIC")}
                        className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white"
                      >
                        Move
                      </button>
                    </div>
                  )}
                  {permissions.canDelete && (
                    <button
                      type="button"
                      onClick={() => handleBulkAction("DELETE")}
                      className="rounded-lg border border-rose-300 px-2.5 py-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50"
                    >
                      Remove
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {paginatedQuestions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-12 text-center dark:border-slate-700">
              <Layers className="mx-auto h-8 w-8 text-slate-400 mb-2" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No questions match the current filters
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {paginatedQuestions.map((entry, idx) => {
                const globalIdx = (safePage - 1) * PAGE_SIZE + idx + 1;
                const en = entry.question.translations.find((t) => t.language.toLowerCase().startsWith("en"));
                const hi = entry.question.translations.find((t) => t.language.toLowerCase().startsWith("hi"));
                const refText = formatSelectionBankReference(entry);
                const isSelected = selectedEntryIds.includes(entry.id);

                return (
                  <div
                    key={entry.id}
                    className={`rounded-2xl border bg-white p-4 shadow-xs dark:bg-slate-900 space-y-3 ${
                      isSelected ? "border-emerald-500 ring-1 ring-emerald-500/40" : "border-slate-200 dark:border-slate-800"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() =>
                            setSelectedEntryIds((prev) =>
                              prev.includes(entry.id) ? prev.filter((x) => x !== entry.id) : [...prev, entry.id]
                            )
                          }
                          className="rounded"
                        />
                        <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white dark:bg-slate-700">
                          Q{globalIdx}
                        </span>
                        <span className="rounded-md bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700 dark:bg-orange-950/60 dark:text-orange-300">
                          {entry.topic.topicNumber ? `${entry.topic.topicNumber} ` : ""}
                          {entry.topic.title}
                          {entry.subtopic ? ` › ${entry.subtopic.title}` : ""}
                        </span>
                        {statusBadge(entry.verificationStatus)}
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {entry.question.type} · {entry.question.difficulty}
                        </span>
                        <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                          {refText}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewEntry(entry)}
                          className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                          title="Preview question"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {permissions.canVerify && (
                          <button
                            type="button"
                            onClick={() => {
                              setVerifyingEntry(entry);
                              setVStatus("VERIFIED");
                              setVNotes(entry.verificationNotes || "");
                              setVChecks({
                                checkQuestionAccuracy: entry.checkQuestionAccuracy,
                                checkAnswerAccuracy: entry.checkAnswerAccuracy,
                                checkSolutionAccuracy: entry.checkSolutionAccuracy,
                                checkHindiAccuracy: entry.checkHindiAccuracy,
                                checkEnglishAccuracy: entry.checkEnglishAccuracy,
                                checkReferenceVerified: entry.checkReferenceVerified,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 cursor-pointer"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Verify
                          </button>
                        )}
                        {permissions.canUpdate && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingEntry(entry);
                                setTargetTopicId(entry.topicId);
                                setTargetSubtopicId(entry.subtopicId || "");
                                setRefType(entry.referenceType);
                                setExamName(entry.examName || "");
                                setExamYear(entry.examYear || "");
                                setSourceBook(entry.sourceBook || "");
                                setChapterRef(entry.chapterRef || "");
                                setTopicRef(entry.topicRef || "");
                                setPageNumber(entry.pageNumber || "");
                                setQuestionNumber(entry.questionNumber || "");
                                setSourceUrl(entry.sourceUrl || "");
                                setAdditionalDetails(entry.additionalDetails || "");
                                setExtraRefs(Array.isArray(entry.additionalReferences) ? entry.additionalReferences : []);
                              }}
                              className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                              Ref / Topic
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditorState({ open: true, questionId: entry.questionId })}
                              className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                              Edit
                            </button>
                          </>
                        )}
                        {permissions.canCreate && (
                          <button
                            type="button"
                            onClick={() => handleDuplicateEntry(entry.id)}
                            className="rounded-lg border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                            title="Duplicate question"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {permissions.canDelete && (
                          <button
                            type="button"
                            onClick={() => handleRemoveEntry(entry.id)}
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 cursor-pointer"
                            title="Remove from Selection Bank"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {(langView === "BOTH" || langView === "EN") && (
                        <div className="space-y-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">English</span>
                          {en ? (
                            <>
                              <p className="text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-pre-wrap">
                                {en.statement}
                              </p>
                              {Array.isArray(en.options) && (
                                <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                                  {en.options.map((o: any, oIdx: number) => (
                                    <div key={oIdx} className="truncate">
                                      <strong>({String.fromCharCode(65 + oIdx)})</strong> {o.text ?? o.label ?? o}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </>
                          ) : (
                            <p className="text-xs italic text-slate-400">No English translation</p>
                          )}
                        </div>
                      )}

                      {(langView === "BOTH" || langView === "HI") && (
                        <div className="space-y-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Hindi (हिन्दी)</span>
                          {hi ? (
                            <>
                              <p className="text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-pre-wrap">
                                {hi.statement}
                              </p>
                              {Array.isArray(hi.options) && (
                                <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                                  {hi.options.map((o: any, oIdx: number) => (
                                    <div key={oIdx} className="truncate">
                                      <strong>({String.fromCharCode(65 + oIdx)})</strong> {o.text ?? o.label ?? o}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </>
                          ) : (
                            <p className="text-xs italic text-slate-400">No Hindi translation</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs">
                  <span className="text-slate-500">
                    Page {safePage} of {totalPages} ({filteredQuestions.length} questions)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-slate-200 px-3 py-1 font-semibold disabled:opacity-40 dark:border-slate-700"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="rounded-lg border border-slate-200 px-3 py-1 font-semibold disabled:opacity-40 dark:border-slate-700"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Question Preview Modal */}
      {previewEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Question Preview</h3>
              <button type="button" onClick={() => setPreviewEntry(null)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            {previewEntry.question.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewEntry.question.imageUrl} alt="Diagram" className="max-h-52 mx-auto rounded-lg border" />
            )}
            {previewEntry.question.translations.map((t) => (
              <div key={t.language} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800 space-y-2">
                <span className="text-[10px] font-bold uppercase text-emerald-600">{t.language}</span>
                <p className="text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-pre-wrap">{t.statement}</p>
                {Array.isArray(t.options) && (
                  <div className="grid grid-cols-2 gap-1 text-xs">
                    {t.options.map((o: any, i: number) => (
                      <div key={i}>
                        <strong>({String.fromCharCode(65 + i)})</strong> {o.text ?? o.label ?? o}
                      </div>
                    ))}
                  </div>
                )}
                {t.solution && (
                  <div className="border-t border-slate-100 pt-2 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                    <strong>Solution:</strong> {t.solution}
                  </div>
                )}
              </div>
            ))}
            <div className="rounded-xl bg-sky-50 p-3 text-xs text-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
              <strong>Reference:</strong> {formatSelectionBankReference(previewEntry)}
              {previewEntry.sourceUrl && (
                <div className="mt-1">
                  <a href={previewEntry.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
                    {previewEntry.sourceUrl}
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk Import Topics Modal with Editable Preview */}
      {showBulkTopics && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveBulkTopics}
            className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Import NCERT Topic List</h3>
            {bulkTopicPreview.length === 0 ? (
              <>
                <p className="text-xs text-slate-500">
                  Paste one topic per line (optionally prefixed with topic number, e.g. <code>12.1 General Introduction</code>). You can edit them before saving.
                </p>
                <textarea
                  rows={8}
                  value={bulkTopicsText}
                  onChange={(e) => setBulkTopicsText(e.target.value)}
                  placeholder={"Classification of Organic Compounds\nNomenclature\nIsomerism\nElectronic Effects\nResonance"}
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkTopics(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleParseBulkTopics}
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500"
                  >
                    Preview &amp; Edit Topics
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-slate-500">Review and edit topics before saving:</p>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {bulkTopicPreview.map((tp, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5">
                      <input
                        value={tp.topicNumber}
                        onChange={(e) => {
                          const next = [...bulkTopicPreview];
                          next[idx] = { ...tp, topicNumber: e.target.value };
                          setBulkTopicPreview(next);
                        }}
                        placeholder="No."
                        className="col-span-2 rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                      <input
                        value={tp.title}
                        onChange={(e) => {
                          const next = [...bulkTopicPreview];
                          next[idx] = { ...tp, title: e.target.value };
                          setBulkTopicPreview(next);
                        }}
                        className="col-span-5 rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                      <input
                        value={tp.titleHindi}
                        onChange={(e) => {
                          const next = [...bulkTopicPreview];
                          next[idx] = { ...tp, titleHindi: e.target.value };
                          setBulkTopicPreview(next);
                        }}
                        placeholder="Hindi (Opt)"
                        className="col-span-4 rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setBulkTopicPreview(bulkTopicPreview.filter((_, i) => i !== idx))}
                        className="col-span-1 text-rose-500"
                      >
                        <X className="h-3.5 w-3.5 mx-auto" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkTopicPreview([])}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    Save {bulkTopicPreview.length} Topics
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}

      {/* Edit Topic Modal */}
      {editingTopic && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveTopicEdit}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Edit Topic</h3>
            <input
              value={editingTopic.topicNumber || ""}
              onChange={(e) => setEditingTopic({ ...editingTopic, topicNumber: e.target.value })}
              placeholder="Topic Number"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              required
              value={editingTopic.title}
              onChange={(e) => setEditingTopic({ ...editingTopic, title: e.target.value })}
              placeholder="Topic Title"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              value={editingTopic.titleHindi || ""}
              onChange={(e) => setEditingTopic({ ...editingTopic, titleHindi: e.target.value })}
              placeholder="Hindi Title"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTopic(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* UnifiedQuestionEditor Modal */}
      {editorState.open && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/70 p-4 backdrop-blur-xs">
          <div className="mx-auto max-w-6xl rounded-2xl bg-white dark:bg-slate-950 p-4 shadow-2xl">
            <UnifiedQuestionEditor
              mode="bank"
              questionId={editorState.questionId}
              initialQuestion={
                editorState.questionId
                  ? undefined
                  : { subject: chapter.subject.name, chapter: chapter.title }
              }
              onClose={() => setEditorState({ open: false })}
              onSaveSuccess={(saved) => {
                setEditorState({ open: false });
                if (!editorState.questionId && saved?.id) {
                  setPendingNewQuestionId(saved.id);
                } else {
                  reloadChapter();
                }
              }}
            />
          </div>
        </div>
      )}

      {/* Assign Topic & Reference after creating a new Question */}
      {pendingNewQuestionId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleLinkNewQuestion}
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Assign Topic &amp; Source Reference
            </h3>
            <ReferenceAndTopicFields
              topics={chapter.topics}
              targetTopicId={targetTopicId}
              setTargetTopicId={setTargetTopicId}
              targetSubtopicId={targetSubtopicId}
              setTargetSubtopicId={setTargetSubtopicId}
              refType={refType}
              setRefType={setRefType}
              examName={examName}
              setExamName={setExamName}
              examYear={examYear}
              setExamYear={setExamYear}
              sourceBook={sourceBook}
              setSourceBook={setSourceBook}
              chapterRef={chapterRef}
              setChapterRef={setChapterRef}
              topicRef={topicRef}
              setTopicRef={setTopicRef}
              pageNumber={pageNumber}
              setPageNumber={setPageNumber}
              questionNumber={questionNumber}
              setQuestionNumber={setQuestionNumber}
              sourceUrl={sourceUrl}
              setSourceUrl={setSourceUrl}
              additionalDetails={additionalDetails}
              setAdditionalDetails={setAdditionalDetails}
              extraRefs={extraRefs}
              setExtraRefs={setExtraRefs}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingNewQuestionId(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white">
                Add to Selection Bank
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Reference / Topic Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveEntryMeta}
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Edit Topic &amp; Reference Metadata
            </h3>
            <ReferenceAndTopicFields
              topics={chapter.topics}
              targetTopicId={targetTopicId}
              setTargetTopicId={setTargetTopicId}
              targetSubtopicId={targetSubtopicId}
              setTargetSubtopicId={setTargetSubtopicId}
              refType={refType}
              setRefType={setRefType}
              examName={examName}
              setExamName={setExamName}
              examYear={examYear}
              setExamYear={setExamYear}
              sourceBook={sourceBook}
              setSourceBook={setSourceBook}
              chapterRef={chapterRef}
              setChapterRef={setChapterRef}
              topicRef={topicRef}
              setTopicRef={setTopicRef}
              pageNumber={pageNumber}
              setPageNumber={setPageNumber}
              questionNumber={questionNumber}
              setQuestionNumber={setQuestionNumber}
              sourceUrl={sourceUrl}
              setSourceUrl={setSourceUrl}
              additionalDetails={additionalDetails}
              setAdditionalDetails={setAdditionalDetails}
              extraRefs={extraRefs}
              setExtraRefs={setExtraRefs}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Import Questions Modal with Editable Review Screen */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Import &amp; Review Questions
                </h3>
                <p className="text-[11px] text-slate-500">
                  Imported questions are saved as Pending Verification (never auto-Verified). Need PDF/OCR extraction?{" "}
                  <Link href="/team/question-extract" className="text-blue-600 underline">
                    Question Extract
                  </Link>{" "}
                  ·{" "}
                  <Link href="/team/pyq-library/import" className="text-blue-600 underline">
                    Import PYQ PDF
                  </Link>
                </p>
              </div>
              <button type="button" onClick={() => setShowImportModal(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setImportMode("ids")}
                className={`rounded-lg py-1.5 text-xs font-bold ${
                  importMode === "ids" ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white" : "text-slate-500"
                }`}
              >
                Import by Question IDs / Codes
              </button>
              <button
                type="button"
                onClick={() => setImportMode("search")}
                className={`rounded-lg py-1.5 text-xs font-bold ${
                  importMode === "search" ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white" : "text-slate-500"
                }`}
              >
                Search Question Bank
              </button>
            </div>

            {importMode === "ids" ? (
              <div className="flex gap-2">
                <textarea
                  rows={2}
                  value={rawIdsInput}
                  onChange={(e) => setRawIdsInput(e.target.value)}
                  placeholder="Paste Question IDs or Codes (comma, space, or newline separated)..."
                  className="flex-1 rounded-xl border border-slate-200 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleLookupImport}
                  disabled={searchingImport}
                  className="rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-500"
                >
                  {searchingImport ? "Loading..." : "Fetch"}
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search question text, topic, or code..."
                  className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleLookupImport}
                  disabled={searchingImport}
                  className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-500"
                >
                  <Search className="h-3.5 w-3.5" />
                  {searchingImport ? "..." : "Search"}
                </button>
              </div>
            )}

            {previewQuestions.length > 0 && (
              <div className="space-y-3 max-h-60 overflow-y-auto rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                {previewQuestions.map((pq) => {
                  const checked = selectedImportIds.includes(pq.id);
                  const ed = reviewedMap[pq.id] || { enStatement: "", hiStatement: "", enSolution: "", hiSolution: "" };
                  return (
                    <div key={pq.id} className="rounded-xl border border-slate-100 p-2.5 dark:border-slate-800 space-y-2">
                      <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedImportIds((prev) =>
                              prev.includes(pq.id) ? prev.filter((x) => x !== pq.id) : [...prev, pq.id]
                            )
                          }
                          className="rounded"
                        />
                        <span className="font-mono text-[11px] text-blue-600">{pq.questionCode || pq.id}</span>
                      </label>
                      {checked && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pl-5">
                          <textarea
                            rows={2}
                            value={ed.enStatement}
                            onChange={(e) =>
                              setReviewedMap((prev) => ({
                                ...prev,
                                [pq.id]: { ...ed, enStatement: e.target.value },
                              }))
                            }
                            placeholder="English Statement"
                            className="rounded-lg border border-slate-200 p-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                          <textarea
                            rows={2}
                            value={ed.hiStatement}
                            onChange={(e) =>
                              setReviewedMap((prev) => ({
                                ...prev,
                                [pq.id]: { ...ed, hiStatement: e.target.value },
                              }))
                            }
                            placeholder="Hindi Statement"
                            className="rounded-lg border border-slate-200 p-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <ReferenceAndTopicFields
              topics={chapter.topics}
              targetTopicId={targetTopicId}
              setTargetTopicId={setTargetTopicId}
              targetSubtopicId={targetSubtopicId}
              setTargetSubtopicId={setTargetSubtopicId}
              refType={refType}
              setRefType={setRefType}
              examName={examName}
              setExamName={setExamName}
              examYear={examYear}
              setExamYear={setExamYear}
              sourceBook={sourceBook}
              setSourceBook={setSourceBook}
              chapterRef={chapterRef}
              setChapterRef={setChapterRef}
              topicRef={topicRef}
              setTopicRef={setTopicRef}
              pageNumber={pageNumber}
              setPageNumber={setPageNumber}
              questionNumber={questionNumber}
              setQuestionNumber={setQuestionNumber}
              sourceUrl={sourceUrl}
              setSourceUrl={setSourceUrl}
              additionalDetails={additionalDetails}
              setAdditionalDetails={setAdditionalDetails}
              extraRefs={extraRefs}
              setExtraRefs={setExtraRefs}
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
              >
                <CheckCircle2 className="h-4 w-4" />
                Import Selected ({selectedImportIds.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Verification Workflow Modal */}
      {verifyingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveVerification}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4"
          >
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-emerald-600" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Question Verification Checklist
              </h3>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              {[
                { key: "checkQuestionAccuracy", label: "Question accuracy verified" },
                { key: "checkAnswerAccuracy", label: "Correct answer accuracy verified" },
                { key: "checkSolutionAccuracy", label: "Solution accuracy verified" },
                { key: "checkHindiAccuracy", label: "Hindi translation accuracy verified" },
                { key: "checkEnglishAccuracy", label: "English translation accuracy verified" },
                { key: "checkReferenceVerified", label: "Reference / source metadata verified" },
              ].map((item) => (
                <label key={item.key} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={(vChecks as any)[item.key]}
                    onChange={(e) => setVChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                    className="rounded text-emerald-600"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Status</label>
              <select
                value={vStatus}
                onChange={(e) => setVStatus(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {SELECTION_BANK_VERIFICATION_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              rows={2}
              value={vNotes}
              onChange={(e) => setVNotes(e.target.value)}
              placeholder="Verification notes (optional)..."
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyingEntry(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white">
                Save Verification
              </button>
            </div>
          </form>
        </div>
      )}

      <SelectionBankPdfModal
        isOpen={showPdfModal}
        onClose={() => setShowPdfModal(false)}
        subjectId={chapter.subjectId}
        subjectName={chapter.subject.name}
        chapterId={chapter.id}
        chapterTitle={chapter.title}
        topics={chapter.topics}
        selectedEntryIds={selectedEntryIds}
      />
    </div>
  );
}

function ReferenceAndTopicFields({
  topics,
  targetTopicId,
  setTargetTopicId,
  targetSubtopicId,
  setTargetSubtopicId,
  refType,
  setRefType,
  examName,
  setExamName,
  examYear,
  setExamYear,
  sourceBook,
  setSourceBook,
  chapterRef,
  setChapterRef,
  topicRef,
  setTopicRef,
  pageNumber,
  setPageNumber,
  questionNumber,
  setQuestionNumber,
  sourceUrl,
  setSourceUrl,
  additionalDetails,
  setAdditionalDetails,
  extraRefs,
  setExtraRefs,
}: {
  topics: TopicItem[];
  targetTopicId: string;
  setTargetTopicId: (v: string) => void;
  targetSubtopicId: string;
  setTargetSubtopicId: (v: string) => void;
  refType: string;
  setRefType: (v: string) => void;
  examName: string;
  setExamName: (v: string) => void;
  examYear: string;
  setExamYear: (v: string) => void;
  sourceBook: string;
  setSourceBook: (v: string) => void;
  chapterRef: string;
  setChapterRef: (v: string) => void;
  topicRef: string;
  setTopicRef: (v: string) => void;
  pageNumber: string;
  setPageNumber: (v: string) => void;
  questionNumber: string;
  setQuestionNumber: (v: string) => void;
  sourceUrl: string;
  setSourceUrl: (v: string) => void;
  additionalDetails: string;
  setAdditionalDetails: (v: string) => void;
  extraRefs: SelectionBankReferenceItem[];
  setExtraRefs: (v: SelectionBankReferenceItem[]) => void;
}) {
  const subtopics = topics.find((t) => t.id === targetTopicId)?.subtopics || [];

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">NCERT Topic *</label>
        <select
          required
          value={targetTopicId}
          onChange={(e) => {
            setTargetTopicId(e.target.value);
            setTargetSubtopicId("");
          }}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="">-- Select Topic --</option>
          {topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.topicNumber ? `${t.topicNumber} ` : ""}
              {t.title}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Subtopic (Optional)</label>
        <select
          value={targetSubtopicId}
          onChange={(e) => setTargetSubtopicId(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="">-- None --</option>
          {subtopics.map((st) => (
            <option key={st.id} value={st.id}>
              {st.subtopicNumber ? `${st.subtopicNumber} ` : ""}
              {st.title}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Reference Type *</label>
        <select
          value={refType}
          onChange={(e) => setRefType(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          {SELECTION_BANK_REFERENCE_TYPES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Exam Name</label>
        <input
          value={examName}
          onChange={(e) => setExamName(e.target.value)}
          placeholder="e.g. NEET UG / JEE Main"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Exam Year</label>
        <input
          value={examYear}
          onChange={(e) => setExamYear(e.target.value)}
          placeholder="e.g. 2023"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Book / Source Name</label>
        <input
          value={sourceBook}
          onChange={(e) => setSourceBook(e.target.value)}
          placeholder="e.g. NCERT Class 11 Part 2"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Chapter Reference</label>
        <input
          value={chapterRef}
          onChange={(e) => setChapterRef(e.target.value)}
          placeholder="e.g. Unit 12"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Topic Reference</label>
        <input
          value={topicRef}
          onChange={(e) => setTopicRef(e.target.value)}
          placeholder="e.g. 12.6.2 Resonance"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Page Number</label>
        <input
          value={pageNumber}
          onChange={(e) => setPageNumber(e.target.value)}
          placeholder="e.g. 342"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Question Number</label>
        <input
          value={questionNumber}
          onChange={(e) => setQuestionNumber(e.target.value)}
          placeholder="e.g. 12.14"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="sm:col-span-2 space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Source URL (Optional)</label>
        <input
          value={sourceUrl}
          onChange={(e) => setSourceUrl(e.target.value)}
          placeholder="https://..."
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      <div className="sm:col-span-2 space-y-1">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Additional Source Details</label>
        <input
          value={additionalDetails}
          onChange={(e) => setAdditionalDetails(e.target.value)}
          placeholder="Optional notes on modification or source..."
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>

      {/* Multiple References */}
      <div className="sm:col-span-2 space-y-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-slate-500">Additional References ({extraRefs.length})</span>
          <button
            type="button"
            onClick={() =>
              setExtraRefs([...extraRefs, { referenceType: "NCERT", examYear: "", sourceBook: "" }])
            }
            className="text-[11px] font-bold text-blue-600 hover:underline"
          >
            + Add Another Reference
          </button>
        </div>
        {extraRefs.map((er, i) => (
          <div key={i} className="grid grid-cols-12 gap-1.5 items-center">
            <select
              value={er.referenceType}
              onChange={(e) => {
                const next = [...extraRefs];
                next[i] = { ...er, referenceType: e.target.value };
                setExtraRefs(next);
              }}
              className="col-span-4 rounded-lg border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {SELECTION_BANK_REFERENCE_TYPES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <input
              value={er.examYear || ""}
              onChange={(e) => {
                const next = [...extraRefs];
                next[i] = { ...er, examYear: e.target.value };
                setExtraRefs(next);
              }}
              placeholder="Year"
              className="col-span-2 rounded-lg border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              value={er.sourceBook || ""}
              onChange={(e) => {
                const next = [...extraRefs];
                next[i] = { ...er, sourceBook: e.target.value };
                setExtraRefs(next);
              }}
              placeholder="Book / Source / Details"
              className="col-span-5 rounded-lg border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="button"
              onClick={() => setExtraRefs(extraRefs.filter((_, idx) => idx !== i))}
              className="col-span-1 text-rose-500"
            >
              <X className="h-3.5 w-3.5 mx-auto" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
