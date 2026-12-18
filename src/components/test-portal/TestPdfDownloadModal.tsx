"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { FileText, CheckCircle, Download, ExternalLink, Sparkles, X } from "lucide-react";

interface TestPdfDownloadModalProps {
  testId: string;
  testName: string;
  testCode?: string;
  isOpen?: boolean;
  onClose?: () => void;
  triggerButton?: React.ReactNode;
  showCoverPreview?: boolean;
}

export function TestPdfDownloadModal({
  testId,
  testName,
  testCode,
  isOpen: controlledIsOpen,
  onClose: controlledOnClose,
  triggerButton,
  showCoverPreview,
}: TestPdfDownloadModalProps) {
  const pathname = usePathname();
  const [internalOpen, setInternalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Cover preview is for Team/Admin portal only - never on student side
  const canShowCoverPreview = showCoverPreview !== undefined ? showCoverPreview : Boolean(pathname?.startsWith("/team"));
  // Students get one file: questions, then the answer key, then solutions.
  const studentSide = !pathname?.startsWith("/team");

  const isModalOpen = controlledIsOpen !== undefined ? controlledIsOpen : internalOpen;
  const closeModal = controlledOnClose || (() => setInternalOpen(false));
  const openModal = () => setInternalOpen(true);

  // Straight download of a ready PDF file (no print dialog). The first
  // download of a test takes a few seconds while the PDF is prepared.
  const [preparing, setPreparing] = useState<null | "questions" | "solutions">(null);
  const handleDownload = (withSolution: boolean) => {
    const type = withSolution ? "solutions" : "questions";
    setPreparing(type);
    const a = document.createElement("a");
    a.href = `/api/tests/${testId}/pdf?type=${type}&download=1`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => setPreparing((p) => (p === type ? null : p)), 15000);
  };

  return (
    <>
      {triggerButton ? (
        <div onClick={openModal} className="inline-block cursor-pointer">
          {triggerButton}
        </div>
      ) : (
        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm transition hover:shadow"
        >
          <FileText className="w-4 h-4" />
          <span>Download Test PDF</span>
        </button>
      )}

      {isModalOpen && mounted && createPortal(
        <div className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-150">
          <div className="relative w-full max-w-lg max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white p-5 sm:p-6 relative shrink-0">
              <button
                type="button"
                onClick={closeModal}
                className="absolute top-4 right-4 sm:top-5 sm:right-5 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2 text-blue-300 text-xs font-bold uppercase tracking-wider mb-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Bilingual Test Booklet Export</span>
              </div>
              <h2 className="text-base sm:text-lg font-extrabold text-white leading-tight pr-8">
                {testName}
              </h2>
              {testCode && (
                <div className="mt-1 inline-block px-2.5 py-0.5 rounded-full bg-white/15 text-[11px] font-mono text-blue-200">
                  {testCode}
                </div>
              )}
            </div>

            {/* Modal Body: Two Primary Download Options */}
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
              {studentSide && (
                <div className="space-y-3">
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 flex flex-col gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-300 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">Question Paper PDF</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">Cover page, bilingual questions &amp; rough work sheets</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownload(false)}
                      className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>{preparing === "questions" ? "Preparing Question Paper…" : "Download Question Paper"}</span>
                    </button>
                  </div>

                  <div className="p-4 rounded-2xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/50 flex flex-col gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">Answer Key &amp; Solutions PDF</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">Master Answer Key grid &amp; step-by-step bilingual solutions</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownload(true)}
                      className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>{preparing === "solutions" ? "Preparing Solutions…" : "Download Answer Key & Solutions"}</span>
                    </button>
                  </div>
                </div>
              )}

              {!studentSide && (<>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Choose the export format you require. Both options are generated with full Atomic Pathshala branding, bilingual typesetting (Hindi + English), and mathematical formulas.
              </p>

              {/* Option 1: WITHOUT SOLUTION */}
              <div className="p-4 rounded-2xl border-2 border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/50 dark:bg-slate-800/50 transition group flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-900/50 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold text-xs">
                        1
                      </div>
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                        Question Paper (Without Solution)
                      </h3>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                      Exam Mode
                    </span>
                  </div>

                  <ul className="mt-2.5 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Atomic Pathshala Front Cover &amp; Official Instructions</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Section-wise bilingual questions (Hindi + English parallel columns)</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>3 Dedicated White Rough Work Pages</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Back Cover final examination rules</span>
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleDownload(false)}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-black dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{preparing === "questions" ? "Preparing PDF… download starts shortly" : "Download Question Paper PDF"}</span>
                </button>
              </div>

              {/* Option 2: WITH SOLUTION */}
              <div className="p-4 rounded-2xl border-2 border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/20 transition group flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-xs">
                        2
                      </div>
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                        Answer Key &amp; Solutions PDF
                      </h3>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                      Separate Key
                    </span>
                  </div>

                  <ul className="mt-2.5 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span><strong>Master Answer Key Grid Table</strong> (1, 2, 3, 4)</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Step-by-step bilingual Hints, Concepts &amp; Solutions</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>Decoupled from Question Paper (clean standalone PDF)</span>
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleDownload(true)}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{preparing === "solutions" ? "Preparing PDF… download starts shortly" : "Download Answer Key & Solutions PDF"}</span>
                </button>
              </div>
              </>)}

              {/* Cover Page Standalone Preview Quick Action - Team/Admin only, hidden on student side */}
              {canShowCoverPreview && (
                <div className="pt-1 flex items-center justify-between px-1">
                  <button
                    type="button"
                    onClick={() => window.open(`/api/tests/${testId}/export?type=cover&t=${Date.now()}`, "_blank")}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 font-semibold hover:underline cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Preview Authentic Front Cover (A4 Sheet AP-26)</span>
                    <ExternalLink className="w-3 h-3 opacity-70" />
                  </button>
                  <span className="text-[10px] text-slate-400 font-mono">Bilingual (EN + HI)</span>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-50 dark:bg-slate-800/80 px-6 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
              <div className="flex items-center gap-1">
                <Download className="w-3.5 h-3.5 text-blue-500" />
                <span>Direct PDF download</span>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="font-bold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
