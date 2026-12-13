import { createHash } from "node:crypto";

/**
 * Server-side upload validation for attendance documents. Trusts the file bytes,
 * not the browser's MIME type or extension: the declared type must match the
 * detected signature, and dangerous content is rejected.
 */

export const MAX_ATTENDANCE_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ATTENDANCE_PAGES = 40;

export type AttendanceFileKind = "pdf" | "jpeg" | "png" | "xlsx" | "csv";

export interface AttendanceFileInfo {
  kind: AttendanceFileKind;
  mimeType: string;
  sizeBytes: number;
  checksum: string; // sha256 hex
  pageCount: number | null; // PDFs only
}

export type ValidationResult =
  { ok: true; info: AttendanceFileInfo } | { ok: false; code: string; message: string };

const MIME_BY_KIND: Record<AttendanceFileKind, string> = {
  pdf: "application/pdf",
  jpeg: "image/jpeg",
  png: "image/png",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};

const EXTENSION_KIND: Record<string, AttendanceFileKind> = {
  pdf: "pdf",
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  xlsx: "xlsx",
  csv: "csv",
};

const PDF_DANGEROUS = [/\/JavaScript\b/, /\/JS\b/, /\/Launch\b/, /\/EmbeddedFile\b/];

function fail(code: string, message: string): ValidationResult {
  return { ok: false, code, message };
}

/** Detects the real type from the first bytes; returns null for anything not accepted. */
export function detectKind(bytes: Buffer): AttendanceFileKind | null {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "png";
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return "xlsx";
  if (isPlainText(bytes)) return "csv";
  return null;
}

/** Plain text: valid UTF-8 with no NUL or other control bytes besides tab, LF and CR. */
export function isPlainText(bytes: Buffer): boolean {
  if (bytes.length === 0) return false;
  for (const b of bytes) {
    if (b === 0) return false;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** PDF page count from the page tree. Returns null when it cannot be determined. */
export function countPdfPages(bytes: Buffer): number | null {
  const text = bytes.toString("latin1");
  const matches = text.match(/\/Type\s*\/Page(?!s)\b/g);
  if (!matches || matches.length === 0) return null;
  return matches.length;
}

export function validateAttendanceFile(args: {
  bytes: Buffer;
  fileName: string;
  declaredMime?: string;
}): ValidationResult {
  const { bytes, fileName } = args;
  if (bytes.length === 0) return fail("EMPTY_FILE", "The file is empty.");
  if (bytes.length > MAX_ATTENDANCE_FILE_BYTES)
    return fail("FILE_TOO_LARGE", "The file is larger than 10 MB.");

  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  const declaredKind = EXTENSION_KIND[ext];
  if (!declaredKind) return fail("UNSUPPORTED_TYPE", "Upload a PDF, JPG, PNG, XLSX or CSV file.");

  const detected = detectKind(bytes);
  if (!detected) return fail("UNSUPPORTED_CONTENT", "The file content is not a supported document.");
  if (detected !== declaredKind)
    return fail("TYPE_MISMATCH", "The file content does not match its extension.");

  if (
    args.declaredMime &&
    args.declaredMime !== MIME_BY_KIND[detected] &&
    !(detected === "csv" && args.declaredMime.startsWith("text/"))
  ) {
    return fail("MIME_MISMATCH", "The declared file type does not match the file content.");
  }

  let pageCount: number | null = null;
  if (detected === "pdf") {
    const text = bytes.toString("latin1");
    if (PDF_DANGEROUS.some((re) => re.test(text)))
      return fail("UNSAFE_PDF", "This PDF contains active content and was rejected.");
    pageCount = countPdfPages(bytes);
    if (pageCount === null)
      return fail(
        "PAGE_COUNT_UNKNOWN",
        "The page count could not be determined. Re-save the PDF and try again.",
      );
    if (pageCount > MAX_ATTENDANCE_PAGES)
      return fail("TOO_MANY_PAGES", `The PDF has more than ${MAX_ATTENDANCE_PAGES} pages.`);
  }

  if (detected === "xlsx") {
    const text = bytes.toString("latin1");
    if (!text.includes("[Content_Types].xml") || !text.includes("xl/workbook.xml")) {
      return fail("INVALID_XLSX", "This is not a valid Excel workbook.");
    }
    if (text.includes("vbaProject.bin"))
      return fail("UNSAFE_XLSX", "Workbooks with macros are not accepted.");
  }

  return {
    ok: true,
    info: {
      kind: detected,
      mimeType: MIME_BY_KIND[detected],
      sizeBytes: bytes.length,
      checksum: createHash("sha256").update(bytes).digest("hex"),
      pageCount,
    },
  };
}
