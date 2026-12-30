import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { readStylesheet } from "./stylesheet";


const css = readStylesheet();
const layout = readFileSync(
  new URL("../app/layout.tsx", import.meta.url),
  "utf8",
);
const titleBar = readFileSync(
  new URL("../components/TitleBar.tsx", import.meta.url),
  "utf8",
);
const page = readFileSync(
  new URL("../app/page.tsx", import.meta.url),
  "utf8",
);


test("the default UI uses HarmonyOS Sans and respects explicit font choices", () => {
  assert.match(css, /--font-sans:\s*var\(--user-font,\s*"HarmonyOS Sans"\)/);
  assert.match(css, /font-family:\s*var\(--font-sans\)/);
  assert.match(css, /html\s*\{[\s\S]*font-size:\s*var\(--base-font-size\)/);
  assert.doesNotMatch(css, /^\s*font-size:\s*\d+(?:\.\d+)?px;/m);
  assert.ok([...css.matchAll(/font-size:\s*[\d.]+rem/g)].length > 30);
});


test("all HarmonyOS faces and license ship offline within the font budget", () => {
  const dir = new URL("../public/fonts/", import.meta.url);
  assert.ok(layout.includes('./fonts/harmony.css'));
  const sheet = readFileSync(new URL("harmony.css", dir), "utf8");
  const files = [...sheet.matchAll(/url\("\.\/([^"]+\.ttf)"\)/g)].map(match => match[1]);
  assert.equal(files.length, 6);
  assert.ok(files.includes("HarmonyOS_Sans_SC_Regular.ttf"));
  assert.ok(files.reduce((size, file) => size + readFileSync(new URL(file, dir)).length, 0) < 9_100_000);
  assert.match(readFileSync(new URL("LICENSE.txt", dir), "utf8"), /Huawei Device Co/);
});


test("Yanami Sub metadata and title bar use the supplied icon", () => {
  assert.match(layout, /title:\s*"Yanami Sub"/);
  assert.match(layout, /href="\.\/icon\.png"/);
  assert.match(titleBar, /src="\.\/icon\.png"/);
  assert.doesNotMatch(titleBar, /brand-glyph/);
  assert.match(titleBar, /className="brand-icon"/);
  assert.match(titleBar, /<span>Yanami Sub<\/span>/);
  assert.doesNotMatch(page, /className="brand-glyph"/);
});


test("the title-bar icon has no box in any accent theme", () => {
  const groups = [...css.matchAll(/\.brand-icon\s*\{([^}]*)\}/g)].map(match => match[1]);
  assert.ok(groups.length > 0);
  for (const group of groups) {
    assert.doesNotMatch(group, /^\s*(border(?:-color)?|box-shadow|background(?:-color)?):/m);
  }
});


test("character themes include the requested Marisa and Yanami palettes", () => {
  assert.match(
    css,
    /\[data-accent="marisa"\][\s\S]*?#f9f8f2[\s\S]*?#86550d[\s\S]*?#ffffff/,
  );
  assert.match(css, /\[data-accent="yanami"\]/);
  assert.match(css, /#f5f8f7[\s\S]*?#315f88[\s\S]*?#53783f/);
  const appearance = readFileSync(new URL("../lib/useAppearance.ts", import.meta.url), "utf8");
  assert.match(appearance, /settings\.theme === "marisa" \|\| settings\.theme === "reimu" \|\| settings\.theme === "yanami"/);
  assert.match(appearance, /resolved = "light"/);
});
