import { describe, expect, it } from "vitest";

import { MAX_ATTENDANCE_FILE_BYTES, validateAttendanceFile } from "@/modules/attendance/file-validation";
import { parseCsv, splitLine } from "@/modules/attendance/csv-parser";

const pdf = (pages: number, extra = "") =>
  Buffer.from(
    `%PDF-1.4\n${Array.from({ length: pages }, () => "3 0 obj << /Type /Page /Parent 2 0 R >> endobj").join("\n")}\n${extra}\n%%EOF`,
    "latin1",
  );
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("rest-of-jpeg")]);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("rest"),
]);
const xlsx = Buffer.from("PK\u0003\u0004 [Content_Types].xml xl/workbook.xml", "latin1");
const csv = Buffer.from("Date,Clock in,Clock out\n2026-12-01,07:02,19:04\n", "utf8");

describe("validateAttendanceFile: supported formats", () => {
  it("accepts a multi-page PDF and counts its pages", () => {
    const r = validateAttendanceFile({ bytes: pdf(3), fileName: "may.pdf" });
    expect(r.ok && r.info.kind).toBe("pdf");
    expect(r.ok && r.info.pageCount).toBe(3);
  });
  it("accepts JPEG and PNG by signature", () => {
    expect(validateAttendanceFile({ bytes: jpeg, fileName: "scan.jpg" })).toMatchObject({
      ok: true,
      info: { kind: "jpeg", pageCount: null },
    });
    expect(validateAttendanceFile({ bytes: png, fileName: "scan.png" })).toMatchObject({
      ok: true,
      info: { kind: "png" },
    });
  });
  it("accepts an XLSX workbook and CSV", () => {
    expect(validateAttendanceFile({ bytes: xlsx, fileName: "may.xlsx" })).toMatchObject({
      ok: true,
      info: { kind: "xlsx" },
    });
    expect(validateAttendanceFile({ bytes: csv, fileName: "may.csv" })).toMatchObject({
      ok: true,
      info: { kind: "csv" },
    });
  });
  it("returns a SHA-256 checksum of the original bytes", () => {
    const r = validateAttendanceFile({ bytes: csv, fileName: "may.csv" });
    expect(r.ok && r.info.checksum).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("validateAttendanceFile: invalid and malicious uploads", () => {
  it("rejects an empty file", () => {
    expect(validateAttendanceFile({ bytes: Buffer.alloc(0), fileName: "a.csv" })).toMatchObject({
      ok: false,
      code: "EMPTY_FILE",
    });
  });
  it("rejects files over the size limit", () => {
    const big = Buffer.alloc(MAX_ATTENDANCE_FILE_BYTES + 1, 0x41);
    expect(validateAttendanceFile({ bytes: big, fileName: "a.csv" })).toMatchObject({
      ok: false,
      code: "FILE_TOO_LARGE",
    });
  });
  it("rejects unsupported extensions", () => {
    expect(validateAttendanceFile({ bytes: csv, fileName: "a.exe" })).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_TYPE",
    });
  });
  it("rejects a PDF renamed to .csv (extension does not match content)", () => {
    expect(validateAttendanceFile({ bytes: pdf(1), fileName: "a.csv" })).toMatchObject({
      ok: false,
      code: "TYPE_MISMATCH",
    });
  });
  it("rejects an executable renamed to .png", () => {
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    expect(validateAttendanceFile({ bytes: exe, fileName: "a.png" })).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_CONTENT",
    });
  });
  it("rejects binary bytes passed off as CSV", () => {
    const bin = Buffer.from([0x41, 0x00, 0x42, 0x43]);
    expect(validateAttendanceFile({ bytes: bin, fileName: "a.csv" })).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_CONTENT",
    });
  });
  it("rejects a PDF containing JavaScript", () => {
    expect(
      validateAttendanceFile({
        bytes: pdf(1, "/OpenAction << /S /JavaScript /JS (app.alert(1)) >>"),
        fileName: "a.pdf",
      }),
    ).toMatchObject({ ok: false, code: "UNSAFE_PDF" });
  });
  it("rejects a PDF with too many pages", () => {
    expect(validateAttendanceFile({ bytes: pdf(41), fileName: "a.pdf" })).toMatchObject({
      ok: false,
      code: "TOO_MANY_PAGES",
    });
  });
  it("rejects a PDF whose page count cannot be determined", () => {
    expect(
      validateAttendanceFile({ bytes: Buffer.from("%PDF-1.7 no pages here", "latin1"), fileName: "a.pdf" }),
    ).toMatchObject({ ok: false, code: "PAGE_COUNT_UNKNOWN" });
  });
  it("rejects a zip that is not a workbook", () => {
    const zip = Buffer.from("PK\u0003\u0004 just a zip", "latin1");
    expect(validateAttendanceFile({ bytes: zip, fileName: "a.xlsx" })).toMatchObject({
      ok: false,
      code: "INVALID_XLSX",
    });
  });
  it("rejects a workbook containing macros", () => {
    const macro = Buffer.from(
      "PK\u0003\u0004 [Content_Types].xml xl/workbook.xml xl/vbaProject.bin",
      "latin1",
    );
    expect(validateAttendanceFile({ bytes: macro, fileName: "a.xlsx" })).toMatchObject({
      ok: false,
      code: "UNSAFE_XLSX",
    });
  });
  it("rejects a declared MIME type that contradicts the content", () => {
    expect(
      validateAttendanceFile({ bytes: jpeg, fileName: "a.jpg", declaredMime: "application/pdf" }),
    ).toMatchObject({ ok: false, code: "MIME_MISMATCH" });
  });
});

describe("CSV parser", () => {
  it("reads headers and rows with quoted commas", () => {
    const r = parseCsv('Name,Date,Notes\n"Lopez, Ana",2026-12-01,"said ""hi"""\n');
    expect(r.headers).toEqual(["name", "date", "notes"]);
    expect(r.rows[0]!.cells).toEqual(["Lopez, Ana", "2026-12-01", 'said "hi"']);
    expect(r.rows[0]!.rowNumber).toBe(2);
  });
  it("detects semicolon and tab delimiters", () => {
    expect(parseCsv("a;b;c\n1;2;3\n").delimiter).toBe(";");
    expect(parseCsv("a\tb\tc\n1\t2\t3\n").delimiter).toBe("\t");
  });
  it("skips blank lines but keeps original row numbers", () => {
    const r = parseCsv("date,in\n\n2026-12-01,07:00\n");
    expect(r.rows[0]!.rowNumber).toBe(3);
  });
  it("warns about ragged rows instead of guessing values", () => {
    const r = parseCsv("date,in,out\n2026-12-01,07:00\n");
    expect(r.warnings[0]).toMatch(/Row 2 has 2 columns/);
  });
  it("strips a UTF-8 byte-order mark", () => {
    expect(parseCsv("﻿date,in\n2026-12-01,07:00\n").headers).toEqual(["date", "in"]);
  });
  it("splitLine trims cells", () => {
    expect(splitLine(" a , b ", ",")).toEqual(["a", "b"]);
  });
});
