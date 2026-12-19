import { useLanguage } from "./LanguageProvider";

export function signals(text: string) {
  let matched = 0, exposed = 0, landed = 0, confirmed = 0, refuted = 0;
  for (const line of text.split(/\r?\n/)) {
    const row = /^- .*: matched (\d+) · exposed (\d+) \(correction \d+\) · landed (\d+)$/.exec(line);
    if (row) {
      matched += Number(row[1]);
      exposed += Number(row[2]);
      landed += Number(row[3]);
    }
    const style = /^- .*?: 遵守 (\d+) · 推翻 (\d+)/.exec(line);
    if (style) {
      confirmed += Number(style[1]);
      refuted += Number(style[2]);
    }
  }
  return { matched, exposed, landed, confirmed, refuted };
}

export function KnowledgeSignals({ text }: {text: string}) {
  const zh = useLanguage().language === "zh";
  if (!text.startsWith("knowledge signals report")) return null;
  const { matched, exposed, landed, confirmed, refuted } = signals(text);
  const total = confirmed + refuted;
  const values = [matched, exposed, landed, total ? Math.round(100 * confirmed / total) + "%" : "—"];
  const labels = zh ? ["术语匹配", "提供给模型", "实际采用", "风格遵守率"] : ["Matches", "Shown", "Used", "Style adherence"];
  return <div role="status">
    <div className="feedback-summary-grid" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(98px,100%),1fr))",overflowWrap:"anywhere"}}>
      {labels.map((label,i) => <article key={label}><strong>{values[i]}</strong><span>{label}</span></article>)}
    </div>
    <p className="field-help">{zh ? "各项按事件计数，不代表唯一术语数。风格只统计当前规则的精修对照：" : "Event counts, not unique terms. Current style reviews: "}
      {confirmed} {zh?"遵守":"confirmed"} · {refuted} {zh?"推翻":"refuted"}</p>
  </div>;
}
