import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { combinedMeta, prepareSection, type Recording } from "../src/web/combine";
import type { Job } from "../src/shared/types";
import type { QwenResult } from "../src/shared/qwen-config";

const job = (title: string): Job => ({
  id: "00000000-0000-0000-0000-000000000000", title, status: "done", error: null, file_name: "a.m4a", size: 1,
  speaker_count_hint: null, context: "", use_correction: 1, usage: null, created_at: Date.UTC(2026, 11, 9, 12), updated_at: 0,
});

const raw: QwenResult = {
  properties: { original_duration_in_milliseconds: 3_400_000 },
  transcripts: [{
    channel_id: 0,
    text: "",
    sentences: [
      { begin_time: 0, end_time: 2000, text: "Selamat siang.", speaker_id: 0 },
      { begin_time: 2500, end_time: 4000, text: "Siang, Pak.", speaker_id: 1 },
    ],
  }],
};

const rec = (over: Partial<Recording> = {}): Recording => ({ job: job("Session 1"), raw, names: {}, saved: null, ...over });

describe("prepareSection", () => {
  it("uses the recording's saved speaker names", () => {
    const s = prepareSection(rec({ names: { "0": "Budi" } }), false);
    expect(s.title).toBe("Session 1");
    expect(s.turns.map((t) => t.name)).toEqual(["Budi", "Speaker 2"]);
    expect(s.details).toContain("57 min");
    expect(s.details).toContain("Speakers: Budi, Speaker 2");
    expect(s.hasDefaultNames).toBe(true);
  });

  it("uses the AI-corrected text when saved, unless the original is asked for", () => {
    const saved = { version: 1 as const, turns: [
      { startMs: 0, endMs: 2000, speaker: "0", text: "Selamat siang!" },
      { startMs: 2500, endMs: 4000, speaker: "1", text: "Siang, Pak." },
    ] };
    const names = { "0": "Budi", "1": "Siti" };
    const corrected = prepareSection(rec({ saved, names }), false);
    expect(corrected.turns[0].text).toBe("Selamat siang!");
    expect(corrected.details).toContain("AI-corrected");
    expect(corrected.hasDefaultNames).toBe(false);
    const original = prepareSection(rec({ saved, names }), true);
    expect(original.turns[0].text).toBe("Selamat siang.");
    expect(original.details).not.toContain("AI-corrected");
  });

  it("works on a real Qwen result", () => {
    const real = JSON.parse(readFileSync(new URL("./fixtures/qwen-real-result.json", import.meta.url), "utf8")) as QwenResult;
    const s = prepareSection(rec({ raw: real }), false);
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0].text).toContain("Kellera");
  });
});

describe("combinedMeta", () => {
  it("adds up the duration and warns when speaker numbers restart", () => {
    const a = prepareSection(rec(), false);
    const b = prepareSection(rec({ job: job("Session 2"), names: { "0": "Budi", "1": "Siti" } }), false);
    const meta = combinedMeta("Meeting", [a, b]);
    expect(meta.title).toBe("Meeting");
    expect(meta.details).toContain("2 recordings");
    expect(meta.details).toContain("1 h 53 min");
    expect(meta.details).toContain("Speaker numbers restart");
    const named = prepareSection(rec({ names: { "0": "Budi", "1": "Siti" } }), false);
    expect(combinedMeta("Meeting", [named, b]).details).not.toContain("Speaker numbers restart");
  });
});
