import assert from "node:assert/strict";
import test from "node:test";
import { interfaceLanguage, languageOptions, translations } from "../lib/translations";
import { resourceDetail, summarizeTaskError } from "../lib/formatters";
import { localizedNotes, updateHistoryFor } from "../lib/updateHistory";
import { interfaceMessage } from "../lib/interfaceMessages";

test("native menu labels stay independent from the UI locale", () => {
  assert.deepEqual(languageOptions.map(x => x.label), ["简体中文", "English", "日本語"]);
  for (const { value } of languageOptions) assert.equal(interfaceLanguage(value), value);
  for (const invalid of [undefined, "", null, "de"]) assert.equal(interfaceLanguage(invalid), "zh");
});

test("all interface strings keep interpolation tokens", () => {
  function compare(base: unknown, translated: unknown, path: string) {
    if (typeof base === "string") {
      assert.ok(typeof translated === "string" && (base === "" ? translated === "" : translated.trim()), path);
      const tokens = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      assert.deepEqual(tokens(translated), tokens(base), path);
      return;
    }
    for (const [key, value] of Object.entries(base as Record<string, unknown>))
      compare(value, (translated as Record<string, unknown>)[key], path + "." + key);
  }
  for (const locale of ["en", "ja"] as const) compare(translations.zh, translations[locale], locale);
});

test("resource details, task errors and bundled updates respect locale", () => {
  assert.equal(interfaceMessage("正在检查运行环境", "en"), "Checking the runtime");
  assert.equal(interfaceMessage("请先订阅频道 / Subscribe first", "ja"), "先にチャンネルを登録してください");
  assert.equal(summarizeTaskError("字幕任务失败。", "en"), "Subtitle task failed.");
  assert.equal(interfaceMessage("下载日志 / 自定义标题", "ja"), "下载日志 / 自定义标题");
  assert.equal(interfaceMessage("没有找到该任务。", "en"), "Task not found.");
  assert.equal(resourceDetail("还需下载 2/3 个模型", "en"), "Models to download: 2/3");
  assert.match(resourceDetail("还需下载 2/3 个模型", "ja"), /モデル：2\/3/);
  assert.match(summarizeTaskError("HTTP 401", "ja"), /キー/);
  for (const locale of ["en","ja"] as const) {
    for (const entry of updateHistoryFor(locale)) {
      assert.ok(entry.title && entry.notes.length);
      assert.ok(localizedNotes(entry.version, locale).includes(entry.notes[0]));
    }
    assert.equal(localizedNotes("unknown",locale), "");
  }
});
