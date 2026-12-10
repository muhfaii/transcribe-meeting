import type { Job } from "../shared/types";
import { api, uploadFile } from "./upload";
import { leaveJob, showJob } from "./job";
import { initGlossary, showGlossary } from "./glossary";
import { ASR_CONTEXT_MAX_CHARS } from "../shared/qwen-config";
import { buildCombinedDocx } from "./combine";
import { saveBlob } from "./job";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const form = $<HTMLFormElement>("upload-form");
const fileInput = $<HTMLInputElement>("file");
const fileLabel = $("file-label");
const submit = $<HTMLButtonElement>("submit");
const progress = $("progress");
const bar = $<HTMLProgressElement>("bar");
const progressText = $("progress-text");
const message = $("message");
const tbody = document.querySelector<HTMLTableSectionElement>("#jobs tbody")!;
const empty = $("empty");

function fmtSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

function say(text: string, isError = false) {
  message.textContent = text;
  message.className = isError ? "error" : "";
}

const STATUS_LABEL: Record<string, string> = {
  uploaded: "Sending to Qwen…",
  running: "Transcribing…",
  transcribed: "Ready — open to review",
  done: "Done",
  failed: "Failed",
};

// ---- combine: finished recordings ticked in order, kept across list refreshes ----
let selected: string[] = [];
const isFinished = (job: Job) => job.status === "transcribed" || job.status === "done";
const combineBox = $("combine");
const combineHint = $("combine-hint");
const combineDownload = $<HTMLButtonElement>("combine-download");
const combineClear = $<HTMLButtonElement>("combine-clear");
const combineStatus = $("combine-status");
let combining = false;

function refreshCombine() {
  combineDownload.disabled = combining || selected.length < 2;
  combineDownload.textContent = selected.length >= 2 ? `Download combined DOCX (${selected.length})` : "Download combined DOCX";
  combineClear.hidden = selected.length === 0;
  combineHint.hidden = selected.length >= 2;
}

function pickCell(job: Job): HTMLTableCellElement {
  const td = document.createElement("td");
  td.className = "pick";
  if (!isFinished(job)) return td;
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.setAttribute("aria-label", `Combine "${job.title}"`);
  const order = document.createElement("span");
  order.className = "order";
  const pos = selected.indexOf(job.id);
  box.checked = pos >= 0;
  order.textContent = pos >= 0 ? String(pos + 1) : "";
  box.onchange = () => {
    selected = box.checked ? [...selected, job.id] : selected.filter((id) => id !== job.id);
    combineStatus.textContent = "";
    void loadJobs(); // redraw the order numbers
  };
  label.append(box, order);
  td.append(label);
  return td;
}

combineClear.onclick = () => {
  selected = [];
  combineStatus.textContent = "";
  void loadJobs();
};

combineDownload.onclick = async () => {
  combining = true;
  refreshCombine();
  combineStatus.className = "muted";
  combineStatus.textContent = `Building the document from ${selected.length} recordings…`;
  try {
    const { blob, fileName } = await buildCombinedDocx(
      selected,
      $<HTMLInputElement>("combine-title").value,
      $<HTMLInputElement>("combine-original").checked,
    );
    saveBlob(blob, fileName);
    combineStatus.textContent = `Downloaded ${fileName}.`;
  } catch (err) {
    combineStatus.className = "error";
    combineStatus.textContent = `Could not build the combined DOCX: ${err instanceof Error ? err.message : "unknown error"}`;
  } finally {
    combining = false;
    refreshCombine();
  }
};

async function loadJobs() {
  const res = await fetch("/api/jobs");
  if (!res.ok) return;
  const { jobs } = (await res.json()) as { jobs: Job[] };
  // Drop selections that were deleted or are no longer finished.
  const finished = new Set(jobs.filter(isFinished).map((j) => j.id));
  selected = selected.filter((id) => finished.has(id));
  combineBox.hidden = finished.size < 2;
  refreshCombine();
  tbody.replaceChildren();
  empty.hidden = jobs.length > 0;
  for (const job of jobs) {
    const tr = document.createElement("tr");
    tr.append(pickCell(job));
    const cells = [
      job.title,
      fmtSize(job.size),
      STATUS_LABEL[job.status] ?? job.status,
      new Date(job.created_at).toLocaleString(),
    ];
    for (const [i, text] of cells.entries()) {
      const td = document.createElement("td");
      if (i === 0 && (job.status === "transcribed" || job.status === "done")) {
        const a = document.createElement("a");
        a.href = `#/job/${job.id}`;
        a.textContent = text; // textContent: titles are user input
        td.append(a);
      } else {
        td.textContent = text;
      }
      if (i === 2 && job.error) {
        td.className = "err";
        const why = document.createElement("div");
        why.className = "why";
        why.textContent = job.error;
        td.append(why);
      }
      tr.append(td);
    }
    const td = document.createElement("td");
    if (job.status === "failed") {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "link retry";
      retry.textContent = "Retry";
      retry.onclick = async () => {
        retry.disabled = true;
        await fetch(`/api/jobs/${job.id}/retry`, { method: "POST" });
        await loadJobs();
      };
      td.append(retry, " ");
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "link";
    del.textContent = "Delete";
    del.onclick = async () => {
      if (!confirm(`Delete "${job.title}"?`)) return;
      await fetch(`/api/jobs/${job.id}`, { method: "DELETE" });
      await loadJobs();
    };
    td.append(del);
    tr.append(td);
    tbody.append(tr);
  }
}

fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  fileLabel.textContent = f ? `${f.name} (${fmtSize(f.size)})` : "Choose an .m4a recording (up to 1 GB, 3+ hours)";
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = fileInput.files?.[0];
  if (!file) return;
  submit.disabled = true;
  progress.hidden = false;
  say("");
  try {
    const { key } = await uploadFile(file, (loaded, total) => {
      bar.value = (loaded / total) * 100;
      progressText.textContent = `${fmtSize(loaded)} / ${fmtSize(total)}`;
    });
    await api("/api/jobs", {
      r2Key: key,
      fileName: file.name,
      title: $<HTMLInputElement>("title").value,
      context: $<HTMLTextAreaElement>("context").value,
      speakerCount: Number($<HTMLInputElement>("speakers").value) || null,
      correction: $<HTMLInputElement>("correction").checked,
    });
    say("Uploaded.");
    form.reset();
    $<HTMLDetailsElement>("context-box").open = false;
    fileLabel.textContent = "Choose an .m4a recording (up to 1 GB, 3+ hours)";
    await loadJobs();
  } catch (err) {
    say(err instanceof Error ? err.message : "Upload failed.", true);
  } finally {
    submit.disabled = false;
    progress.hidden = true;
  }
});

void loadJobs();
setInterval(loadJobs, 15000);

// ---- context counter: only the first 400 characters reach the speech model ----
const contextBox = $<HTMLTextAreaElement>("context");
const contextCount = $("context-count");
function updateContextCount() {
  const n = [...contextBox.value].length;
  contextCount.textContent =
    n > ASR_CONTEXT_MAX_CHARS
      ? `The first ${ASR_CONTEXT_MAX_CHARS} characters go to the speech model as a hint; the AI correction uses all ${n}.`
      : `${n}/${ASR_CONTEXT_MAX_CHARS}`;
}
contextBox.addEventListener("input", updateContextCount);
updateContextCount();

// ---- tiny router: #/ = recordings, #/job/<id> = transcript, #/glossary ----
const viewMain = $("view-main");
const viewJob = $("view-job");
const viewGlossary = $("view-glossary");
initGlossary();
function route() {
  const job = location.hash.match(/^#\/job\/([0-9a-f-]{36})$/);
  const glossary = location.hash === "#/glossary";
  viewMain.hidden = Boolean(job) || glossary;
  viewJob.hidden = !job;
  viewGlossary.hidden = !glossary;
  if (job) void showJob(job[1]);
  else leaveJob();
  if (glossary) void showGlossary();
}
window.addEventListener("hashchange", route);
route();
