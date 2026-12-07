import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const files = {
  tooltip: "77e1819e6d938e95d9d2b544cd7e4485afa34a29a186cef07c48f2cbf619dd99",
  input: "05788983579034fc8441ce309f569ad30010c6ceb85ef200b3d618fa56ca0566",
  slider: "979c968d1ae99339ddbaa2b4a9a3ec3407fbad58b7487d24a1fee85a3b7db860",
  checkbox: "f179ad64c072024e2056b2eb13a6d96b5ab8ff5b852b880699133cf3338a27c3",
  button: "a44b5b453915ab99dc8f325f51cc11c1d1847fef1f207b6c11f14dbbab3d0fc8",
  toggle: "b76b4c3f72638291a3b57c2a9479d51791b0789a85c078ea7e02e311ed2fe74e",
  radio: "ae88918ed1fb262bc449111e93a47158be51c134f8f20d0e6757b6204dc38f13",
  toast: "4280e2b7ddf444a8676c2df52afcc2fcedc680e8694855434fbd7673fd90c0ff",
};

test("Sakuga controls use byte-identical upstream classic scripts", () => {
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  for (const [name, hash] of Object.entries(files)) {
    const script = readFileSync(new URL(`../public/${name}.js`, import.meta.url));
    assert.equal(createHash("sha256").update(script).digest("hex"), hash, name);
    assert.ok(layout.includes(`<script src="./${name}.js" defer />`), name);
  }
});
