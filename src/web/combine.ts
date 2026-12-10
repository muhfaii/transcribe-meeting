// Several finished recordings (e.g. the sessions of one meeting) in one DOCX, built in the browser.
import { Packer } from "docx";
import type { Job } from "../shared/types";
import type { QwenResult } from "../shared/qwen-config";
import type { SavedSegments } from "../shared/correction";
import { applyNames, formatDuration, normalizeResult, resolveNames, speakersIn } from "../shared/transcript";
import { buildCombinedDocument, docxFileName, type DocxSection } from "./docx";

/** Everything the browser has for one recording. */
export interface Recording {
  job: Job;
  raw: QwenResult;
  /** Saved custom speaker names ({} if none). */
  names: Record<string, string>;
  /** The AI-corrected transcript, if one was saved. */
  saved: SavedSegments | null;
}

export const formatDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export interface PreparedSection extends DocxSection {
  durationMs: number;
  /** True when some speaker still has a default "Speaker N" name. */
  hasDefaultNames: boolean;
}

/** One section: the recording's own speaker names, and its corrected text unless useOriginal. */
export function prepareSection(rec: Recording, useOriginal: boolean): PreparedSection {
  const original = normalizeResult(rec.raw);
  const corrected = rec.saved && Array.isArray(rec.saved.turns) ? rec.saved.turns : null;
  const turns = corrected && !useOriginal ? corrected : original;
  const speakers = speakersIn(original);
  const names = resolveNames(speakers, rec.names);
  const durationMs = rec.raw.properties?.original_duration_in_milliseconds ?? original[original.length - 1]?.endMs ?? 0;
  const speakerNames = [...new Set(speakers.map((s) => names[s.key]))];
  const details = [
    formatDate(rec.job.created_at),
    durationMs ? formatDuration(durationMs) : "",
    speakerNames.length ? `Speakers: ${speakerNames.join(", ")}` : "",
    corrected && !useOriginal ? "AI-corrected" : "",
  ]
    .filter(Boolean)
    .join("  ·  ");
  return {
    title: rec.job.title,
    details,
    turns: applyNames(turns, names),
    durationMs,
    hasDefaultNames: speakers.some((s) => !(rec.names[s.key] ?? "").trim()),
  };
}

/** Title and header line for the whole document. */
export function combinedMeta(title: string, sections: PreparedSection[]): { title: string; details: string } {
  const total = sections.reduce((n, s) => n + s.durationMs, 0);
  const parts = [
    `${sections.length} recording${sections.length === 1 ? "" : "s"}`,
    total ? formatDuration(total) : "",
    sections.length > 1 && sections.some((s) => s.hasDefaultNames)
      ? "Speaker numbers restart in each section; name speakers on each recording's page to match them up"
      : "",
  ];
  return { title, details: parts.filter(Boolean).join("  ·  ") };
}

async function getJson<T>(url: string, optional = false): Promise<T | null> {
  const res = await fetch(url);
  if (res.ok) return (await res.json()) as T;
  if (optional) return null;
  const err = (await res.json().catch(() => ({}))) as { error?: string };
  throw new Error(err.error || `Request failed (${res.status})`);
}

async function loadRecording(id: string): Promise<Recording> {
  const [job, speakers, raw, saved] = await Promise.all([
    getJson<Job>(`/api/jobs/${id}`),
    getJson<{ names: Record<string, string> }>(`/api/jobs/${id}/speakers`),
    getJson<QwenResult>(`/api/jobs/${id}/raw`),
    getJson<SavedSegments>(`/api/jobs/${id}/result`, true),
  ]);
  return { job: job!, raw: raw!, names: speakers?.names ?? {}, saved };
}

/** Loads the recordings (in the given order) and builds the combined DOCX. */
export async function buildCombinedDocx(ids: string[], title: string, useOriginal: boolean): Promise<{ blob: Blob; fileName: string }> {
  const recordings = await Promise.all(ids.map(loadRecording));
  const sections = recordings.map((r) => prepareSection(r, useOriginal));
  const docTitle = title.trim() || `${recordings[0].job.title} (combined)`;
  const doc = buildCombinedDocument(combinedMeta(docTitle, sections), sections);
  return { blob: await Packer.toBlob(doc), fileName: docxFileName(docTitle) };
}
