import { getServerSession } from "next-auth";
import zlib from "zlib";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";

const MAX_BYTES = 5 * 1024 * 1024; // 5MB

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_ACCESS);

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return apiError("No file uploaded.", 400);
    }
    if (file.size > MAX_BYTES) {
      return apiError("File exceeds 5MB limit.", 400);
    }

    const name = file.name.toLowerCase();
    const buf = Buffer.from(await file.arrayBuffer());

    if (name.endsWith(".txt") || name.endsWith(".md") || file.type.startsWith("text/")) {
      const text = buf.toString("utf8").trim();
      return apiSuccess({ text, filename: file.name, format: "TXT" });
    }

    if (name.endsWith(".docx")) {
      // Lightweight DOCX XML extraction without extra dependencies using zlib / zip local file scan
      const text = extractTextFromDocxBuffer(buf);
      if (!text) {
        return apiError("Could not extract readable text from this DOCX file.", 422);
      }
      return apiSuccess({ text, filename: file.name, format: "DOCX" });
    }

    return apiError("Unsupported file format. Please upload a .txt, .md, or .docx file.", 400);
  } catch (err) {
    return handleApiError(err);
  }
}

function extractTextFromDocxBuffer(buf: Buffer): string {
  // Find word/document.xml inside ZIP local file headers (PK\x03\x04)
  let offset = 0;
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const compressionMethod = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const fileNameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const fileName = buf.toString("utf8", offset + 30, offset + 30 + fileNameLen);
    const dataStart = offset + 30 + fileNameLen + extraLen;
    const dataEnd = dataStart + compressedSize;

    if (fileName === "word/document.xml" && compressedSize > 0 && dataEnd <= buf.length) {
      const raw = buf.subarray(dataStart, dataEnd);
      const xmlBuf = compressionMethod === 8 ? zlib.inflateRawSync(raw) : raw;
      const xml = xmlBuf.toString("utf8");
      return xml
        .replace(/<\/w:p>/g, "\n")
        .replace(/<w:tab\/>/g, "\t")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }

    if (compressedSize === 0) break;
    offset = dataEnd;
  }
  return "";
}
