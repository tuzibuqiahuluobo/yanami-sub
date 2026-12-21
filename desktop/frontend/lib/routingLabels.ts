/** Human descriptions; persisted preset IDs remain the core's IDs. */
export function presetLabel(id: string, fallback: string, locale: boolean | import("./translations").Language): string {
  const labels: Record<string, [string, string, string]> = {
    default: ["标准处理：API 优先", "Standard processing · API first", "標準処理：API 優先"],
    "agy-hybrid": ["混合处理：API 与 Antigravity", "Hybrid · API and Antigravity", "混合処理：API と Antigravity"],
    agy: ["Antigravity：使用本地 CLI", "Antigravity · local CLI", "Antigravity：ローカル CLI"],
    "agy-fast": ["Antigravity：快速纯文本纠错", "Antigravity · fast text correction", "Antigravity：テキストの高速校正"],
    fast: ["API：快速纯文本纠错，不联网检索", "API · fast text correction, no retrieval", "API：テキストの高速校正（検索なし）"],
  };
  return (labels[id]?.[locale === "ja" ? 2 : (locale === "en" || locale === true) ? 1 : 0] ?? fallback) + " · " + id;
}

export function policyLabel(id: string, locale: boolean | import("./translations").Language): string {
  const labels: Record<string, [string, string, string]> = {
    "agent-text-preferred": ["允许 API 与 Agent（按模型组顺序）", "Allow API and Agents (group order)", "API と Agent を許可（モデルグループ順）"],
    "api-only": ["只使用 API", "API only", "API のみ"],
    "agent-only": ["只使用 Agent", "Agents only", "Agent のみ"],
  };
  return (labels[id]?.[locale === "ja" ? 2 : (locale === "en" || locale === true) ? 1 : 0] ?? id);
}
