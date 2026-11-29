"use client";

import React, { useState } from "react";

export type TeacherPollForm = {
  questionText: string;
  options: string[];
  correctOption: string;
  timeLimitSec: number;
};

export type TeacherPollCreationModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onPublish: (pollData: {
    questionText: string;
    options: Array<{ key: string; label: string }>;
    correctOption?: string;
    timeLimitSec: number;
  }) => Promise<void> | void;
  launching?: boolean;
  error?: string | null;
  embedded?: boolean;
};

export function TeacherPollCreationModal({
  isOpen,
  onClose,
  onPublish,
  launching = false,
  error = null,
  embedded = false,
}: TeacherPollCreationModalProps) {
  const [questionText, setQuestionText] = useState("");
  const [options, setOptions] = useState<string[]>([
    "Option A",
    "Option B",
    "Option C",
    "Option D",
  ]);
  const [correctOption, setCorrectOption] = useState<string>("");
  const [timeLimitSec, setTimeLimitSec] = useState<number>(30);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleOptionChange = (index: number, val: string) => {
    setOptions((prev) => {
      const next = [...prev];
      next[index] = val;
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const filledOptions = options
      .map((label, idx) => ({
        key: String.fromCharCode(65 + idx),
        label: label.trim(),
      }))
      .filter((o) => o.label.length > 0);

    if (filledOptions.length < 2) {
      setLocalError("Please provide at least 2 options.");
      return;
    }

    onPublish({
      questionText: questionText.trim(),
      options: filledOptions,
      correctOption: correctOption || undefined,
      timeLimitSec,
    });
  };

  const card = (
    <div
      className="pointer-events-auto w-[min(264px,calc(100vw-1.5rem))] bg-[#10131e]/95 backdrop-blur-md border border-[#2d334d] rounded-xl shadow-2xl overflow-hidden flex flex-col text-white animate-in zoom-in-95 duration-150"
      role="dialog"
      aria-label="Create Live Poll"
    >
      {/* Compact Draggable Header */}
      <div
        data-poll-drag-handle="true"
        className="flex items-center justify-between px-3 py-2 border-b border-[#232738] bg-[#151928] cursor-grab active:cursor-grabbing select-none"
        title="Drag to move anywhere on presentation"
      >
        <div className="flex items-center gap-1.5">
          <span className="material-symbols-outlined text-gray-400 text-xs">drag_indicator</span>
          <span className="material-symbols-outlined text-blue-400 text-base">how_to_vote</span>
          <h3 className="text-xs font-bold text-gray-100">Quick Poll</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-gray-400 hover:text-white hover:bg-[#232738] transition cursor-pointer"
          title="Cancel"
        >
          <span className="material-symbols-outlined text-sm">close</span>
        </button>
      </div>

        {/* Compact Form Body */}
        <form onSubmit={handleSubmit} className="p-2.5 flex flex-col gap-2">
          {(localError || error) && (
            <p className="text-[10px] font-semibold text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-lg px-2 py-1">
              {localError || error}
            </p>
          )}

          {/* Optional 1-line Question Input */}
          <input
            type="text"
            value={questionText}
            onChange={(e) => setQuestionText(e.target.value)}
            placeholder="Question label (optional for slide)..."
            className="w-full bg-[#171a29] border border-[#2d3248] rounded-lg px-2 py-1.5 text-[11px] text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 transition"
          />

          {/* Correct Answer Quick Selector + Compact Option Labels */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[9px] font-bold text-gray-400 uppercase tracking-wider">
              <span>Options (Tap letter = Correct)</span>
              {correctOption && <span className="text-emerald-400">Ans: {correctOption}</span>}
            </div>

            <div className="grid grid-cols-2 gap-1">
              {options.map((optVal, idx) => {
                const key = String.fromCharCode(65 + idx);
                const isCorrect = correctOption === key;

                return (
                  <div
                    key={key}
                    className={`flex items-center gap-1 px-1.5 py-1 rounded-lg border transition ${
                      isCorrect
                        ? "border-emerald-500/80 bg-emerald-950/30"
                        : "border-[#2a2f44] bg-[#171a29]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setCorrectOption((prev) => (prev === key ? "" : key))}
                      className={`w-6 h-6 rounded text-[11px] font-mono font-black flex items-center justify-center transition cursor-pointer shrink-0 ${
                        isCorrect
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "bg-[#232738] text-gray-300 hover:bg-blue-600 hover:text-white"
                      }`}
                      title={isCorrect ? "Unmark correct" : "Mark correct"}
                    >
                      {key}
                    </button>
                    <input
                      type="text"
                      value={optVal}
                      onChange={(e) => handleOptionChange(idx, e.target.value)}
                      placeholder={key}
                      className="min-w-0 flex-1 bg-transparent text-[10px] text-white placeholder-gray-500 outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Timer Selection */}
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-bold text-gray-400">Timer:</span>
            <div className="flex items-center gap-1">
              {[15, 30, 45, 60, 90].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setTimeLimitSec(sec)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition cursor-pointer ${
                    timeLimitSec === sec
                      ? "bg-blue-600 text-white shadow-xs"
                      : "bg-[#1d2133] text-gray-400 hover:text-gray-200 border border-[#2b3047]"
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          {/* Publish & Cancel */}
          <div className="flex items-center gap-1.5 pt-1 border-t border-[#232738]">
            <button
              type="button"
              onClick={onClose}
              disabled={launching}
              className="px-3 py-1.5 rounded-lg border border-[#2d3248] bg-[#171a29] hover:bg-[#20253a] text-[11px] font-bold text-gray-300 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={launching}
              className="flex-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold transition shadow-md shadow-blue-600/20 flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {launching ? (
                <>
                  <span className="material-symbols-outlined text-xs animate-spin">
                    progress_activity
                  </span>
                  <span>Launching...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-xs">send</span>
                  <span>Launch Poll</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
  );

  if (embedded) return card;

  return (
    <div className="fixed z-50 bottom-20 right-3 sm:right-6 pointer-events-none animate-in fade-in duration-150">
      {card}
    </div>
  );
}
