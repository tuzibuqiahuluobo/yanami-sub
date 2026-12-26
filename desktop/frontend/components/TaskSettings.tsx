"use client";
import { SideTrackField } from "./SideTrackField";
import { presetLabel } from "../lib/routingLabels";

import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";

import { invalidOutputName } from "@/lib/formatters";
import { useExitPresence } from "@/lib/useExitPresence";
import type {
  ApiProvider,
  CapabilityState,
  GpuTier,
  RoutingSettings,
  TaskRequest,
} from "@/lib/types";

import { CustomSelect } from "./CustomSelect";
import { FieldHelp, Hint } from "./FieldHelp";
import { SakugaButton, SakugaCheck, SakugaText } from "./SakugaControls";
import { Core09Settings } from "./Core09Settings";
import { SpeakerSettings } from "./SpeakerSettings";
import { useLanguage } from "./LanguageProvider";


interface TaskSettingsProps {
  request: Omit<TaskRequest, "input">;
  capabilities: CapabilityState;
  routing?: RoutingSettings;
  apiKeys?: Record<ApiProvider, "configured" | "missing">;
  disabled?: boolean;
  batchMode?: boolean;
  recording?: string;
  batchSideTracks?: React.ReactNode;
  onChange: (changes: Partial<Omit<TaskRequest, "input">>) => void;
  onOpenSettings?: (target: ApiProvider | "agents" | "routing") => void;
}


type SettingsTab = "speech" | "llm";

// Opt-in shortcut for the existing upstream efficiency flow, shared by single
// tasks and batches. Keep budget gating automatic; never force one big window.
export const WORKBUDDY_QUICK_SETTINGS = {
  llm_difficulty: "efficiency",
  llm_retrieval: "none",
  llm_media: "text",
  llm_correction_media: "text",
  llm_planning_media: "text",
  knowledge: "none",
  llm_fast: "auto",
} as const satisfies Partial<TaskRequest>;


function optionalBooleanValue(value: boolean | null | undefined): string {
  if (value === true) return "on";
  if (value === false) return "off";
  return "";
}


function optionalBoolean(value: string): boolean | null {
  if (value === "on") return true;
  if (value === "off") return false;
  return null;
}


export function TaskSettings({
  request: storedRequest,
  capabilities,
  routing,
  apiKeys,
  disabled,
  batchMode = false,
  recording,
  batchSideTracks,
  onChange: commitChanges,
  onOpenSettings,
}: TaskSettingsProps) {
  const { t, language } = useLanguage();
  const inherited = Boolean(storedRequest.llm_preset_defaults);
  const preset = routing?.presets.find((item) => item.id === (storedRequest.llm_preset || routing.active_preset_id));
  const request = inherited ? { ...storedRequest, ...preset?.defaults, knowledge: storedRequest.knowledge, llm_correction_media: "" as const, llm_planning_media: "" as const } : storedRequest;
  const onChange: TaskSettingsProps["onChange"] = (changes) => {
    const custom = inherited && ["llm_media", "llm_correction_media", "llm_planning_media", "llm_retrieval", "llm_difficulty", "llm_continuity", "llm_parallel_windows", "knowledge"].some((key) => key in changes);
    commitChanges(custom ? { ...request, ...changes, llm_preset_defaults: false } : changes);
  };
  const [tab, setTab] = useState<SettingsTab>("speech");
  const tabsId = useId();
  const [advanced, setAdvanced] = useState(false);
  const advancedPresence = useExitPresence(advanced);
  const [nameError, setNameError] = useState("");
  const translationSelected = ["translated-srt", "final-srt"].includes(
    request.stage,
  );
  const source = request.llm_source ?? "auto";
  const unifiedMedia = routing?.unified_llm_media ?? false;
  const agentTiers = ["LOCAL_OPENCODE", "LOCAL_AGY", "LOCAL_CLAUDE", "LOCAL_CODEX", "LOCAL_DSH", unifiedMedia ? "LOCAL_CODEBUDDY" : "LOCAL_WORKBUDDY"] as const;
  const hasResearchOverride = request.llm_model.some((value) =>
    value.trimStart().startsWith("research="),
  );
  const selectedRoute =
    request.llm_model.find((value) => !value.includes("=")) ?? "";
  const workBuddySelected = (source === "agent" && ["LOCAL_WORKBUDDY", "LOCAL_CODEBUDDY"].includes(request.llm_agent ?? "")) ||
    (source === "manual" && (selectedRoute.startsWith("local-workbuddy-") || selectedRoute.startsWith("local-codebuddy-")));
  const workBuddyQuickActive = Object.entries(WORKBUDDY_QUICK_SETTINGS).every(
    ([key, value]) => request[key as keyof typeof WORKBUDDY_QUICK_SETTINGS] === value,
  );
  const routeOptions = [
    { value: "", label: t.newTask.settings.llmRouteAuto },
    ...(routing?.targets ?? [])
      .filter((target) => target.backend === "local_agent")
      .map((target) => ({
        value: target.id,
        label: `${t.newTask.settings.llmRouteAgent} · ${target.display_name || target.id} · ${target.available ? t.newTask.settings.llmRouteReady : t.newTask.settings.llmRouteAgentUnavailable}`,
      })),
    ...(routing?.targets ?? [])
      .filter((target) => target.backend !== "local_agent" && target.backend !== "conversational_agent")
      .map((target) => ({
        value: target.id,
        label: `${t.newTask.settings.llmRouteApi} · ${target.display_name || target.id} · ${target.available ? t.newTask.settings.llmRouteReady : t.newTask.settings.llmRouteApiUnavailable}`,
      })),
    ...Object.entries(routing?.model_groups ?? {}).map(([group, targetIds]) => {
      const available = targetIds.some(
        (targetId) =>
          routing?.targets.find((target) => target.id === targetId)?.available,
      );
      return {
        value: group,
        label: `${t.newTask.settings.llmRouteGroup} · ${group} · ${available ? t.newTask.settings.llmRouteReady : t.newTask.settings.llmRouteGroupUnavailable}`,
      };
    }),
  ];
  // Surfaced on the tab itself: the note explaining the missing key lives
  // inside the LLM panel, which the user may not have open.
  const llmNeedsKey = translationSelected && source === "api" &&
    apiKeys?.gemini_free !== "configured" && apiKeys?.gemini_paid !== "configured";
  const stageLabels: Record<TaskRequest["stage"], string> = {
    vocal: t.processing.stages.vocal,
    aligned: t.processing.stages.aligned,
    stable: t.processing.stages.stable,
    "raw-srt": t.processing.stages.rawSrt,
    "translated-srt": t.processing.stages.translatedSrt,
    "final-srt": t.processing.stages.finalSrt,
  };
  const changeStage = (stage: TaskRequest["stage"]) =>
    onChange({ stage, ...(stage !== "raw-srt" ? { word: false } : {}) });
  const commonOutputOptions = [
    { value: "raw-srt", label: t.newTask.settings.outputRaw },
    // The LLM pass and the post-processing pass are two stages upstream, and
    // stopping between them is a real request: `translated-srt` is the
    // corrected/translated text before it is re-wrapped to the length
    // preference. Only exposing the two ends also hid the byproduct the user
    // was told to look for by hand.
    { value: "translated-srt", label: t.newTask.settings.outputTranslated },
    { value: "final-srt", label: t.newTask.settings.outputFinal },
  ];
  if (request.stage !== "raw-srt" && request.stage !== "final-srt") {
    commonOutputOptions.push({
      value: request.stage,
      label: `${t.newTask.settings.expertCurrent}: ${stageLabels[request.stage]}`,
    });
  }

  return (
    <div className="task-settings">
      {/* Above the tabs, not inside either: this is the switch that decides
          whether the LLM tab means anything. */}
      <div className="field-grid">
        <div className="field">
          <span>{t.newTask.settings.output}</span>
          <CustomSelect
            value={request.stage}
            disabled={disabled}
            ariaLabel={t.newTask.settings.output}
            onChange={(value) => changeStage(value as TaskRequest["stage"])}
            options={commonOutputOptions}
          />
        </div>
        {translationSelected ? (
          <div className="field field-wide">
            <FieldHelp label={t.newTask.settings.llmSource} hint={t.newTask.settings.llmSourceHint} />
            <CustomSelect
              value={source}
              disabled={disabled}
              ariaLabel={t.newTask.settings.llmSource}
              onChange={(value) => {
                onChange({
                  llm_source: value as TaskRequest["llm_source"],
                  llm_agent: "",
                  llm_model: [],
                });
                if (value !== "auto") setTab("llm");
                if (value === "api" && apiKeys?.gemini_free !== "configured" && apiKeys?.gemini_paid !== "configured") {
                  onOpenSettings?.("gemini_free");
                }
              }}
              options={[
                { value: "auto", label: t.newTask.settings.llmSourceAuto },
                { value: "api", label: t.newTask.settings.llmSourceApi },
                { value: "agent", label: t.newTask.settings.llmSourceAgent },
                { value: "manual", label: t.newTask.settings.llmSourceManual },
              ]}
            />
          </div>
        ) : null}
      </div>

      <div className="task-tabs" data-tab={tab} role="tablist"
        aria-label={language === "ja" ? "処理オプション" : language === "en" ? "Processing options" : "处理选项"}
        onKeyDown={(event) => {
          let next: SettingsTab;
          if (event.key === "Home") next = "speech";
          else if (event.key === "End") next = "llm";
          else if (event.key === "ArrowLeft" || event.key === "ArrowRight") next = tab === "speech" ? "llm" : "speech";
          else return;
          event.preventDefault();
          setTab(next);
          document.getElementById(`${tabsId}-${next}`)?.focus();
        }}>
        <button
          type="button"
          role="tab"
          id={`${tabsId}-speech`}
          aria-controls={`${tabsId}-panel`}
          aria-selected={tab === "speech"}
          tabIndex={tab === "speech" ? 0 : -1}
          className={`task-tab${tab === "speech" ? " is-active" : ""}`}
          onClick={() => setTab("speech")}
        >
          {t.newTask.settings.tabSpeech}
        </button>
        <button
          type="button"
          role="tab"
          id={`${tabsId}-llm`}
          aria-controls={`${tabsId}-panel`}
          aria-selected={tab === "llm"}
          tabIndex={tab === "llm" ? 0 : -1}
          className={`task-tab${tab === "llm" ? " is-active" : ""}`}
          onClick={() => setTab("llm")}
        >
          {t.newTask.settings.tabLlm}
          {llmNeedsKey ? <span className="tab-dot" aria-hidden="true" /> : null}
        </button>
      </div>

      {tab === "speech" ? (
        <div className="field-grid" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-speech`}>
          <div className="field field-wide">
            <FieldHelp label={language === "ja" ? "音声認識エンジン" : language === "en" ? "Transcription engine" : "语音识别引擎"}
              hint={language === "ja" ? "ユニファイド トランスレーショナルは Whisper と人の声分離を実行せず、タイムラインとスピーカー ラベルは選択したエンジンによって提供されます。" : language === "en" ? "Joint transcription skips Whisper and separation; timestamps and speaker labels come from the selected engine." : "一体转写不运行 Whisper 和人声分离，时间轴与说话人标签由所选引擎提供。"} />
            <CustomSelect ariaLabel={language === "ja" ? "音声認識エンジン" : language === "en" ? "Transcription engine" : "语音识别引擎"}
              value={request.asr ?? "local"} disabled={disabled} onChange={(value) => onChange({
                asr_fallback: null, allow_fish_repair: false, asr: value as TaskRequest["asr"], asr_rows: value === "moss-diarization-aligner" ? "mai2" : null, moss_pro_paid: false, gemini_transcribe_paid: false,
              })}
              options={[
                { value: "local", label: language === "ja" ? "ローカル Whisper（標準・アップロードなし）" : language === "en" ? "Local Whisper (default)" : "本地 Whisper（默认，不上传）" },
                { value: "moss-local", label: language === "ja" ? "ローカルの MOSS (NVIDIA RTX 30+、最低 8 GB のメモリ)" : language === "en" ? "Local MOSS · NVIDIA 8 GB+ GPU" : "本地 MOSS（NVIDIA RTX 30+，显存至少 8 GB）" },
                { value: "moss-diarization-aligner", label: language === "ja" ? "ハイブリッドトランスレーション: クラウド字幕、ネイティブ MOSS スピーカー" : language === "en" ? "Cloud transcript + local MOSS speakers" : "混合转写：云端出字幕，本地 MOSS 分说话人" },
                { value: "gemini-transcribe", label: "Gemini Transcribe 1 · Cloud" },
                { value: "moss-pro", label: "MOSS Pro · Cloud" },
                { value: "qwen-asr", label: "Qwen-Audio 3.1 · Cloud" },
                { value: "mai2", label: "MAI-Transcribe-2.5 · Cloud" },
                { value: "scribe", label: "ElevenLabs Scribe · Cloud" },
              ]} />
            {request.asr === "moss-local" ? <small className="field-help" role="note">{language === "ja" ? "オンプレミスの MOSS は、NVIDIA グラフィックス カードのみに対応するモデルを初めてダウンロードする必要があります。" : language === "en" ? "Local MOSS downloads additional weights on first use and requires a supported NVIDIA GPU." : "本地 MOSS 首次需下载模型，仅支持符合条件的 NVIDIA 显卡。"}</small> : null}
            {request.asr === "moss-diarization-aligner" ? <div className="field">
              <span>{language === "ja" ? "クラウド字幕のソース" : language === "en" ? "Cloud subtitle source" : "云端字幕来源"}</span>
              <CustomSelect ariaLabel={language === "ja" ? "クラウド字幕のソース" : language === "en" ? "Cloud subtitle source" : "云端字幕来源"}
                value={request.asr_rows ?? ""} disabled={disabled}
                onChange={(value) => onChange({ gemini_transcribe_paid: false, asr_rows: value as TaskRequest["asr_rows"] })}
                options={[
                  { value: "mai2", label: "MAI-Transcribe-2.5" },
                  { value: "scribe", label: "ElevenLabs Scribe" },
                  { value: "gemini-transcribe", label: "Gemini Transcribe 1" },
                ]} />
              <small className="field-help">{language === "ja" ? "クラウド サービスによって生成されるテキストとタイムライン、ローカルの MOSS は、行ごとに誰が言ったかを判断し、NVIDIA RTX 30 シリーズまたはグラフィック カードの更新と、少なくとも 8 GB のメモリが必要です。" : language === "en" ? "The provider supplies text and timing. Local MOSS labels the speakers and needs an NVIDIA RTX 30+ GPU with at least 8 GB of VRAM." : "云端服务生成文字和时间轴，本地 MOSS 判断每行是谁说的；需要 NVIDIA RTX 30 系列或更新显卡和至少 8 GB 显存。"}</small>
            </div> : null}
            {request.asr && !["local", "moss-local"].includes(request.asr) ? <div className="inline-note" role="note">
              <p>{language === "ja" ? "開始時にこの音声をサービスプロバイダーにアップロードします。金額と料金はアカウントによって異なります。設定で資格情報を設定してください。" : language === "en" ? "Starting uploads this task’s audio to the selected provider. Quota and charges follow your account. Configure credentials in Settings first." : "开始后会将本次音频上传到对应服务商，额度和费用取决于你的账号。请先在设置中配置凭据。"}</p>
              {(request.asr === "gemini-transcribe" || request.asr_rows === "gemini-transcribe") ? <SakugaCheck className="checkbox-row" checked={!!request.gemini_transcribe_paid} disabled={disabled} onChecked={(gemini_transcribe_paid) => onChange({ gemini_transcribe_paid })}>{language === "ja" ? "無料クレジットが終了した場合、または無料キーが設定されていない場合は、Gemini による有料トランスコーディングが許可されます (この場合のみ)。" : language === "en" ? "Allow paid Gemini transcription when free quota runs out or no free key is set (this run only)" : "免费额度用完或未配置免费密钥时，允许使用 Gemini 付费转写（仅本次）"}</SakugaCheck> : null}
              {request.asr === "moss-pro" ? <SakugaCheck className="checkbox-row" checked={request.moss_pro_paid ?? false} disabled={disabled} onChecked={(moss_pro_paid) => onChange({ moss_pro_paid })}>{language === "ja" ? "無料枠利用後、MOSS Pro プリペイド残高の使用が可能(今回のみ、記憶なし)" : language === "en" ? "Allow MOSS Pro prepaid balance after free quota (this task only)" : "免费额度用完后允许使用 MOSS Pro 预付余额（仅本次，不记忆）"}</SakugaCheck> : null}
              <button type="button" className="button button-secondary button-compact" onClick={() => onOpenSettings?.("routing")}>{language === "ja" ? "クラウド認証情報の設定" : language === "en" ? "Configure cloud credentials" : "配置云端凭据"}</button>
            </div> : null}
          </div>
          <SpeakerSettings request={request} disabled={disabled} onChange={onChange} />
          <Core09Settings request={request} disabled={disabled} onChange={onChange} />
          <details className="field field-wide"><summary>{language === "ja" ? "補足と時間配置の識別(上級)" : language === "en" ? "Recognition repair and alignment" : "识别补漏与时间对齐（高级）"}</summary>
            <div className="speaker-model-grid">
              <div className="field"><span>{language === "ja" ? "雲の補筆" : language === "en" ? "Cloud transcription repair" : "云端转写补漏"}</span>
                <CustomSelect value={request.asr_repair ?? "on"} disabled={disabled} onChange={(value) => onChange({ asr_repair: value as TaskRequest["asr_repair"] })}
                  options={[{ value: "on", label: language === "ja" ? "オン（推奨）" : language === "en" ? "On (recommended)" : "开启（推荐）" }, { value: "off", label: language === "ja" ? "オフ" : language === "en" ? "Off" : "关闭" }, { value: "quota", label: language === "ja" ? "Gemini の 1 日あたりのリクエスト容量を増やす" : language === "en" ? "Allow additional Gemini daily requests" : "允许额外消耗 Gemini 每日请求额度" }]} /></div>
              {request.asr && request.asr !== "local" && <div className="field">
                <span>{language === "ja" ? "欠落した曲の復元(追加料金がかかる場合があります)" : language === "en" ? "Recover missing songs (may cost extra)" : "补回漏识别的歌曲（可能额外计费）"}</span>
                <CustomSelect value={request.song_rescue ?? "auto"} disabled={disabled} onChange={(value) => onChange({ song_rescue: value as TaskRequest["song_rescue"] })}
                  options={[{ value: "auto", label: language === "ja" ? "自動" : language === "en" ? "Auto" : "自动" }, { value: "on", label: language === "ja" ? "オン" : language === "en" ? "On" : "开启" }, { value: "off", label: language === "ja" ? "オフ" : language === "en" ? "Off" : "关闭" }]} />
              </div>}
              {(["squeeze_repair", "gap_fill", "row_fill"] as const).map((key) => <div className="field" key={key}>
                <span>{({ squeeze_repair: language === "ja" ? "表示時間が短すぎる字幕を修正" : language === "en" ? "Repair collapsed cues" : "修复一闪而过的字幕", gap_fill: language === "ja" ? "認識が抜けた区間を補完" : language === "en" ? "Fill missing speech gaps" : "补回漏识别的空档", row_fill: language === "ja" ? "行内の抜けた単語を補完（任意）" : language === "en" ? "Recover missing words (optional)" : "补回行内漏字（可选）" })[key]}</span>
                <CustomSelect value={request[key] ?? (key === "row_fill" ? "off" : "auto")} disabled={disabled} onChange={(value) => onChange({ [key]: value })}
                  options={[...(key === "row_fill" ? [] : [{ value: "auto", label: language === "ja" ? "自動 (推奨)" : language === "en" ? "Automatic (recommended)" : "自动（推荐）" }]), { value: "on", label: language === "ja" ? "オン" : language === "en" ? "On" : "开启" }, { value: "off", label: language === "ja" ? "オフ" : language === "en" ? "Off" : "关闭" }]} /></div>)}
            </div>
            <div className="field"><span>{language === "ja" ? "ローカル配置を強制" : language === "en" ? "Local forced alignment" : "本地强制对齐"}</span>
              <CustomSelect ariaLabel={language === "ja" ? "ローカル配置を強制" : language === "en" ? "Local forced alignment" : "本地强制对齐"}
                value={typeof request.asr_aligner === "boolean" ? (request.asr_aligner ? "on" : "off") : request.asr_aligner ?? "auto"}
                disabled={disabled} onChange={value => onChange({ asr_aligner: value as "auto" | "on" | "off" })}
                options={[{ value: "auto", label: language === "ja" ? "自動 (推奨)" : language === "en" ? "Automatic (recommended)" : "自动（推荐）" },
                  { value: "on", label: language === "ja" ? "オン" : language === "en" ? "On" : "开启" }, { value: "off", label: language === "ja" ? "オフ" : language === "en" ? "Off" : "关闭" }]} />
            </div>
            <small className="field-help">{language === "ja" ? "各オプションはサポートされているエンジンでのみ有効になります。オーバーフローは処理時間を増やし、quota モードではリクエスト枠が余分に消費されます。" : language === "en" ? "Options apply only to supported engines. Repair may increase processing time; quota mode can spend more requests." : "各选项仅在支持的引擎中生效。补漏会增加处理时间；quota 模式会额外消耗请求额度。"}</small>
          </details>
          <div className="field">
            <span>{t.newTask.settings.language}</span>
            <CustomSelect
              value={request.language ?? ""}
              disabled={disabled}
              ariaLabel={t.newTask.settings.language}
              onChange={(value) => onChange({ language: value || null, ...(!value ? { asr_fallback: null } : {}) })}
              options={[
                { value: "", label: t.newTask.settings.languageAuto },
                { value: "zh", label: t.newTask.settings.languageZh },
                { value: "ja", label: t.newTask.settings.languageJa },
                { value: "en", label: t.newTask.settings.languageEn },
                { value: "ko", label: t.newTask.settings.languageKo },
              ]}
            />
          </div>
          <div className="field">
            <span>{t.newTask.settings.gpuTier}</span>
            <small className="field-help">{language==="zh"?"没有可用显卡时，请手动选择 CPU。":language==="ja"?"GPU がない場合は CPU を選択してください。":"Select CPU explicitly if no GPU is available."}</small>
            <CustomSelect
              value={request.gpu_tier}
              disabled={disabled}
              ariaLabel={t.newTask.settings.gpuTier}
              onChange={(value) => onChange({ gpu_tier: value as GpuTier })}
              options={[
                { value: "auto", label: t.newTask.settings.gpuTierAuto },
                { value: "cpu", label: t.newTask.settings.gpuTierCpu },
                { value: "entry", label: t.newTask.settings.gpuTierEntry },
                { value: "standard", label: t.newTask.settings.gpuTierStandard },
                {
                  value: "standard_large_vram",
                  label: t.newTask.settings.gpuTierStandardLargeVram,
                },
                { value: "high", label: t.newTask.settings.gpuTierHigh },
              ]}
            />
          </div>
        </div>
      ) : (
        <div className="tab-panel" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-llm`}>
          {!translationSelected ? (
            <div className="inline-note tab-note">
              <span>{t.newTask.settings.llmInactive}</span>
              <button
                type="button"
                className="button button-secondary button-compact"
                disabled={disabled}
                onClick={() => onChange({ stage: "final-srt" })}
              >
                {t.newTask.settings.llmEnable}
              </button>
            </div>
          ) : null}
          {llmNeedsKey ? (
            <div className="inline-note tab-note">
              <span>{t.newTask.apiKeyError}</span>
              {onOpenSettings ? <button type="button" className="button button-secondary button-compact" onClick={() => onOpenSettings("gemini_free")}>{t.newTask.openKeyField}</button> : null}
            </div>
          ) : null}
          {/* Values are kept, not cleared, while the stage leaves them unused:
              switching back to final-srt must find them where they were. */}
          <div className="field-grid">
            {unifiedMedia ? <div className="field field-wide">
              <FieldHelp label={language === "ja" ? "このタスクのプリセット" : language === "en" ? "Preset for this task" : "本次任务预设"}
                hint={language === "ja" ? "プリセットを切り替えて、このタスクの処理パラメータのみを変更し、ナレッジベースで読み取り/書き込みオプションを保持し、グローバル ルートを変更しません。" : language === "en" ? "The preset changes this task’s options, but keeps your knowledge-base read/write choice and global routing unchanged." : "切换预设只改变本任务的处理参数，保留知识库读写选择，不修改全局路由。"} />
              <CustomSelect value={request.llm_preset ?? ""} disabled={disabled || !translationSelected}
                ariaLabel={language === "ja" ? "タスクのプリセット" : language === "en" ? "Task preset" : "任务预设"}
                onChange={(value) => {
                  const chosen = routing?.presets.find((item) => item.id === (value || routing.active_preset_id));
                  commitChanges({ ...chosen?.defaults, knowledge: request.knowledge, llm_preset: value, llm_preset_defaults: false });
                }}
                options={[{ value: "", label: language === "ja" ? "設定のプリセットに従う" : language === "en" ? "Use settings preset" : "跟随设置中的预设" },
                  ...(routing?.presets ?? []).map((item) => ({ value: item.id, label: presetLabel(item.id, item.name, language) }))]} />
            </div> : null}
            {translationSelected && routing?.targets.some(t=>t.id==="local-codex-gpt-6_3-astra") && <div className="field field-wide">
              <FieldHelp label="Codex · GPT-6.3 Astra" hint={language==="zh"?"先在设置中登录 FineSub 专用 Codex。选择后切换至手动路由，使用音频或视频纠错。":language==="en"?"Sign in to Codex for FineSub first. Switch to manual routing for audio or video correction.":"設定で FineSub 専用 Codex にログインしてください。音声・動画の校正用に手動ルートに切り替えます。"}/>
              <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{(["audio","video"] as const).map(media=>
                <SakugaButton key={media} variant="secondary" compact disabled={disabled || Boolean(routing.error)}
                  onClick={()=>onChange({llm_source:"manual",llm_agent:"",llm_model:["local-codex-gpt-6_3-astra"],llm_media:media,llm_correction_media:"",llm_planning_media:"",llm_preset_defaults:false})}>
                  {media==="audio"?(language==="zh"?"使用 Astra 音频":language==="ja"?"Astra 音声":"Use Astra audio"):(language==="zh"?"使用 Astra 视频":language==="ja"?"Astra 動画":"Use Astra video")}
                </SakugaButton>)}</div>
            </div>}
            {source === "agent" ? <div className="field field-wide task-route-field">
              <FieldHelp label={t.newTask.settings.agentChoice}
                hint={language==="zh"?"部分 AGY 模型和 Codex Astra 支持音视频。OpenCode 仅支持文本，须手动选择。检测到 CLI 不代表已登录。":language==="en"?"Some AGY models and Codex Astra accept audio and video. OpenCode is text only and opt-in. CLI detection does not confirm login.":"一部の AGY と Codex Astra は音声・動画に対応。OpenCode はテキスト専用で明示選択が必要です。CLI 検出はログイン確認ではありません。"} />
              <CustomSelect
                value={request.llm_agent ?? ""}
                disabled={disabled || !translationSelected}
                ariaLabel={t.newTask.settings.agentChoice}
                onChange={(value) => onChange({ llm_agent: value as TaskRequest["llm_agent"] })}
                options={[
                  { value: "", label: t.newTask.settings.agentChoiceAuto },
                  ...agentTiers.map((tier) => ({
                    value: tier,
                    label: `${tier.replace(/^LOCAL_/, "")} · ${routing?.targets.some((target) => target.provider_tier === tier && target.available) ? t.newTask.settings.llmRouteReady : t.newTask.settings.llmRouteAgentUnavailable}`,
                  })),
                ]}
              />
              <small className="field-help">{t.newTask.settings.agentChoiceHint}</small>
              {unifiedMedia ? <small className="field-help">{language === "ja" ? "CodeBuddy は手動で指定する必要があります。上流の候補グループがポイントを消費する可能性があります。すべてのエージェントを自動的に試行するときに有効になりません。" : language === "en" ? "CodeBuddy must be selected explicitly; its upstream fallback group may spend credits. The all-agents automatic order excludes it." : "CodeBuddy 需要手动指定；其上游候选组可能消耗积分。自动依次尝试所有 Agent 时不会启用它。"}</small> : null}
                {onOpenSettings ? <button type="button" className="button button-secondary button-compact agent-setup-shortcut" onClick={() => onOpenSettings("agents")}>{t.newTask.settings.agentChoiceSetup}<span aria-hidden="true">→</span></button> : null}
            </div> : null}
            {source === "manual" ? <div className="field field-wide task-route-field">
              <span>{t.newTask.settings.llmRoute}</span>
              <CustomSelect
                value={selectedRoute}
                disabled={disabled || !translationSelected || Boolean(routing?.error)}
                ariaLabel={t.newTask.settings.llmRoute}
                onChange={(value) => {
                  const target = routing?.targets.find((item) => item.id === value);
                  const mediaUnsupported =
                    target &&
                    ((request.llm_media === "audio" && !target.supports_audio) ||
                      (request.llm_media === "video" && !target.supports_video));
                  const scopedOverrides = request.llm_model.filter((item) =>
                    item.includes("="),
                  );
                  onChange({
                    llm_model: value
                      ? [value, ...scopedOverrides]
                      : scopedOverrides,
                    ...(mediaUnsupported ? { llm_media: "text" as const } : {}),
                  });
                }}
                options={routeOptions}
              />
              <small className="field-help">{t.newTask.settings.llmRouteHint}</small>
              <small className="field-help">{language === "ja" ? "音声/ビデオを完全に処理できない場合、修正はプレーンテキストに変更され、ローカル音声認識は影響を受けません。" : language === "en" ? "If any fallback candidate cannot process audio/video, correction uses text; local speech recognition is unaffected." : "如回退候选不能全部处理音频/视频，纠错会改用纯文本；本地语音识别不受影响。"}</small>
            </div> : null}
            {translationSelected && workBuddySelected ? (
              <div className="field field-wide task-route-field">
                <strong>{unifiedMedia ? (language === "ja" ? "CodeBuddy 高速プロセス" : language === "en" ? "CodeBuddy quick workflow" : "CodeBuddy 快速流程") : (language === "ja" ? "WorkBuddy 高速プロセス" : language === "en" ? "WorkBuddy quick workflow" : "WorkBuddy 快速流程")}</strong>
                {unifiedMedia ? <small className="field-help">{language === "ja" ? "CodeBuddy モデルとそのフォールバックの候補は、クレジットを消費する可能性があります。アカウントのパッケージとメーカーの課金を確認してください。" : language === "en" ? "CodeBuddy models and their fallbacks may spend credits; check your account plan and vendor billing." : "CodeBuddy 模型及其回退候选可能消耗积分，请确认账号套餐及厂商计费。"}</small> : null}
                <small className="field-help">{language === "ja" ? "誤り訂正を訂正し、テキストの効率性モードを維持し、ネットワーク調査とナレッジベース処理をオフにします。追加の呼び出しは削減できますが、背景と用語のチェックは減少します。モデルの交換、並行処理、ウィンドウの予算チェックは維持されます。" : language === "en" ? "Keep correction and translation; use text/efficiency mode without web research or knowledge-base processing. This reduces extra calls, but context and terminology checks may be less thorough. Model choice, concurrency and budget checks are unchanged." : "保留纠错翻译，使用纯文本效率模式，关闭联网调查和知识库处理。可减少额外调用，但背景与术语校验可能减少；不更换模型、不提高并发，保留窗口预算检查。"}</small>
                <button type="button" className="button button-secondary button-compact" disabled={disabled || workBuddyQuickActive}
                  onClick={() => onChange(WORKBUDDY_QUICK_SETTINGS)}>
                  {workBuddyQuickActive ? (language === "ja" ? "クイック設定を適用" : language === "en" ? "Quick settings applied" : "已应用快速设置") : (language === "ja" ? "クイック設定を適用" : language === "en" ? "Apply quick settings" : "应用快速设置")}
                </button>
              </div>
            ) : null}
            <label className="field field-wide">
              <span>{t.newTask.settings.extraInfo}</span>
              <textarea
                value={request.extra_info}
                disabled={disabled || !translationSelected}
                rows={3}
                placeholder={t.newTask.settings.extraInfoPlaceholder}
                onChange={(event) =>
                  onChange({ extra_info: event.target.value })
                }
              />
            </label>
            {batchMode ? batchSideTracks : <SideTrackField recording={recording} request={request} disabled={disabled} onChange={onChange} />}
            <div className="field">
              <span>{t.newTask.settings.knowledge}</span>
              <CustomSelect
                value={request.knowledge === "collect" ? "read" : request.knowledge}
                disabled={disabled || !translationSelected}
                ariaLabel={t.newTask.settings.knowledge}
                onChange={(value) =>
                  onChange({ knowledge: value as TaskRequest["knowledge"] })
                }
                options={[
                  { value: "update", label: t.newTask.settings.knowledgeUpdate },
                  { value: "read", label: t.newTask.settings.knowledgeCollect },
                  { value: "none", label: t.newTask.settings.knowledgeNone },
                ]}
              />
            </div>
          </div>
        </div>
      )}

      {/* Both apply to every run, not just an unusual one, so they sit in the
          open: the naming choice has to be made before the task starts, and
          the cleanup switch decides what survives it. */}
      <div className="advanced-grid">
        {!batchMode ? (
          <label className="field">
            <span>{t.newTask.settings.outputName}</span>
            <SakugaText label={t.newTask.settings.outputName}
              value={request.name}
              placeholder={request.stage === "final-srt"
                ? t.newTask.settings.outputNamePlaceholder
                : request.stage === "raw-srt"
                  ? t.newTask.settings.outputNameRawPlaceholder
                  : request.stage === "translated-srt"
                    ? t.newTask.settings.outputNameTranslatedPlaceholder
                    : t.newTask.settings.outputNameStemPlaceholder}
              disabled={disabled}
              onChange={(event) => {
                const value = event.target.value;
                // Explained only when it is wrong: the rule is narrow enough
                // that a permanent hint is noise on every other keystroke.
                setNameError(
                  invalidOutputName(value) ? t.newTask.settings.outputNameError : "",
                );
                onChange({ name: value });
              }}
            />
            {nameError ? <small className="field-error">{nameError}</small> : null}
          </label>
        ) : null}
        <SakugaCheck className="switch-row" checked={request.cleanup_intermediate} disabled={disabled}
          onChecked={(cleanup_intermediate) => onChange({ cleanup_intermediate })}>
          <span>
            <strong>{t.newTask.settings.cleanup}</strong>
            <small>{t.newTask.settings.cleanupHint}</small>
          </span>
        </SakugaCheck>
      </div>

      <button
        type="button"
        className="advanced-toggle"
        aria-expanded={advanced}
        onClick={() => setAdvanced((value) => !value)}
      >
        <SlidersHorizontal size={14} />
        {t.newTask.settings.advanced}
        <ChevronDown
          size={14}
          className={advanced ? "is-rotated" : ""}
          aria-hidden="true"
        />
      </button>

      {advancedPresence.present ? (
        <div className="advanced-grid advanced-grid-animated" data-closing={!advanced || undefined}
          inert={!advanced} aria-hidden={!advanced || undefined}
          onAnimationEnd={(event) => { if (event.target === event.currentTarget) advancedPresence.finish(); }}>
          {tab === "speech" ? (
            <>
              <div className="advanced-section-heading">
                <strong>{t.newTask.settings.advancedSpeech}</strong>
                <small>{t.newTask.settings.advancedSpeechHint}</small>
              </div>
              <div className="field">
                <span>{t.newTask.settings.expertStage}</span>
                <CustomSelect
                  value={request.stage}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.expertStage}
                  onChange={(value) => changeStage(value as TaskRequest["stage"])}
                  options={Object.entries(stageLabels).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                />
              </div>
              <label className="field">
                <span>{t.newTask.settings.modelName}</span>
                <input
                  value={request.model_name}
                  disabled={disabled}
                  onChange={(event) => onChange({ model_name: event.target.value })}
                />
              </label>
              <div className="field">
                <span>{t.newTask.settings.separation}</span>
                <CustomSelect
                  value={optionalBooleanValue(request.separate)}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.separation}
                  onChange={(value) => onChange({ separate: optionalBoolean(value) })}
                  options={[
                    { value: "", label: t.newTask.settings.followCore },
                    { value: "on", label: t.newTask.settings.enabled },
                    { value: "off", label: t.newTask.settings.cleanVocal },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.separatorSampleRate}</span>
                <CustomSelect
                  value={request.separator_sample_rate?.toString() ?? ""}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.separatorSampleRate}
                  onChange={(value) =>
                    onChange({
                      separator_sample_rate: value
                        ? (Number(value) as 44100 | 32000 | 22050)
                        : null,
                    })
                  }
                  options={[
                    { value: "", label: t.newTask.settings.followCore },
                    { value: "44100", label: "44,100 Hz" },
                    { value: "32000", label: "32,000 Hz" },
                    { value: "22050", label: "22,050 Hz" },
                  ]}
                />
              </div>
              <label className="field">
                <span>{t.newTask.settings.gapSeconds}</span>
                <input
                  type="number"
                  min="0"
                  step="0.05"
                  value={request.gap_sec}
                  disabled={disabled}
                  onChange={(event) =>
                    onChange({ gap_sec: Math.max(0, Number(event.target.value)) })
                  }
                />
              </label>
              <div className="field">
                <span>{t.newTask.settings.stabilizeProfile}</span>
                <CustomSelect
                  value={request.asr_stabilize_profile.toString()}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.stabilizeProfile}
                  onChange={(value) =>
                    onChange({
                      asr_stabilize_profile: Number(value) as -1 | 0 | 1 | 2,
                    })
                  }
                  options={[
                    { value: "-1", label: t.newTask.settings.profileNoop },
                    { value: "0", label: t.newTask.settings.profileDefault },
                    { value: "1", label: t.newTask.settings.profileCleanup },
                    { value: "2", label: t.newTask.settings.profileNoisy },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.vadAssist}</span>
                <CustomSelect
                  value={optionalBooleanValue(request.vad_silero_assist)}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.vadAssist}
                  onChange={(value) =>
                    onChange({ vad_silero_assist: optionalBoolean(value) })
                  }
                  options={[
                    { value: "", label: t.newTask.settings.followCore },
                    { value: "on", label: t.newTask.settings.enabled },
                    { value: "off", label: t.newTask.settings.disabled },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.qwenVerify}</span>
                <CustomSelect
                  value={request.qwen_verify}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.qwenVerify}
                  onChange={(value) =>
                    onChange({ qwen_verify: value as TaskRequest["qwen_verify"] })
                  }
                  options={[
                    { value: "auto", label: t.newTask.settings.automatic },
                    { value: "on", label: t.newTask.settings.enabled },
                    { value: "off", label: t.newTask.settings.disabled },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.langRedecode}</span>
                <CustomSelect
                  value={request.lang_redecode}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.langRedecode}
                  onChange={(value) =>
                    onChange({ lang_redecode: value as TaskRequest["lang_redecode"] })
                  }
                  options={[
                    { value: "auto", label: t.newTask.settings.automatic },
                    { value: "on", label: t.newTask.settings.enabled },
                    { value: "off", label: t.newTask.settings.disabled },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.asrContext}</span>
                <CustomSelect
                  value={request.asr_context}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.asrContext}
                  onChange={(value) =>
                    onChange({ asr_context: value as TaskRequest["asr_context"] })
                  }
                  options={[
                    { value: "off", label: t.newTask.settings.contextOff },
                    { value: "terms", label: t.newTask.settings.contextTerms },
                    { value: "full", label: t.newTask.settings.contextFull },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.decodeBatch}</span>
                <CustomSelect
                  value={request.asr_decode_batch.toString()}
                  disabled={disabled}
                  ariaLabel={t.newTask.settings.decodeBatch}
                  onChange={(value) =>
                    onChange({
                      asr_decode_batch: value === "auto" ? "auto" : Number(value),
                    })
                  }
                  options={[
                    { value: "auto", label: t.newTask.settings.automatic },
                    { value: "1", label: "1" },
                    { value: "2", label: "2" },
                    { value: "4", label: "4" },
                    { value: "8", label: "8" },
                    { value: "16", label: "16" },
                  ]}
                />
              </div>
              <label className="field">
                <span>{t.newTask.settings.lengthScaleOverride}</span>
                <input
                  type="number"
                  min="0.6"
                  max="1.6"
                  step="0.05"
                  value={request.split_length_scale ?? ""}
                  placeholder={t.newTask.settings.followSharedSetting}
                  disabled={disabled}
                  onChange={(event) =>
                    onChange({
                      split_length_scale: event.target.value
                        ? Number(event.target.value)
                        : null,
                    })
                  }
                />
              </label>
              <SakugaCheck className="switch-row switch-row-compact" checked={request.word}
                disabled={disabled || request.stage !== "raw-srt"} onChecked={(word) => onChange({ word })}>
                <span>
                  <strong>{t.newTask.settings.wordTimestamps}</strong>
                  <small>{t.newTask.settings.wordTimestampsHint}</small>
                </span>
              </SakugaCheck>
            </>
          ) : (
            <>
              <div className="advanced-section-heading">
                <strong>{t.newTask.settings.advancedLlm}</strong>
                <small>{t.newTask.settings.advancedLlmHint}</small>
              </div>
              <label className="field field-wide">
                <span>{t.newTask.settings.modelOverrides}</span>
                <textarea
                  rows={3}
                  value={request.llm_model.join("\n")}
                  disabled={disabled || !translationSelected}
                  placeholder={t.newTask.settings.modelOverridesPlaceholder}
                  onChange={(event) =>
                    onChange({ llm_model: event.target.value.split(/\r?\n/) })
                  }
                />
                <small className="field-help field-with-help">
                  {t.newTask.settings.modelOverridesHint.replace(
                    "{count}",
                    String(
                      Object.keys(routing?.model_groups ?? {}).length +
                        (routing?.targets.length ?? 0),
                    ),
                  )}
                  {routing && <Hint label={language === "ja" ? "モデル完全 ID" : language === "en" ? "Model IDs" : "模型完整 ID"} hint={[
                    ...Object.keys(routing.model_groups), ...routing.targets.map((target) => target.id),
                  ].join(", ")} />}
                </small>
              </label>
              <div className="field">
                <span>{t.newTask.settings.llmMedia}</span>
                <CustomSelect
                  value={unifiedMedia ? request.llm_correction_media || request.llm_media : request.llm_media}
                  disabled={disabled || !translationSelected}
                  ariaLabel={t.newTask.settings.llmMedia}
                  onChange={(value) =>
                    onChange({ llm_media: value as TaskRequest["llm_media"], ...(unifiedMedia ? { llm_correction_media: "", llm_planning_media: "" } : {}) })
                  }
                  options={[
                    { value: "text", label: t.newTask.settings.mediaText },
                    { value: "audio", label: t.newTask.settings.mediaAudio },
                    { value: "video", label: t.newTask.settings.mediaVideo },
                  ]}
                />
              </div>
              {!unifiedMedia && (["correction", "planning"] as const).map((kind) => {
                const key = kind === "correction" ? "llm_correction_media" : "llm_planning_media";
                const label = kind === "correction"
                  ? t.newTask.settings.correctionMedia
                  : t.newTask.settings.planningMedia;
                return (
                  <div className="field" key={kind}>
                    <span>{label}</span>
                    <CustomSelect
                      value={request[key]}
                      disabled={disabled || !translationSelected}
                      ariaLabel={label}
                      onChange={(value) => onChange({ [key]: value })}
                      options={[
                        { value: "", label: t.newTask.settings.inheritMedia },
                        { value: "text", label: t.newTask.settings.mediaText },
                        { value: "audio", label: t.newTask.settings.mediaAudio },
                        { value: "video", label: t.newTask.settings.mediaVideo },
                      ]}
                    />
                  </div>
                );
              })}
              <div className="field">
                <span>{t.newTask.settings.retrieval}</span>
                {request.llm_retrieval==="local" && <small className="field-help">{language==="zh"?"本地发起联网搜索，搜索词可能发送至 Exa、Parallel、Nimble、Tavily。搜索失败默认暂停。":language==="ja"?"検索語が Exa、Parallel、Nimble、Tavily に送信される場合があります。通信失敗時は原則停止します。":"Search queries may go to Exa, Parallel, Nimble or Tavily. Search failures stop processing by default."}</small>}
                <CustomSelect
                  value={request.llm_retrieval}
                  disabled={disabled || !translationSelected}
                  ariaLabel={t.newTask.settings.retrieval}
                  onChange={(value) =>
                    onChange({ llm_retrieval: value as TaskRequest["llm_retrieval"] })
                  }
                  options={[
                    { value: "none", label: t.newTask.settings.retrievalNone },
                    { value: "local", label: t.newTask.settings.retrievalLocal },
                    { value: "native", label: t.newTask.settings.retrievalNative },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.difficulty}</span>
                <CustomSelect
                  value={request.llm_difficulty}
                  disabled={disabled || !translationSelected}
                  ariaLabel={t.newTask.settings.difficulty}
                  onChange={(value) =>
                    onChange({ llm_difficulty: value as TaskRequest["llm_difficulty"] })
                  }
                  options={[
                    { value: "quality", label: t.newTask.settings.quality },
                    { value: "intermediate", label: t.newTask.settings.intermediate },
                    { value: "efficiency", label: t.newTask.settings.efficiency },
                  ]}
                />
              </div>
              <div className="field">
                <span>{t.newTask.settings.continuity}</span>
                <CustomSelect
                  value={request.llm_continuity}
                  disabled={disabled || !translationSelected}
                  ariaLabel={t.newTask.settings.continuity}
                  onChange={(value) =>
                    onChange({ llm_continuity: value as TaskRequest["llm_continuity"] })
                  }
                  options={[
                    { value: "serial", label: t.newTask.settings.continuitySerial },
                    { value: "parallel", label: t.newTask.settings.continuityParallel },
                  ]}
                />
              </div>
              <label className="field">
                <span>{t.newTask.settings.parallelWindows}</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={request.llm_parallel_windows}
                  disabled={disabled || !translationSelected}
                  onChange={(event) =>
                    onChange({ llm_parallel_windows: Math.max(1, Number(event.target.value)) })
                  }
                />
              </label>
              <div className="field">
                <span>{t.newTask.settings.fastMode}</span>
                <CustomSelect
                  value={request.llm_fast}
                  disabled={disabled || !translationSelected}
                  ariaLabel={t.newTask.settings.fastMode}
                  onChange={(value) =>
                    onChange({ llm_fast: value as TaskRequest["llm_fast"] })
                  }
                  options={[
                    { value: "auto", label: t.newTask.settings.automatic },
                    { value: "on", label: t.newTask.settings.enabled },
                    { value: "off", label: t.newTask.settings.disabled },
                  ]}
                />
                {translationSelected &&
                hasResearchOverride &&
                request.llm_fast !== "off" ? (
                  <small className="field-help">
                    {t.newTask.settings.fastModeHint}
                  </small>
                ) : null}
              </div>
              <label className="field">
                <span>{t.newTask.settings.outputScale}</span>
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={request.llm_output_scale}
                  disabled={disabled || !translationSelected}
                  onChange={(event) =>
                    onChange({ llm_output_scale: Math.max(0.1, Number(event.target.value)) })
                  }
                />
              </label>
              <div className="field">
                <span>{t.newTask.settings.postprocessProfile}</span>
                <CustomSelect
                  value={request.postprocess_profile.toString()}
                  disabled={disabled || !translationSelected}
                  ariaLabel={t.newTask.settings.postprocessProfile}
                  onChange={(value) =>
                    onChange({
                      postprocess_profile: Number(value) as -1 | 0 | 1 | 2 | 3 | 4,
                    })
                  }
                  options={[
                    { value: "-1", label: t.newTask.settings.postprocessNone },
                    { value: "0", label: t.newTask.settings.postprocessAll },
                    { value: "1", label: t.newTask.settings.postprocessDuration },
                    { value: "2", label: t.newTask.settings.postprocessPunctuation },
                    { value: "3", label: t.newTask.settings.postprocessT2s },
                    { value: "4", label: t.newTask.settings.postprocessOverlap },
                  ]}
                />
              </div>
              <label className="field field-wide">
                <span>{t.newTask.settings.extraStyle}</span>
                <textarea
                  rows={3}
                  value={request.extra_style}
                  disabled={disabled || !translationSelected}
                  placeholder={t.newTask.settings.extraStylePlaceholder}
                  onChange={(event) => onChange({ extra_style: event.target.value })}
                />
              </label>
              <label className="field field-wide">
                <span>{t.newTask.settings.taskSummary}</span>
                <textarea
                  rows={2}
                  value={request.task_summary ?? ""}
                  disabled={disabled || !translationSelected}
                  placeholder={t.newTask.settings.taskSummaryPlaceholder}
                  onChange={(event) => onChange({ task_summary: event.target.value })}
                />
              </label>
              <label className="field">
                <span>{t.newTask.settings.namedStyle}</span>
                <SakugaText label={t.newTask.settings.namedStyle}
                  value={request.style ?? ""}
                  disabled={disabled || !translationSelected}
                  placeholder={t.newTask.settings.namedStylePlaceholder}
                  onChange={(event) => onChange({ style: event.target.value || null })}
                />
              </label>
              <div className="field">
                <span>{t.newTask.settings.styleMode}</span>
                <CustomSelect
                  value={request.style_mode ?? ""}
                  disabled={disabled || !translationSelected}
                  ariaLabel={t.newTask.settings.styleMode}
                  onChange={(value) =>
                    onChange({
                      style_mode: (value || null) as TaskRequest["style_mode"],
                    })
                  }
                  options={[
                    { value: "", label: t.newTask.settings.followCore },
                    { value: "none", label: t.newTask.settings.styleNone },
                    { value: "read", label: t.newTask.settings.styleRead },
                    { value: "update", label: t.newTask.settings.styleUpdate },
                  ]}
                />
              </div>
              {!batchMode ? <>
              <label className="field">
                <span>{t.newTask.settings.llmVideo}</span>
                <SakugaText label={t.newTask.settings.llmVideo}
                  value={request.llm_video ?? ""}
                  disabled={disabled || !translationSelected}
                  placeholder={t.newTask.settings.optionalPath}
                  onChange={(event) => onChange({ llm_video: event.target.value || null })}
                />
              </label>
              <label className="field field-wide">
                <span>{t.newTask.settings.refinedSrt}</span>
                <SakugaText label={t.newTask.settings.refinedSrt}
                  value={request.refined_srt ?? ""}
                  disabled={disabled || !translationSelected}
                  placeholder={t.newTask.settings.refinedSrtPlaceholder}
                  onChange={(event) => onChange({ refined_srt: event.target.value || null })}
                />
              </label>
              </> : null}
              <label className="field">
                <span>{t.newTask.settings.maxRetries}</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={request.max_retries_per_window}
                  disabled={disabled || !translationSelected}
                  onChange={(event) =>
                    onChange({ max_retries_per_window: Math.max(0, Number(event.target.value)) })
                  }
                />
              </label>
              <label className="field">
                <span>{t.newTask.settings.maxReplacements}</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={request.max_replacements_per_window}
                  disabled={disabled || !translationSelected}
                  onChange={(event) =>
                    onChange({
                      max_replacements_per_window: Math.max(0, Number(event.target.value)),
                    })
                  }
                />
              </label>
              <SakugaCheck className="switch-row switch-row-compact" checked={request.download_video_source}
                disabled={disabled || !translationSelected}
                onChecked={(checked) => onChange({ download_video_source: checked, ...(checked ? {} : { link_format: null }) })}>
                <span>
                  <strong>{t.newTask.settings.downloadVideo}</strong>
                  <small>{t.newTask.settings.downloadVideoHint}</small>
                </span>
              </SakugaCheck>
              <SakugaCheck className="switch-row switch-row-compact" checked={request.resume}
                disabled={disabled || !translationSelected} onChecked={(resume) => onChange({ resume })}>
                <span>
                  <strong>{t.newTask.settings.resume}</strong>
                  <small>{t.newTask.settings.resumeHint}</small>
                </span>
              </SakugaCheck>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
