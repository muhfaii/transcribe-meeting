import { Document, HeadingLevel, Paragraph, TextRun } from "docx";
import { formatTimestamp, type NamedTurn } from "../shared/transcript";

export interface DocxMeta {
  title: string;
  /** e.g. "21 Nov 2026" */
  date: string;
  /** e.g. "3 h 5 min"; omitted when unknown */
  duration?: string;
  speakers: string[];
}

const FONT = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "Microsoft YaHei" };

export function buildDocument(meta: DocxMeta, turns: NamedTurn[]): Document {
  const details = [meta.date, meta.duration, meta.speakers.length ? `Speakers: ${meta.speakers.join(", ")}` : ""]
    .filter(Boolean)
    .join("  ·  ");

  const header = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(meta.title)] }),
    new Paragraph({ spacing: { after: 240 }, children: [new TextRun({ text: details, color: "666666" })] }),
  ];

  const body = turns.length === 0 ? [noSpeech()] : turns.map(turnParagraph);

  return makeDocument(meta.title, [...header, ...body]);
}

/** One recording inside a combined document. */
export interface DocxSection {
  /** The recording's title, used as the section heading. */
  title: string;
  /** e.g. "9 Dec 2026  ·  57 min  ·  Speakers: Budi, Siti" */
  details: string;
  turns: NamedTurn[];
}

/**
 * Several recordings (e.g. the sessions of one meeting) in one document: a heading per recording,
 * in the given order. Timestamps restart at 00:00:00 in each section, like the recordings themselves.
 */
export function buildCombinedDocument(meta: { title: string; details: string }, sections: DocxSection[]): Document {
  const children: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(meta.title)] }),
    new Paragraph({ spacing: { after: 240 }, children: [new TextRun({ text: meta.details, color: "666666" })] }),
  ];
  for (const s of sections) {
    children.push(
      new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 360 }, children: [new TextRun(s.title)] }),
      new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: s.details, color: "666666" })] }),
      ...(s.turns.length === 0 ? [noSpeech()] : s.turns.map(turnParagraph)),
    );
  }
  return makeDocument(meta.title, children);
}

function turnParagraph(t: NamedTurn): Paragraph {
  return new Paragraph({
    spacing: { after: 160 },
    children: [
      new TextRun({ text: `[${formatTimestamp(t.startMs)}] `, color: "888888", size: 18 }),
      new TextRun({ text: `${t.name}: `, bold: true }),
      new TextRun(t.text),
    ],
  });
}

function noSpeech(): Paragraph {
  return new Paragraph({ children: [new TextRun({ text: "No speech was detected.", italics: true })] });
}

function makeDocument(title: string, children: Paragraph[]): Document {
  return new Document({
    creator: "Meeting Transcriber",
    title,
    styles: { default: { document: { run: { font: FONT, size: 22 } } } },
    sections: [{ children }],
  });
}

/** A safe file name for the download. */
export function docxFileName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 80) || "transcript";
  return `${base}.docx`;
}
