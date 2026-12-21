"use client";

import type { TaskRequest } from "../lib/types";
import { CustomSelect } from "./CustomSelect";
import { FieldHelp } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";

export function SpeakerSettings({ request, disabled, onChange }: {
  request: Omit<TaskRequest, "input">; disabled?: boolean;
  onChange: (changes: Partial<Omit<TaskRequest, "input">>) => void;
}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const mode = request.diarize ?? "off";
  const joint = Boolean(request.asr && request.asr !== "local");
  const early = ["vocal", "aligned"].includes(request.stage);
  return <div className="field field-wide">
    <FieldHelp label={language === "ja" ? "話し手分離(オプション)" : zh ? "说话人分离（可选）" : "Speaker diarization (optional)"}
      hint={language === "ja" ? "通常のモノレール SRT は変更されません。レール番号は人物の身元と等しくないため、手作業によるマージや校正が必要な場合があります。" : zh ? "普通单轨 SRT 不变。轨号不等于人物身份，可能需要人工合并或校对。" : "The normal single-track SRT is unchanged. Track numbers are not identities and may need manual review."} />
    <CustomSelect value={mode} disabled={disabled || early}
      ariaLabel={language === "ja" ? "話し手の分離" : zh ? "说话人分离" : "Speaker diarization"}
      onChange={(value) => onChange({ diarize: value as TaskRequest["diarize"], ...(value === "off" ? { speaker_tracks: "off" as const } : {}) })}
      options={[
        { value: "off", label: language === "ja" ? "閉じる (既定)" : zh ? "关闭（默认）" : "Off (default)" },
        { value: "acoustics", label: language === "ja" ? "音響タグ (LLM は呼び出されません)" : zh ? "声学标签（不调用 LLM）" : "Acoustic labels (no LLM call)" },
        { value: "judge-text", label: language === "ja" ? "音響ラベル + 文字裁判(実験)" : zh ? "声学标签 + 文字裁判（实验）" : "Acoustics + text judge (experimental)" },
        { value: "judge-audio", label: language === "ja" ? "音響タグ + オーディオ審判(実験)" : zh ? "声学标签 + 音频裁判（实验）" : "Acoustics + audio judge (experimental)" },
      ]} />
    {joint ? <small className="field-help">{language === "ja" ? "話し手タグを付けることで、下の音響モデルを使わず、審判が追加で呼び出すモデルをオンにします。" : zh ? "一体转写自带说话人标签，不使用下方的声学模型；开启裁判会额外调用模型。" : "Joint transcription supplies speaker labels without an acoustic model. A judge adds model calls."}</small> : null}
    {mode !== "off" || joint ? <>
      {!joint ? <small className="field-help">{language === "ja" ? "デフォルトモデルでは、オンデマンドで約 450 MB のミッションデバイスがプリペイドでダウンロードされます。信頼基準は主に日本語で適合し、中国語の正確性は保証されません。" : zh ? "默认模型首次按需下载约 450 MB，沿用任务设备；置信标主要按日语拟合，不保证中英文准确度。" : "The default model downloads about 450 MB on first use and follows the task device. Confidence marks were fitted mainly on Japanese, not validated for Chinese or English."}</small> : null}
      {mode.startsWith("judge-") ? <small className="field-help" role="note">{language === "ja" ? "審判は実験のままであり、試行錯誤の段階でモデルの呼び出しを増やし、金額を消費する可能性があります。オリジナルの字幕のみを出力すると、音響ラベルが実行されます。音声審判は実測が不足しています。" : zh ? "裁判仍属实验，会在纠错阶段增加模型调用并可能消耗额度；仅输出原始字幕时只运行声学标签。音频裁判缺少生产实测。" : "The experimental judge adds model calls and may spend quota during correction. Raw-only tasks produce acoustic labels only. Audio judging lacks production acceptance."}</small> : null}
      <label className="field"><span>{language === "ja" ? "トラックのエクスポート" : zh ? "分轨导出" : "Speaker exports"}</span>
        <CustomSelect value={request.speaker_tracks ?? "off"} disabled={disabled || early}
          ariaLabel={language === "ja" ? "トラックのエクスポート" : zh ? "分轨导出" : "Speaker exports"}
          onChange={(value) => onChange({ speaker_tracks: value as TaskRequest["speaker_tracks"] })}
          options={[{ value: "off", label: language === "ja" ? "タグのみ保持" : zh ? "仅保留标签" : "Labels only" }, { value: "srt", label: language === "ja" ? "線路ごとのSRT" : zh ? "每轨一份 SRT" : "One SRT per track" },
            { value: "ass", label: language === "ja" ? "マルチトラック ASS" : zh ? "多轨 ASS" : "Multi-track ASS" }, { value: "both", label: "SRT + ASS" }]} />
      </label>
      {!joint ? <details><summary>{language === "ja" ? "上級:モデルと人数の制限" : zh ? "高级：模型与人数限制" : "Advanced: model and speaker limit"}</summary>
        <div className="speaker-model-grid">
          <div className="field"><span>{language === "ja" ? "話し手モデル" : zh ? "说话人模型" : "Diarization model"}</span><strong>Nemotron-3</strong></div>
          <label className="field"><span>{language === "ja" ? "上限人数(空席を推奨)" : zh ? "人数上限（建议留空）" : "Speaker cap (leave blank recommended)"}</span>
            <input type="number" min={1} step={1} disabled={disabled} value={request.diarize_max_speakers ?? ""}
              onChange={(event) => onChange({ diarize_max_speakers: event.target.value ? Number(event.target.value) : null })} />
          </label>
        </div>
        <small className="field-help">{language === "ja" ? "人数制限は、異なる人々を誤ってマージする可能性があります。タイムラインは、コアルールに従って再利用されています。" : zh ? "限制人数可能把不同的人误合并。已有时间线仍按核心规则复用。" : "A cap can wrongly merge different people. Existing timelines are reused."}</small>
      </details> : null}
    </> : null}
  </div>;
}
