import type { BatchItemRequest, BatchItemSnapshot, TaskRequest } from "./types";

const itemKeys = ["name", "output", "llm_video", "side_track", "refined_srt", "link_format"] as const;

export function batchSourceKey(input: string): string {
  const source = input.trim();
  return /^https?:\/\//i.test(source) ? source : source.toLowerCase();
}

const batchLimits = {
  download: [1, 8], asr: [1, 4], llm: [1, 8], retry: [0, 10],
} as const;

export function batchNumberRange(name: keyof typeof batchLimits) {
  const [min, max] = batchLimits[name];
  return { min, max };
}

export function clampBatchNumber(name: keyof typeof batchLimits, value: unknown, fallback: number) {
  const { min, max } = batchNumberRange(name);
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.trunc(value))) : fallback;
}

export function countBatchResults(rows: readonly BatchItemSnapshot[], running: boolean) {
  const counts = { done: 0, partial: 0, failed: 0, active: 0, unfinished: 0 };
  for (const row of rows) {
    if (row.state === "done") counts[row.correction_skipped ? "partial" : "done"]++;
    else if (row.state === "failed") counts.failed++;
    else if (running && (row.state === "running" || row.state === "queued")) counts.active++;
    else counts.unfinished++;
  }
  return counts;
}

export function sharedBatchSettings(changes: Partial<Omit<TaskRequest, "input">>) {
  const shared = { ...changes };
  for (const key of itemKeys) delete shared[key];
  return shared;
}

export function batchRowForSubmit(item: BatchItemRequest): BatchItemRequest {
  return { ...taskForSubmit(item), output: null };
}

export function taskForSubmit<T extends TaskRequest>(item: T): T {
  const translation = item.stage === "translated-srt" || item.stage === "final-srt";
  return {
    ...item,
    llm_video: translation ? item.llm_video : null,
    side_track: translation ? item.side_track : null,
    refined_srt: translation ? item.refined_srt : null,
    link_format: item.download_video_source && /^https?:\/\//i.test(item.input) ? item.link_format : null,
  };
}
