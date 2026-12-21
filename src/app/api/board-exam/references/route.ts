import { NextRequest, NextResponse } from "next/server";
import { BOARDS } from "@/lib/ai-chat/boardExam";
import { analyzeBoardReferences } from "@/lib/board-exam/reference-analyzer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const board = searchParams.get("board") || "BIHAR_BOARD";
    const className = searchParams.get("className") || "12th";
    const subject = searchParams.get("subject") || "Physics";

    const boardEntry = BOARDS.find((b) => b.value === board);
    const boardLabel = boardEntry?.label || board;

    const analysis = await analyzeBoardReferences({
      boardCode: board,
      boardLabel,
      className,
      subject,
    });

    return NextResponse.json({ analysis });
  } catch (error) {
    console.error("[GET /api/board-exam/references] error:", error);
    return NextResponse.json({ error: "Failed to analyze reference documents" }, { status: 500 });
  }
}
