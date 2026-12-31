import test from "node:test";
import assert from "node:assert/strict";
import {createProbeCache} from "../lib/mediaProbe";

test("same URL shares one probe; failed attempts can be retried, successful attempts cached",async()=>{
  let calls=0;
  const probe=createProbeCache(async()=>{ if(++calls===1) throw new Error("offline"); return []; });
  const first=probe("one");
  assert.equal(probe("one"),first);
  await assert.rejects(first,/offline/);
  await probe("one");
  await probe("one");
  assert.equal(calls,2);
  await probe("two");
  assert.equal(calls,3);
});
