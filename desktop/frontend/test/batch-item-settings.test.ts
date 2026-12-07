import assert from "node:assert/strict";
import test from "node:test";
import { batchRowForSubmit, batchSourceKey, clampBatchNumber, countBatchResults, sharedBatchSettings } from "../lib/batchItemSettings";
import { initialState, reduceAppState } from "../lib/state";
import type { BatchItemRequest, BatchItemSnapshot } from "../lib/types";

const row: BatchItemRequest = {
  ...initialState.task.request, input: "https://example.test/video?v=AbC", name: "Episode 1",
  stage: "final-srt", group: "", priority: 0, output: "batch/one.srt",
  refined_srt: "first.srt", llm_video: "first.mp4", download_video_source: true,
  link_format: { format_id: "399", container: "mp4" },
};

test("batch shared settings never carry per-item materials or destinations", () => {
  assert.deepEqual(sharedBatchSettings({ name: row.name, output: row.output, refined_srt: row.refined_srt,
    llm_video: row.llm_video, link_format: row.link_format, stage: row.stage }),
  { stage: "final-srt" });
});

test("only local paths ignore case in queue deduplication", () => {
  assert.notEqual(batchSourceKey(row.input), batchSourceKey(row.input.toLowerCase()));
  assert.equal(batchSourceKey(`  ${row.input} `), row.input);
  assert.equal(batchSourceKey("E:/Media/VIDEO.mp4"), batchSourceKey("e:/media/video.mp4"));
});

test("batch counts distinguish full output, raw fallback, failure and unfinished items", () => {
  const base = { index: 0, input: row.input, label: row.name, stage: "", error: "", skip_reason: "", outputs: {} };
  const entries: BatchItemSnapshot[] = [
    { ...base, state: "done" }, { ...base, state: "done", correction_skipped: true },
    { ...base, state: "failed" }, { ...base, state: "queued" }, { ...base, state: "skipped" },
  ];
  assert.deepEqual(countBatchResults(entries, true), { done: 1, partial: 1, failed: 1, active: 1, unfinished: 1 });
  assert.deepEqual(countBatchResults(entries, false), { done: 1, partial: 1, failed: 1, active: 0, unfinished: 2 });
});

test("typed and remembered concurrency settings stay within backend bounds", () => {
  assert.equal(clampBatchNumber("asr", 8, 1), 4);
  assert.equal(clampBatchNumber("download", 90, 2), 8);
  assert.equal(clampBatchNumber("llm", 2.8, 2), 2);
  assert.equal(clampBatchNumber("retry", 25, 1), 10);
  assert.equal(clampBatchNumber("retry", -1, 1), 0);
  assert.equal(clampBatchNumber("asr", "bad", 1), 1);
});

test("submit preserves the selected item's format but drops incompatible hidden fields", () => {
  const exact = batchRowForSubmit(row);
  assert.deepEqual(exact.link_format, row.link_format);
  assert.equal(exact.name, row.name);
  assert.equal(exact.output, null);
  const raw = batchRowForSubmit({ ...row, stage: "raw-srt", download_video_source: false });
  assert.equal(raw.refined_srt, null);
  assert.equal(raw.llm_video, null);
  assert.equal(raw.link_format, null);
});

test("preparing one batch item keeps its own settings and recognition directory", () => {
  const state = reduceAppState(initialState, { type: "reuseBatchAsr", request: { ...row, resume: true } });
  assert.equal(state.route, "new-task");
  assert.equal(state.task.selectedFile, row.input);
  assert.equal(state.task.request.output, row.output);
  assert.deepEqual(state.task.request.link_format, row.link_format);
  assert.equal(state.task.request.refined_srt, row.refined_srt);
});
