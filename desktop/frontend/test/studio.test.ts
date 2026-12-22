import assert from "node:assert/strict";
import test from "node:test";
import {
  exportSpec,
  newRow,
  optionsOf,
  predictedBytes,
  replacement,
  attemptUpdate,
} from "../lib/studio";

test("duplicate inputs stay independent and failed encodes never silently package the original", () => {
  const a = newRow({
    input: "a.mp4",
    origin: "batch:0",
    outputs: { finalSrt: "a.srt" },
  });
  assert.notEqual(
    a.key,
    newRow({
      input: "a.mp4",
      origin: "batch:1",
      outputs: { finalSrt: "a.srt" },
    }).key,
  );
  for (const action of ["prepare", "encode"] as const) {
    Object.assign(a, attemptUpdate(action, { status: "failed" }));
    assert.throws(() => exportSpec(a, "package"), /fallback/);
  }
  Object.assign(
    a,
    attemptUpdate("prepare", {
      status: "done",
      path: "out",
      video: "video.mp4",
    }),
  );
  assert.equal(exportSpec(a, "package").video, "out/video.mp4");
  assert.equal(replacement(a, "b.mp4").spec.subtitle, "");
  assert.notEqual(replacement(a, "b.mp4").key, a.key);
  const missing = newRow({
    input: "https://example.org",
    outputs: { finalSrt: "a.srt" },
  });
  assert.equal(replacement(missing, "a.mp4").spec.subtitle, "a.srt");
});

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
