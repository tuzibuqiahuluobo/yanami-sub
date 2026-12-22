import assert from "node:assert/strict";
import test from "node:test";
import { exportSpec, newRow, optionsOf, predictedBytes } from "../lib/studio";

test("studio keeps external links separate, rejects audio-only sources and flags raw subtitles", () => {
  const link = newRow({
    input: "https://example.org/watch.mp4",
    outputs: { rawSrt: "raw.srt" },
  });
  assert.equal(link.spec.video, "");
  assert.equal(link.spec.burn, false);
  assert.equal(newRow({ input: "audio.mp3" }).spec.video, "");
  assert.equal(link.raw, true);
});
test("each batch row preserves its own original video, captions and submission metadata", () => {
  const a = newRow({
    input: "A.mp4",
    outputs: { rawSrt: "raw.srt", finalSrt: "done.srt" },
  });
  const b = newRow({ input: "B.mov" });
  assert.equal(a.spec.subtitle, "done.srt");
  assert.equal(a.spec.burn, true);
  a.spec.target = 20;
  b.spec = { ...b.spec, ...optionsOf(a.spec) };
  assert.equal(b.spec.video, "B.mov");
  assert.equal(b.spec.subtitle, "");
  assert.equal(b.spec.title, "B");
  assert.equal(predictedBytes(b.spec, {}), 20 * 1048576);
  a.encoded = "finished.mp4";
  a.useEncoded = true;
  assert.equal(exportSpec(a, "package").video, "finished.mp4");
  assert.equal(exportSpec(a, "encode").video, "A.mp4");
  assert.equal(exportSpec(b, "package").video, "B.mov");
});
