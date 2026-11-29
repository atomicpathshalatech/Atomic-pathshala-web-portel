"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Award,
  BookOpen,
  CheckCircle2,
  FileDown,
  Layers,
  Pencil,
  Plus,
  Power,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SelectionBankPdfModal } from "./SelectionBankPdfModal";

export interface SubjectItem {
  id: string;
  name: string;
  nameHindi: string | null;
  slug: string;
  order: number;
  isSystem: boolean;
  isActive: boolean;
  chapterCount: number;
  topicCount: number;
  questionCount: number;
  verifiedCount: number;
  pendingOrDraftCount: number;
}

interface ChapterItem {
  id: string;
  subjectId: string;
  title: string;
  titleHindi: string | null;
  chapterNumber: number;
  order: number;
  ncertReference: string | null;
  classLevel: string | null;
  academicChapterId: string | null;
  isCustom: boolean;
  topicCount: number;
  questionCount: number;
  verifiedCount: number;
  pendingCount: number;
  draftCount: number;
}

interface AcademicChapterOption {
  id: string;
  title: string;
  titleHindi: string | null;
  chapterNumber: number;
  classLevel: string | null;
  topics: Array<{ id: string; topicNumber: string; title: string }>;
}

export function SelectionBankWorkspace({
  initialSubjects,
  permissions,
}: {
  initialSubjects: SubjectItem[];
  permissions: {
    canCreate: boolean;
    canUpdate: boolean;
    canDelete: boolean;
  };
}) {
  const [subjects, setSubjects] = useState<SubjectItem[]>(initialSubjects);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(initialSubjects[0]?.id || "");
  const [chapters, setChapters] = useState<ChapterItem[]>([]);
  const [academicChapters, setAcademicChapters] = useState<AcademicChapterOption[]>([]);
  const [loadingChapters, setLoadingChapters] = useState(false);
  const [search, setSearch] = useState("");

  // Modals
  const [showNewSubject, setShowNewSubject] = useState(false);
  const [editingSubject, setEditingSubject] = useState<SubjectItem | null>(null);
  const [newSubjName, setNewSubjName] = useState("");
  const [newSubjHindi, setNewSubjHindi] = useState("");
  const [showDisabledSubjects, setShowDisabledSubjects] = useState(false);

  const [showChapterModal, setShowChapterModal] = useState(false);
  const [chapterMode, setChapterMode] = useState<"existing" | "custom">("existing");
  const [selectedAcademicId, setSelectedAcademicId] = useState("");
  const [chTitle, setChTitle] = useState("");
  const [chTitleHindi, setChTitleHindi] = useState("");
  const [chNumber, setChNumber] = useState("1");
  const [chNcertRef, setChNcertRef] = useState("");
  const [chClassLevel, setChClassLevel] = useState("Class 11");
  const [editingChapter, setEditingChapter] = useState<ChapterItem | null>(null);

  const [showPdfModal, setShowPdfModal] = useState(false);

  const selectedSubject = subjects.find((s) => s.id === selectedSubjectId) || subjects[0];

  const loadChapters = async (subjectId: string) => {
    if (!subjectId) return;
    setLoadingChapters(true);
    try {
      const res = await fetch(`/api/selection-bank/chapters?subjectId=${subjectId}&includeAcademic=1`);
      const data = await res.json();
      if (res.ok) {
        setChapters(data.chapters || []);
        setAcademicChapters(data.academicChapters || []);
      }
    } catch {
      toast.error("Failed to load chapters");
    } finally {
      setLoadingChapters(false);
    }
  };

  useEffect(() => {
    if (selectedSubjectId) {
      loadChapters(selectedSubjectId);
    }
  }, [selectedSubjectId]);

  const refreshSubjects = async (includeDisabled = showDisabledSubjects) => {
    const listRes = await fetch(`/api/selection-bank/subjects?includeDisabled=${includeDisabled ? "1" : "0"}`);
    const listData = await listRes.json();
    if (listRes.ok) {
      setSubjects(listData.subjects || []);
    }
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingSubject) {
        const res = await fetch("/api/selection-bank/subjects", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: editingSubject.id,
            name: newSubjName,
            nameHindi: newSubjHindi,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Update failed");
        toast.success("Subject updated");
        setShowNewSubject(false);
        setEditingSubject(null);
        await refreshSubjects();
      } else {
        const res = await fetch("/api/selection-bank/subjects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: newSubjName, nameHindi: newSubjHindi }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed");
        toast.success("Subject created");
        setShowNewSubject(false);
        setNewSubjName("");
        setNewSubjHindi("");
        await refreshSubjects();
        setSelectedSubjectId(data.subject.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save subject");
    }
  };

  const handleToggleSubjectActive = async (subj: SubjectItem) => {
    try {
      const res = await fetch("/api/selection-bank/subjects", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: subj.id, isActive: !subj.isActive }),
      });
      if (!res.ok) throw new Error("Failed");
      toast.success(subj.isActive ? "Subject disabled" : "Subject enabled");
      await refreshSubjects();
    } catch {
      toast.error("Failed to update subject status");
    }
  };

  const handleMoveChapter = async (index: number, dir: -1 | 1) => {
    const next = [...chapters];
    const a = next[index];
    const b = next[index + dir];
    if (!a || !b) return;
    next[index] = b;
    next[index + dir] = a;
    setChapters(next);
    await fetch("/api/selection-bank/chapters", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedChapterIds: next.map((c) => c.id) }),
    });
  };

  const openAddChapterModal = () => {
    setEditingChapter(null);
    setChapterMode(academicChapters.length > 0 ? "existing" : "custom");
    setSelectedAcademicId("");
    setChTitle("");
    setChTitleHindi("");
    setChNumber(String(chapters.length + 1));
    setChNcertRef("");
    setChClassLevel("Class 11");
    setShowChapterModal(true);
  };

  const openEditChapterModal = (ch: ChapterItem) => {
    setEditingChapter(ch);
    setChapterMode("custom");
    setChTitle(ch.title);
    setChTitleHindi(ch.titleHindi || "");
    setChNumber(String(ch.chapterNumber));
    setChNcertRef(ch.ncertReference || "");
    setChClassLevel(ch.classLevel || "");
    setShowChapterModal(true);
  };

  const handleSelectAcademicChapter = (id: string) => {
    setSelectedAcademicId(id);
    const found = academicChapters.find((a) => a.id === id);
    if (found) {
      setChTitle(found.title);
      setChTitleHindi(found.titleHindi || "");
      setChNumber(String(found.chapterNumber));
      setChClassLevel(found.classLevel || "Class 11");
      setChNcertRef(`NCERT ${found.classLevel || ""} Ch.${found.chapterNumber}`.trim());
    }
  };

  const handleSaveChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingChapter) {
        const res = await fetch(`/api/selection-bank/chapters/${editingChapter.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: chTitle,
            titleHindi: chTitleHindi,
            chapterNumber: Number(chNumber) || 1,
            ncertReference: chNcertRef,
            classLevel: chClassLevel,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Update failed");
        toast.success("Chapter updated");
      } else {
        const res = await fetch("/api/selection-bank/chapters", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subjectId: selectedSubjectId,
            title: chTitle,
            titleHindi: chTitleHindi,
            chapterNumber: Number(chNumber) || 1,
            ncertReference: chNcertRef,
            classLevel: chClassLevel,
            academicChapterId: chapterMode === "existing" ? selectedAcademicId || undefined : undefined,
            isCustom: chapterMode === "custom",
            importAcademicTopics: chapterMode === "existing",
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Create failed");
        toast.success("Chapter added to Selection Bank");
      }
      setShowChapterModal(false);
      loadChapters(selectedSubjectId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save chapter");
    }
  };

  const handleDeleteChapter = async (chapterId: string, title: string) => {
    if (!confirm(`Archive chapter "${title}" from Selection Bank? Underlying Question Bank questions remain untouched.`)) return;
    try {
      const res = await fetch(`/api/selection-bank/chapters/${chapterId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      toast.success("Chapter removed");
      loadChapters(selectedSubjectId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove chapter");
    }
  };

  const filteredChapters = chapters.filter((c) =>
    !search.trim()
      ? true
      : c.title.toLowerCase().includes(search.toLowerCase()) ||
        (c.titleHindi && c.titleHindi.toLowerCase().includes(search.toLowerCase())) ||
        (c.ncertReference && c.ncertReference.toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-5 dark:border-slate-800">
        <div>
          <Link
            href="/team/exercises"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Atomic Exercise
          </Link>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            <Award className="h-4 w-4" />
            Subject → Chapter → NCERT Topic → Verified Questions
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Atomic Selection Bank
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedSubject && (
            <button
              type="button"
              onClick={() => setShowPdfModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 cursor-pointer"
            >
              <FileDown className="h-4 w-4" />
              Export Subject PDF
            </button>
          )}
          {permissions.canCreate && (
            <button
              type="button"
              onClick={() => {
                setEditingSubject(null);
                setNewSubjName("");
                setNewSubjHindi("");
                setShowNewSubject(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              New Subject
            </button>
          )}
        </div>
      </div>

      {/* Subject Tabs / Cards */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Subjects</span>
        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 cursor-pointer">
          <input
            type="checkbox"
            checked={showDisabledSubjects}
            onChange={(e) => {
              const next = e.target.checked;
              setShowDisabledSubjects(next);
              void refreshSubjects(next);
            }}
            className="rounded border-slate-300"
          />
          Show Disabled
        </label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {subjects.map((subj) => {
          const active = subj.id === selectedSubjectId;
          return (
            <div
              key={subj.id}
              onClick={() => setSelectedSubjectId(subj.id)}
              className={`rounded-2xl border p-4 text-left transition cursor-pointer ${
                !subj.isActive ? "opacity-60" : ""
              } ${
                active
                  ? "border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500/40 dark:border-emerald-500 dark:bg-emerald-950/30"
                  : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-900 dark:text-white">{subj.name}</span>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  {permissions.canUpdate && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSubject(subj);
                          setNewSubjName(subj.name);
                          setNewSubjHindi(subj.nameHindi || "");
                          setShowNewSubject(true);
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        title="Edit subject"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleSubjectActive(subj)}
                        className={`rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                          subj.isActive ? "text-emerald-600" : "text-rose-500"
                        }`}
                        title={subj.isActive ? "Disable subject" : "Enable subject"}
                      >
                        <Power className="h-3 w-3" />
                      </button>
                    </>
                  )}
                  <Sparkles className={`h-4 w-4 ${active ? "text-emerald-600" : "text-slate-400"}`} />
                </div>
              </div>
              {subj.nameHindi && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{subj.nameHindi}</p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <span>{subj.chapterCount} Chapters</span>
                <span>{subj.topicCount} Topics</span>
                <span>{subj.questionCount} Questions</span>
                <span className="text-emerald-600 dark:text-emerald-400">{subj.verifiedCount} Verified</span>
              </div>
              {subj.pendingOrDraftCount > 0 && (
                <p className="mt-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                  {subj.pendingOrDraftCount} Draft / Pending
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Chapter Toolbar */}
      {selectedSubject && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${selectedSubject.name} chapters...`}
              className="h-9 w-full sm:w-72 rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          {permissions.canCreate && (
            <button
              type="button"
              onClick={openAddChapterModal}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-500 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add / Select Chapter
            </button>
          )}
        </div>
      )}

      {/* Chapters List */}
      {loadingChapters ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
          Loading chapters...
        </div>
      ) : filteredChapters.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-12 text-center dark:border-slate-700">
          <BookOpen className="mx-auto h-8 w-8 text-slate-400 mb-2" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            No chapters added to {selectedSubject?.name} yet
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Select an existing NCERT chapter (with its topics) or create a custom chapter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredChapters.map((ch, idx) => (
            <div
              key={ch.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-emerald-400 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    Ch. {ch.chapterNumber}
                    {ch.classLevel ? ` · ${ch.classLevel}` : ""}
                  </span>
                  <div className="flex items-center gap-1">
                    {permissions.canUpdate && !search.trim() && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleMoveChapter(idx, -1)}
                          disabled={idx === 0}
                          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                          title="Move up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveChapter(idx, 1)}
                          disabled={idx === filteredChapters.length - 1}
                          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                          title="Move down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    {permissions.canUpdate && (
                      <button
                        type="button"
                        onClick={() => openEditChapterModal(ch)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        title="Edit chapter"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {permissions.canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDeleteChapter(ch.id, ch.title)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                        title="Remove chapter"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <Link href={`/team/atomic-selection-bank/chapters/${ch.id}`} className="block group">
                  <h3 className="text-sm font-bold text-slate-900 group-hover:text-emerald-600 dark:text-white dark:group-hover:text-emerald-400">
                    {ch.title}
                  </h3>
                  {ch.titleHindi && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{ch.titleHindi}</p>
                  )}
                </Link>

                {ch.ncertReference && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ref: {ch.ncertReference}
                  </p>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <Layers className="h-3.5 w-3.5 text-blue-500" />
                    {ch.topicCount} Topics
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    {ch.verifiedCount}/{ch.questionCount} Verified
                  </span>
                  {ch.pendingCount > 0 && (
                    <span className="text-amber-600 dark:text-amber-400">
                      {ch.pendingCount} Pending
                    </span>
                  )}
                </div>
                <Link
                  href={`/team/atomic-selection-bank/chapters/${ch.id}`}
                  className="text-xs font-bold text-emerald-600 hover:underline dark:text-emerald-400"
                >
                  Manage →
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* New / Edit Subject Modal */}
      {showNewSubject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveSubject}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {editingSubject ? "Edit Subject" : "Create Subject"}
            </h3>
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Subject Name</label>
              <input
                required
                value={newSubjName}
                onChange={(e) => setNewSubjName(e.target.value)}
                placeholder="e.g. Mathematics"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Hindi Name (Optional)</label>
              <input
                value={newSubjHindi}
                onChange={(e) => setNewSubjHindi(e.target.value)}
                placeholder="e.g. गणित"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewSubject(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Chapter Modal */}
      {showChapterModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveChapter}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {editingChapter ? "Edit Chapter" : `Add Chapter to ${selectedSubject?.name}`}
            </h3>

            {!editingChapter && academicChapters.length > 0 && (
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setChapterMode("existing")}
                  className={`rounded-lg py-1.5 text-xs font-bold transition ${
                    chapterMode === "existing"
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                      : "text-slate-500"
                  }`}
                >
                  Select Existing NCERT Chapter
                </button>
                <button
                  type="button"
                  onClick={() => setChapterMode("custom")}
                  className={`rounded-lg py-1.5 text-xs font-bold transition ${
                    chapterMode === "custom"
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                      : "text-slate-500"
                  }`}
                >
                  Create Custom Chapter
                </button>
              </div>
            )}

            {!editingChapter && chapterMode === "existing" && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  Existing Chapter (Auto-imports NCERT Topics)
                </label>
                <select
                  value={selectedAcademicId}
                  onChange={(e) => handleSelectAcademicChapter(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">-- Choose an NCERT chapter --</option>
                  {academicChapters.map((ac) => (
                    <option key={ac.id} value={ac.id}>
                      {ac.classLevel ? `[${ac.classLevel}] ` : ""}Ch.{ac.chapterNumber}: {ac.title} ({ac.topics.length} topics)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2 space-y-1">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Chapter Title *</label>
                <input
                  required
                  value={chTitle}
                  onChange={(e) => setChTitle(e.target.value)}
                  placeholder="e.g. General Organic Chemistry"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2 space-y-1">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Hindi Title</label>
                <input
                  value={chTitleHindi}
                  onChange={(e) => setChTitleHindi(e.target.value)}
                  placeholder="Optional Hindi chapter title"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Chapter No.</label>
                <input
                  type="number"
                  min={1}
                  value={chNumber}
                  onChange={(e) => setChNumber(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Class Level</label>
                <input
                  value={chClassLevel}
                  onChange={(e) => setChClassLevel(e.target.value)}
                  placeholder="Class 11 / Class 12"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2 space-y-1">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">NCERT Reference</label>
                <input
                  value={chNcertRef}
                  onChange={(e) => setChNcertRef(e.target.value)}
                  placeholder="e.g. NCERT Class 11 Chemistry Part II, Unit 12"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowChapterModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
              >
                {editingChapter ? "Save Changes" : "Add Chapter"}
              </button>
            </div>
          </form>
        </div>
      )}

      {selectedSubject && (
        <SelectionBankPdfModal
          isOpen={showPdfModal}
          onClose={() => setShowPdfModal(false)}
          subjectId={selectedSubject.id}
          subjectName={selectedSubject.name}
          chapters={chapters.map((c) => ({
            id: c.id,
            title: c.title,
            chapterNumber: c.chapterNumber,
          }))}
        />
      )}
    </div>
  );
}
