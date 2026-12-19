import assert from "node:assert/strict";
import test from "node:test";
import { signals } from "../components/KnowledgeSignals";
import { batchRowForSubmit, sharedBatchSettings } from "../lib/batchItemSettings";
import { initialState } from "../lib/state";

test("knowledge event counts don't double count matcher summaries or old style revisions", () => {
  assert.deepEqual(signals("- A: matched 5 · exposed 4 (correction 2) · landed 1\n- match: matched 5 → exposed 4 → landed 1\n- style: 遵守 3 · 推翻 1（改写前的旧值上另有 遵守 5 · 推翻 2）"),
    {matched:5, exposed:4, landed:1, confirmed:3, refuted:1});
});

test("side tracks stay with their own translation row", () => {
  const row = {...initialState.task.request, input:"x", side_track:"a.json", priority:1, group:""};
  assert.deepEqual(sharedBatchSettings({side_track:row.side_track}), {});
  assert.equal(batchRowForSubmit({...row,stage:"raw-srt"}).side_track, null);
  assert.equal(batchRowForSubmit({...row,stage:"final-srt"}).side_track, "a.json");
});
