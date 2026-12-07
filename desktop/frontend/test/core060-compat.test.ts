import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentInstallGuide } from "../components/AgentInstallGuide";
import { createDesktopApi } from "../lib/bridge";
import { translations } from "../lib/translations";

test("automatic install intent reaches the backend separately from a manual repair click", async () => {
  const previous = globalThis.window;
  const calls: unknown[][] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location: { search: "" }, pywebview: { api: {
      install_resource: async (...args: unknown[]) => { calls.push(args); return { ok: true, data: { resource_id: "uv", state: "queued" } }; },
    } },
  } });
  try {
    const api = createDesktopApi({ preview: false });
    await api.installResource("uv", true);
    await api.installResource("uv");
    assert.deepEqual(calls, [["uv", true], ["uv", false]]);
    const page = readFileSync("app/page.tsx", "utf-8");
    // The task reports all missing resources but automatically starts only
    // the first one, preserving the distinct automatic-install intent.
    assert.match(page, /installResource\(missing\[0\]!\.id, true\)/);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: previous });
  }
});

test("all five local Agent guides offer installation and keep manual commands", () => {
  for (const tier of ["LOCAL_AGY", "LOCAL_CLAUDE", "LOCAL_CODEX", "LOCAL_DSH", "LOCAL_CODEBUDDY"]) {
    const html = renderToStaticMarkup(createElement(AgentInstallGuide, { tier, onInstalled: async () => [] }));
    assert.match(html, /一键安装.*CLI/);
    assert.match(html, /--version/);
    assert.match(html, /复制命令/);
    assert.doesNotMatch(html, /确认安装|登录修复/);
  }
});

test("CodeBuddy login uses its own explicit native action without a model request", async () => {
  const previous = globalThis.window;
  const calls: string[] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location: { search: "" }, pywebview: { api: {
      open_codebuddy_login: async () => { calls.push("login"); return { ok: true, data: { path: "D:/npm/bin/codebuddy" } }; },
    } },
  } });
  try {
    const api = createDesktopApi({ preview: false });
    assert.deepEqual(calls, []);
    assert.equal((await api.openCodeBuddyLogin()).path, "D:/npm/bin/codebuddy");
    assert.deepEqual(calls, ["login"]);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: previous });
  }
});

test("knowledge read mode is described as read-only in both languages", () => {
  assert.match(translations.zh.newTask.settings.knowledgeCollect, /只读.*不写入/);
  assert.match(translations.en.newTask.settings.knowledgeCollect, /Read.*without updates/);
});
