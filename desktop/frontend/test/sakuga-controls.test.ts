import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const files = {
  tooltip: "77e1819e6d938e95d9d2b544cd7e4485afa34a29a186cef07c48f2cbf619dd99",
  input: "05788983579034fc8441ce309f569ad30010c6ceb85ef200b3d618fa56ca0566",
  slider: "a5eacaf66ff4f6db189c999a18953180f50efef0ff6d771460a63ebf197cd556",
  checkbox: "bcdb200c71ff502a4d762a208d209bca3f4284ea5978ca70272e12e1707edf53",
  button: "a44b5b453915ab99dc8f325f51cc11c1d1847fef1f207b6c11f14dbbab3d0fc8",
  toggle: "b76b4c3f72638291a3b57c2a9479d51791b0789a85c078ea7e02e311ed2fe74e",
  radio: "ae88918ed1fb262bc449111e93a47158be51c134f8f20d0e6757b6204dc38f13",
  toast: "4280e2b7ddf444a8676c2df52afcc2fcedc680e8694855434fbd7673fd90c0ff",
};

test("Sakuga controls use pinned classic scripts and ship the original MIT license", () => {
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  for (const [name, hash] of Object.entries(files)) {
    const script = readFileSync(new URL(`../public/${name}.js`, import.meta.url));
    assert.equal(createHash("sha256").update(script).digest("hex"), hash, name);
    assert.ok(layout.includes(`<script src="./${name}.js" defer />`), name);
  }
  const license = readFileSync(new URL("../public/sakuga-tooltip-LICENSE.txt", import.meta.url));
  assert.equal(createHash("sha256").update(license).digest("hex"), "056e3d84530a1353df8ccad533823e2fd3a8cd94bec7dac2342b1d33eb60d624");
});
