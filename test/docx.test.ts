import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { Packer } from "docx";
import { buildCombinedDocument, buildDocument, docxFileName } from "../src/web/docx";

async function documentXml(turns: Parameters<typeof buildDocument>[1]) {
  const doc = buildDocument(
    { title: "Weekly <sync> & more", date: "21 Nov 2026", duration: "3 h 5 min", speakers: ["Budi", "Siti"] },
    turns,
  );
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc));
  return zip.file("word/document.xml")!.async("string");
}

describe("buildDocument", () => {
  it("writes title, details and one paragraph per turn with timestamp and name", async () => {
    const xml = await documentXml([
      { startMs: 0, endMs: 3000, name: "Budi", text: "Selamat pagi." },
      { startMs: 3_725_000, endMs: 3_730_000, name: "Siti", text: "好的，我们开始。" },
    ]);
    expect(xml).toContain("Weekly &lt;sync&gt; &amp; more");
    expect(xml).toContain("Speakers: Budi, Siti");
    expect(xml).toContain("[00:00:00] ");
    expect(xml).toContain("[01:02:05] ");
    expect(xml).toContain("Budi: ");
    expect(xml).toContain("Selamat pagi.");
    expect(xml).toContain("好的，我们开始。");
  });
  it("says so when there is no speech", async () => {
    expect(await documentXml([])).toContain("No speech was detected.");
  });
});

describe("docxFileName", () => {
  it("removes unsafe characters and falls back", () => {
    expect(docxFileName('a/b:c*"d"?.m4a')).toBe("abcd.m4a.docx");
    expect(docxFileName("   ")).toBe("transcript.docx");
    expect(docxFileName("会议 记录")).toBe("会议 记录.docx");
  });
});

describe("buildCombinedDocument", () => {
  it("writes one heading per recording, in order, with its own timestamps and names", async () => {
    const doc = buildCombinedDocument({ title: "Meeting 9 Dec", details: "2 recordings  ·  1 h 1 min" }, [
      { title: "Session 1", details: "57 min  ·  Speakers: Budi", turns: [{ startMs: 5000, endMs: 9000, name: "Budi", text: "Selamat siang." }] },
      { title: "Session <2>", details: "4 min  ·  Speakers: Siti", turns: [{ startMs: 0, endMs: 2000, name: "Siti", text: "Lanjut." }] },
      { title: "Session 3", details: "", turns: [] },
    ]);
    const zip = await JSZip.loadAsync(await Packer.toBuffer(doc));
    const xml = await zip.file("word/document.xml")!.async("string");
    const order = ["Meeting 9 Dec", "Session 1", "[00:00:05] ", "Selamat siang.", "Session &lt;2&gt;", "[00:00:00] ", "Siti: ", "Lanjut.", "Session 3", "No speech was detected."];
    let at = 0;
    for (const text of order) {
      const i = xml.indexOf(text, at);
      expect(i, text).toBeGreaterThanOrEqual(0);
      at = i + text.length;
    }
    expect(xml.match(/w:val="Heading1"/g)).toHaveLength(3);
  });
});
