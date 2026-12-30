"use client";
import { interfaceLanguage, languageOptions } from "@/lib/translations";

import { presetLabel, policyLabel } from "../lib/routingLabels";

import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Github,
  Heart,
  Monitor,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { desktopApi } from "@/lib/bridge";
import { AgentConfigDialog } from "./AgentConfigDialog";
import { SakugaButton, SakugaCheck, SakugaRange } from "./SakugaControls";
import { agentNames, AgentInstallGuide } from "./AgentInstallGuide";

import {
  isStale,
  AUTOMATIC,
  readProcessingDevice,
  writeProcessingDevice,
  type ProcessingDevice,
} from "@/lib/processingDevice";
import { detectAvailableFonts } from "@/lib/fonts";
import { saveUi, uiValue } from "@/lib/preferences";
import type { AppState } from "@/lib/state";
import type {
  ApiProvider,
  KeyExportResult,
  LocalAgentStatus,
  RevealedApiKeys,
  RoutingUpdate,
  SharedSettings,
} from "@/lib/types";
import {
  DEFAULT_APPEARANCE,
  FONT_SCALE_LABELS,
  type AppearanceSettings,
  type FontScale,
  type ThemeMode,
} from "@/lib/useAppearance";
import { runInterfaceTransition } from "@/lib/viewTransition";

import { ApiKeyField } from "./ApiKeyField";
import { ConfigMigration } from "./ConfigMigration";
import { SoundSettings } from "./SoundSettings";
import { TaskLogBrowser } from "./TaskLogBrowser";
import { CustomSelect } from "./CustomSelect";
import { FieldHelp } from "./FieldHelp";
import { useLanguage } from "./LanguageProvider";
import { UpdateSection, type UpdateSectionProps } from "./UpdateSection";
import { useToast } from "./ToastProvider";


/** The update panel keeps its own props; this page only passes them through. */
interface SettingsProps extends UpdateSectionProps {
  state: AppState;
  focusTarget?: ApiProvider | "agents" | "routing" | "credentials" | null;
  focusSequence?: number;
  appearance: AppearanceSettings;
  onAppearanceChange: (changes: Partial<AppearanceSettings>) => void;
  onSaveKey: (
    provider: ApiProvider,
    value: string,
  ) => Promise<void>;
  onDeleteKey: (provider: ApiProvider) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<unknown>;
  onRevealKeys: () => Promise<RevealedApiKeys>;
  onExportKeys: () => Promise<KeyExportResult>;
  onSaveRouting: (values: RoutingUpdate) => Promise<void>;
  onConfigMigrated?: () => Promise<void>;
  onSaveProviderKey: (providerId: string, value: string) => Promise<void>;
  onDeleteProviderKey: (providerId: string) => Promise<void>;
  onProbeLocalAgents: () => Promise<LocalAgentStatus[]>;
  agentStatuses: LocalAgentStatus[] | null;
  onAgentPathsChanged: () => void;
  onSaveSharedSettings: (values: SharedSettings) => Promise<void>;
  onUseRawSubtitle: () => void;
  onRescanGpus: () => Promise<unknown>;
}

export function Settings({
  state,
  focusTarget,
  focusSequence,
  appearance: appearanceProp,
  onAppearanceChange,
  onSaveKey,
  onDeleteKey,
  onOpenExternalUrl,
  onRevealKeys,
  onExportKeys,
  onSaveRouting,
  onConfigMigrated,
  onSaveProviderKey,
  onDeleteProviderKey,
  onProbeLocalAgents,
  agentStatuses,
  onAgentPathsChanged,
  onSaveSharedSettings,
  onUseRawSubtitle,
  onRescanGpus,
  // Whatever is left is the update panel's, by construction: `SettingsProps`
  // adds its own props to `UpdateSectionProps` and this page reads none of them.
  ...update
}: SettingsProps) {
  const appearance = appearanceProp ?? DEFAULT_APPEARANCE;
  const { showSuccess } = useToast();
  const [docsOpen, setDocsOpen] = useState(false);
  const [logsError, setLogsError] = useState("");
  const [rememberLast, setRememberLast] = useState(() => uiValue("rememberLastSettings", true));
  const [routingCatalogOpen, setRoutingCatalogOpen] = useState(false);
  // Preferences are hydrated before this page can be reached, so the initial
  // read is already the durable one.
  const [closeWindowAction, setCloseWindowAction] = useState(
    () => uiValue<string>("closeWindowAction", "minimize")
  );
  // One global choice rather than a per-task control: the cards in a machine
  // do not change between tasks. It rides along with each request because that
  // is the only channel the backend has.
  const [device, setDevice] = useState<ProcessingDevice>(readProcessingDevice);
  const gpus = state.gpus;
  const deviceValue =
    device.device === "cpu"
      ? "cpu"
      : device.gpuIndex === null
        ? "auto"
        : String(device.gpuIndex);
  const deviceStale = isStale(device, gpus);
  const selectDevice = (value: string) => {
    const index = Number(value);
    const choice: ProcessingDevice =
      value === "cpu"
        ? { device: "cpu", gpuIndex: null, gpuName: "" }
        : value === "auto"
          ? AUTOMATIC
          : {
              device: "cuda",
              gpuIndex: index,
              gpuName:
                gpus?.devices.find((gpu) => gpu.index === index)?.name ?? "",
            };
    writeProcessingDevice(choice);
    setDevice(choice);
  };
  // Saved keys stay off screen until asked for; masked even then. The panel
  // exists so keys can leave this Windows account *before* a machine switch.
  // The shared knob lives in config.toml, so the panel only mirrors it; the
  // dropdown value is the string form of the stored number ("" = not set).
  const storedScale = state.sharedSettings.split_length_scale;
  const [lengthChoice, setLengthChoice] = useState(
    storedScale === null || storedScale === undefined ? "" : String(storedScale),
  );
  const [lengthError, setLengthError] = useState(false);
  useEffect(() => {
    setLengthChoice(
      storedScale === null || storedScale === undefined
        ? ""
        : String(storedScale),
    );
  }, [storedScale]);
  const [revealed, setRevealed] = useState<RevealedApiKeys | null>(null);
  const [showFullKeys, setShowFullKeys] = useState(false);
  const [revealBusy, setRevealBusy] = useState(false);
  const [revealError, setRevealError] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportResult, setExportResult] = useState<KeyExportResult | null>(null);
  const [exportError, setExportError] = useState(false);
  const routing = state.routing;
  const toRoutingDraft = (): RoutingUpdate => ({
    preset: routing.active_preset_id || "default",
    execution_policy: routing.execution_policy || routing.policies[0] || "",
    local_agent_timeout_seconds: routing.local_agent_timeout_seconds,
    local_agent_allow_unisolated_user_config:
      routing.local_agent_allow_unisolated_user_config,
    local_agent_service_tier: routing.local_agent_service_tier,
    local_agent_reasoning_effort: routing.local_agent_reasoning_effort,
    local_agent_max_parallel: routing.local_agent_max_parallel,
  });
  const [routingDraft, setRoutingDraft] = useState<RoutingUpdate>(toRoutingDraft);
  const [routingBusy, setRoutingBusy] = useState(false);
  const [routingError, setRoutingError] = useState("");
  const [agentProbeBusy, setAgentProbeBusy] = useState(false);
  const [agentPaths, setAgentPaths] = useState<Record<string, string>>({});
  const savedAgentPaths = useRef<Record<string, string>>({});
  const [agentPathBusy, setAgentPathBusy] = useState("");
  const [agentPathError, setAgentPathError] = useState<Record<string, string>>({});
  const codeBuddy = routing.unified_llm_media ?? false;
  const agentTiers = ["LOCAL_OPENCODE", "LOCAL_AGY", "LOCAL_CLAUDE", "LOCAL_CODEX", "LOCAL_DSH", codeBuddy ? "LOCAL_CODEBUDDY" : "LOCAL_WORKBUDDY"];
  useEffect(() => {
    void desktopApi.getAgentPaths().then((saved) => {
      const paths = Object.fromEntries(Object.entries(saved.paths).filter(([, path]) => path));
      savedAgentPaths.current = { ...savedAgentPaths.current, ...paths };
      setAgentPaths((current) => ({ ...current, ...paths }));
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!agentStatuses) return;
    setAgentPaths((current) => {
      const next = { ...current };
      for (const agent of agentStatuses) {
        if (!next[agent.provider_tier] && agent.detected_path) {
          next[agent.provider_tier] = agent.detected_path;
          savedAgentPaths.current[agent.provider_tier] = agent.detected_path;
        }
      }
      return next;
    });
  }, [agentStatuses]);
  useEffect(() => {
    if (!focusTarget) return;
    const id = focusTarget === "agents" ? "settings-agent-paths" :
      focusTarget === "routing" ? "settings-routing" : focusTarget === "credentials" ? "settings-credentials" : `api-key-${focusTarget}`;
    const frame = window.requestAnimationFrame(() => {
      const element = document.getElementById(id);
      for (let parent = element; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      const reduce = document.documentElement.dataset.motion === "off" ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      element?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
      element?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusTarget, focusSequence]);
  const saveAgentPath = async (tier: string, path: string) => {
    setAgentPathBusy(tier);
    setAgentPathError((current) => ({ ...current, [tier]: "" }));
    try {
      const saved = await desktopApi.setAgentPath(tier, path);
      savedAgentPaths.current[tier] = saved.path;
      setAgentPaths((current) => ({ ...current, [tier]: saved.path }));
      onAgentPathsChanged();
      showSuccess(t.toast.saved, `agent-path-saved-${tier}`);
    } catch (error) {
      setAgentPathError((current) => ({ ...current, [tier]: error instanceof Error ? error.message : t.settings.routing.dshPathFailed }));
    } finally {
      setAgentPathBusy("");
    }
  };
  const chooseAgentPath = async (tier: string, kind: "file" | "directory") => {
    setAgentPathBusy(tier);
    setAgentPathError((current) => ({ ...current, [tier]: "" }));
    try {
      const selected = await desktopApi.selectAgentPath(tier, kind);
      const path = selected.path;
      if (!selected.cancelled && path) {
        setAgentPaths((current) => ({ ...current, [tier]: path }));
      }
    } catch (error) {
      setAgentPathError((current) => ({ ...current, [tier]: error instanceof Error ? error.message : t.settings.routing.dshPathFailed }));
    } finally {
      setAgentPathBusy("");
    }
  };
  useEffect(() => {
    setRoutingDraft(toRoutingDraft());
  }, [routing]);
  const apiError = state.task.error?.code === "api_key_required";
  const { language, setLanguage, t } = useLanguage();
  const capability = {
    tone: state.capabilities.translation ? "success" : "neutral",
    title: state.capabilities.translation
      ? t.sidebar.translationReady
      : t.sidebar.localOnly,
  } as const;

  const fonts = useMemo(() => detectAvailableFonts(), []);
  const probeAgents = async () => {
    setAgentProbeBusy(true);
    setRoutingError("");
    try { await onProbeLocalAgents(); }
    catch (error) { setRoutingError(error instanceof Error ? error.message : t.settings.routing.probeFailed); }
    finally { setAgentProbeBusy(false); }
  };
  const fontOptions = useMemo(
    () => [
      { value: "", label: `HarmonyOS Sans · ${t.settings.appearance.defaultFont}` },
      ...fonts.map((f) => ({ value: f, label: f })),
    ],
    [fonts, t],
  );

  const scaleOptions = useMemo(
    () =>
      (Object.keys(FONT_SCALE_LABELS) as FontScale[]).map((key) => ({
        value: key,
        label: t.settings.fontScale[key],
      })),
    [t],
  );

  const themeOptions: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
    { value: "light", label: t.settings.theme.light, icon: Sun },
    { value: "dark", label: t.settings.theme.dark, icon: Moon },
    { value: "marisa", label: t.settings.theme.marisa, icon: Star },
    { value: "reimu", label: t.settings.theme.reimu, icon: Sparkles },
    { value: "yanami", label: t.settings.theme.yanami, icon: Heart },
    { value: "system", label: t.settings.theme.system, icon: Monitor },
  ];

  const selectTheme = (theme: ThemeMode) => {
    if (theme === appearance.theme) return;
    runInterfaceTransition(() => onAppearanceChange({ theme }));
  };

  const customProviders = routing.providers.filter((provider) => provider.key_env);

  return (
    <div className="page settings-page">
      <header className="page-header">
        <div>
          {/* <p className="page-kicker">{t.settings.kicker}</p> */}
          <h1>{t.settings.title}</h1>
          <p>{t.settings.description}</p>
        </div>
      </header>

      <section className="settings-section">
        <div className="settings-section-heading">
          <div>
            <h2>{language === "ja" ? "外観とサウンド" : language === "en" ? "Appearance and sounds" : "外观与音效"}</h2>
            <p>{t.settings.appearance.description}</p>
          </div>
        </div>

        <div className="appearance-grid">
          <div className="appearance-item appearance-item-vertical">
            <span className="appearance-label">{t.settings.appearance.theme}</span>
            <div className="theme-switcher">
              {themeOptions.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  data-theme-option={value}
                  aria-pressed={appearance.theme === value}
                  className={`theme-btn${appearance.theme === value ? " is-active" : ""}`}
                  onClick={() => selectTheme(value)}
                >
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="appearance-item">
            <span className="appearance-label">{t.settings.appearance.fontFamily}
              <small className="font-credit">HarmonyOS Sans © 2021 Huawei Device Co., Ltd.</small>
            </span>
            <CustomSelect
              value={appearance.fontFamily}
              ariaLabel={t.settings.appearance.fontFamily}
              onChange={(value) => onAppearanceChange({ fontFamily: value })}
              options={fontOptions}
            />
          </div>

          <div className="appearance-item">
            <span className="appearance-label">{t.settings.appearance.fontSize}</span>
            <CustomSelect
              value={appearance.fontScale}
              ariaLabel={t.settings.appearance.fontSize}
              onChange={(value) =>
                onAppearanceChange({ fontScale: value as FontScale })
              }
              options={scaleOptions}
            />
          </div>

          <div className="appearance-item">
            <span className="appearance-label">{t.settings.language.label}</span>
            <CustomSelect
              value={language}
              ariaLabel={t.settings.language.label}
              onChange={(value) => setLanguage(interfaceLanguage(value))}
              options={[...languageOptions]}
            />
          </div>

          <div className="appearance-item glass-opacity-item">
            <div className="glass-opacity-label">
              <FieldHelp label={t.settings.appearance.glassOpacity} hint={t.settings.appearance.glassOpacityHint} />
            </div>
            <div className="glass-opacity-control">
              <SakugaRange
                min={40}
                max={100}
                value={appearance.glassOpacity}
                onValue={(glassOpacity) => onAppearanceChange({ glassOpacity })}
                className="glass-opacity-slider"
                label={t.settings.appearance.glassOpacity}
              />
            </div>
          </div>

          <div className="appearance-item motion-preference-item">
            <div className="motion-preference-copy">
              <span className="appearance-label">{t.settings.appearance.animations}</span>
              <small>{t.settings.appearance.animationsHint}</small>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={appearance.animations}
              aria-label={t.settings.appearance.animations}
              className={`motion-toggle${appearance.animations ? " is-on" : ""}`}
              onClick={() => onAppearanceChange({ animations: !appearance.animations })}
            >
              <span aria-hidden="true" />
            </button>
          </div>
        </div>
        <SoundSettings />
      </section>

      <section className="settings-section">
        <div className="settings-section-heading">
          <div>
            <h2>{t.settings.device.title}</h2>
            <p>{t.settings.device.description}</p>
          </div>
          {/* Always reachable: a machine that had one card when the app
              started is exactly the one that needs a rescan after a second
              goes in. */}
          <button
            type="button"
            className="button button-secondary button-compact"
            onClick={() => void onRescanGpus()}
          >
            <RefreshCw size={14} />
            {t.settings.device.rescan}
          </button>
        </div>
        {gpus === undefined || gpus.state === "scanning" ? (
          <p className="device-note">{t.settings.device.scanning}</p>
        ) : gpus.devices.length > 1 ? (
          <div className="device-options">
            {[
              { value: "auto", label: t.settings.device.automatic },
              ...gpus.devices.map((gpu) => ({
                value: String(gpu.index),
                label: `GPU ${gpu.index}: ${gpu.name}`,
              })),
              { value: "cpu", label: t.settings.device.cpu },
            ].map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className={`device-btn${deviceValue === value ? " is-active" : ""}`}
                onClick={() => selectDevice(value)}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          // Nothing to choose between, so say what will be used rather than
          // offering a picker with one entry.
          <p className="device-single">
            {gpus.devices.length === 1
              ? `GPU 0: ${gpus.devices[0].name}`
              : t.settings.device.none}
          </p>
        )}
        {gpus?.devices.map(gpu => gpu.driver && <p key={gpu.index} className={parseInt(gpu.driver) < 580 ? "field-error" : "device-note"}>
          {gpu.name} · {gpu.driver} · {parseInt(gpu.driver) < 580
            ? (language === "ja" ? "CUDA 13 にはバージョン 580 以上のドライバーが必要です。ドライバーを更新するか、CPU を選択してください。" : language === "zh" ? "CUDA 13 需要 580+ 驱动，请升级或选择 CPU。" : "CUDA 13 requires 580+. Update the driver or use CPU.")
            : (language === "ja" ? "CUDA 13 ドライバーの要件を満たす" : language === "zh" ? "符合 CUDA 13 驱动版本要求" : "Meets CUDA 13 driver version requirement")}
        </p>)}
        {deviceStale ? (
          <p className="device-note">{t.settings.device.stale}</p>
        ) : null}
      </section>

      {apiError ? (
        <section className="settings-callout">
          <div className="callout-icon">
            <CircleHelp size={18} />
          </div>
          <div>
            <strong>{t.apiError.title}</strong>
            <p>{t.apiError.description}</p>
          </div>
          <button
            type="button"
            className="button button-secondary"
            onClick={onUseRawSubtitle}
          >
            <ArrowLeft size={14} />
            {t.apiError.rawSubtitleOnly}
          </button>
        </section>
      ) : null}

      <details className="settings-section settings-disclosure credentials-settings" id="settings-credentials" tabIndex={-1}>
        <summary className="settings-section-heading settings-disclosure-heading">
          <div><h2>{language === "ja" ? "API キーとネットワークサービス" : language === "en" ? "API keys and online services" : "API 密钥与联网服务"}</h2>
            <p>{language === "ja" ? "翻訳、ネットワーク検索、クラウドで変換された鍵を統合管理" : language === "en" ? "Translation, search and cloud transcription credentials" : "统一管理翻译、联网检索与云端转写的密钥"}</p></div>
          <span className="capability-chip is-neutral">{Object.values(state.settings.api_keys).filter((value) => value === "configured").length + customProviders.filter((provider) => provider.configured).length} / {Object.keys(state.settings.api_keys).length + customProviders.length} {language === "ja" ? "設定済み" : language === "en" ? "configured" : "已配置"}</span>
          <ChevronDown size={18} className="settings-disclosure-chevron" aria-hidden="true" />
        </summary>
        <div className="settings-disclosure-body">
        <div className="settings-section-heading">
          <div>
            <h2>{t.settings.translation.title}</h2>
            <p>{t.settings.translation.description}</p>
          </div>
          <span className={`capability-chip is-${capability.tone}`}>
            {capability.tone === "success" ? (
              <CheckCircle2 size={13} />
            ) : (
              <ShieldCheck size={13} />
            )}
            {capability.title}
          </span>
        </div>

        <div className="api-key-list">
          <ApiKeyField
            inputId="api-key-gemini_free"
            label={t.settings.translation.freeKeyLabel}
            description={t.settings.translation.geminiFree}
            placeholder={t.settings.translation.poolPlaceholder}
            status={state.settings.api_keys.gemini_free}
            onSave={(value) => onSaveKey("gemini_free", value)}
            onDelete={() => onDeleteKey("gemini_free")}
            guide={{
              url: "https://aistudio.google.com/app/apikey",
              ...t.settings.translation.guides.geminiFree,
            }}
            onOpenOfficial={onOpenExternalUrl}
          />
          <ApiKeyField
            inputId="api-key-gemini_paid"
            label={t.settings.translation.paidKeyLabel}
            description={t.settings.translation.geminiPaid}
            placeholder={t.settings.translation.poolPlaceholder}
            status={state.settings.api_keys.gemini_paid}
            onSave={(value) => onSaveKey("gemini_paid", value)}
            onDelete={() => onDeleteKey("gemini_paid")}
            guide={{
              url: "https://aistudio.google.com/app/apikey",
              ...t.settings.translation.guides.geminiPaid,
            }}
            onOpenOfficial={onOpenExternalUrl}
          />
          <ApiKeyField
            inputId="api-key-exa"
            label="Exa"
            description={t.settings.translation.exa}
            placeholder={t.settings.translation.poolPlaceholder}
            status={state.settings.api_keys.exa}
            onSave={(value) => onSaveKey("exa", value)}
            onDelete={() => onDeleteKey("exa")}
            guide={{
              url: "https://dashboard.exa.ai/api-keys",
              ...t.settings.translation.guides.exa,
            }}
            onOpenOfficial={onOpenExternalUrl}
          />
          <ApiKeyField
            inputId="api-key-tavily"
            label="Tavily"
            description={t.settings.translation.tavily}
            placeholder={t.settings.translation.poolPlaceholder}
            status={state.settings.api_keys.tavily}
            onSave={(value) => onSaveKey("tavily", value)}
            onDelete={() => onDeleteKey("tavily")}
            guide={{
              url: "https://app.tavily.com/home",
              ...t.settings.translation.guides.tavily,
            }}
            onOpenOfficial={onOpenExternalUrl}
          />
        </div>

        {customProviders.length ? <div className="custom-provider-keys">
          <h3>{language === "ja" ? "クラウド変換とカスタムサービス" : language === "en" ? "Cloud transcription and custom services" : "云端转写与自定义服务"}</h3>
          <p>{t.settings.routing.customProvidersHint}</p>
          <div className="api-key-list">{customProviders.map((provider) => <ApiKeyField
            key={provider.id} inputId={`api-key-${provider.id}`}
            label={provider.id}
            description={`${provider.kind} · ${provider.base_url || provider.key_env}`}
            placeholder={provider.key_env}
            status={provider.configured ? "configured" : "missing"}
            onSave={(value) => onSaveProviderKey(provider.id, value)}
            onDelete={() => onDeleteProviderKey(provider.id)}
          />)}</div>
        </div> : null}

        <div className="api-key-reveal">
          {revealed === null ? (
            <button
              type="button"
              className="button button-secondary button-compact"
              disabled={revealBusy}
              onClick={async () => {
                setRevealBusy(true);
                setRevealError(false);
                try {
                  setRevealed(await onRevealKeys());
                } catch {
                  setRevealError(true);
                } finally {
                  setRevealBusy(false);
                }
              }}
            >
              <Eye size={14} /> {t.settings.translation.reveal}
            </button>
          ) : (
            <>
              <div className="revealed-keys">
                {(["gemini_free", "gemini_paid", "exa", "tavily"] as const).map((provider) => {
                  const entries = revealed[provider] ?? [];
                  if (entries.length === 0) {
                    return null;
                  }
                  const labels = {
                    gemini_free: "Gemini Free",
                    gemini_paid: "Gemini Paid",
                    exa: "Exa",
                    tavily: "Tavily",
                  } as const;
                  return (
                    <div key={provider} className="revealed-provider">
                      <strong>{labels[provider]}</strong>
                      <ul>
                        {entries.map((entry, index) => (
                          <li key={`${provider}-${index}`}>
                            {entry.name ? <span>{entry.name}</span> : null}
                            <code>
                              {showFullKeys ? entry.key : entry.masked}
                            </code>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
                {(["gemini_free", "gemini_paid", "exa", "tavily"] as const).every(
                  (provider) => (revealed[provider] ?? []).length === 0,
                ) ? (
                  <p>{t.settings.translation.revealEmpty}</p>
                ) : null}
              </div>
              <div className="revealed-actions">
                <button
                  type="button"
                  className="button button-secondary button-compact"
                  onClick={() => setShowFullKeys((shown) => !shown)}
                >
                  {showFullKeys ? <EyeOff size={14} /> : <Eye size={14} />}
                  {showFullKeys
                    ? t.settings.translation.revealMask
                    : t.settings.translation.revealShowFull}
                </button>
                <button
                  type="button"
                  className="button button-secondary button-compact"
                  onClick={() => {
                    setRevealed(null);
                    setShowFullKeys(false);
                  }}
                >
                  {t.settings.translation.revealHide}
                </button>
              </div>
              <p className="revealed-note">{t.settings.translation.revealNote}</p>
            </>
          )}
          {revealError ? (
            <p className="revealed-error">{t.settings.translation.revealError}</p>
          ) : null}
          <div className="api-key-export">
            <button
              type="button"
              className="button button-secondary button-compact"
              disabled={exportBusy}
              onClick={async () => {
                setExportBusy(true);
                setExportError(false);
                setExportResult(null);
                try {
                  const result = await onExportKeys();
                  if (!result.cancelled) {
                    setExportResult(result);
                    if (result.count > 0 && result.path) {
                      showSuccess(
                        t.settings.translation.exported
                          .replace("{count}", String(result.count))
                          .replace("{path}", result.path),
                        "api-keys-exported",
                      );
                    }
                  }
                } catch {
                  setExportError(true);
                } finally {
                  setExportBusy(false);
                }
              }}
            >
              <Download size={14} />
              {exportBusy
                ? t.settings.translation.exporting
                : t.settings.translation.export}
            </button>
            <p>{t.settings.translation.exportHint}</p>
          </div>
          {exportResult ? (
            <p className="revealed-note">
              {exportResult.count > 0 && exportResult.path
                ? t.settings.translation.exported
                    .replace("{count}", String(exportResult.count))
                    .replace("{path}", exportResult.path)
                : t.settings.translation.exportEmpty}
            </p>
          ) : null}
          {exportError ? (
            <p className="revealed-error">{t.settings.translation.exportError}</p>
          ) : null}
        </div>
        </div>
      </details>

      <details className="settings-section routing-settings settings-disclosure" id="settings-routing" tabIndex={-1}>
        <summary className="settings-section-heading settings-disclosure-heading">
          <div>
            <h2>{t.settings.routing.title}</h2>
            <p>{t.settings.routing.description}</p>
          </div>
          <span className={`capability-chip is-${routing.local_agent_bound ? "success" : "neutral"}`}>
            {agentStatuses?.filter((agent) => agent.status === "ready").length ?? 0} {language === "ja" ? "CLI は準備完了です。" : language === "en" ? "CLI ready" : "个 CLI 就绪"}
          </span>
          <ChevronDown size={18} className="settings-disclosure-chevron" aria-hidden="true" />
        </summary>
        <div className="settings-disclosure-body">

        {routing.unified_llm_media ? <ConfigMigration onApplied={onConfigMigrated} /> : null}
        {routing.error ? (
          <p className="routing-error" role="alert">{routing.error}</p>
        ) : (
          <>
            <div className="routing-grid">
              <div className="field">
                <span>{t.settings.routing.preset}</span>
                <CustomSelect
                  value={routingDraft.preset}
                  ariaLabel={t.settings.routing.preset}
                  disabled={routingBusy}
                  onChange={(value) => setRoutingDraft((current) => ({ ...current, preset: value }))}
                  options={routing.presets.map((preset) => ({
                    value: preset.id,
                    label: presetLabel(preset.id, preset.name, language),
                  }))}
                />
              </div>
              <div className="field">
                <span>{t.settings.routing.policy}</span>
                <CustomSelect
                  value={routingDraft.execution_policy}
                  ariaLabel={t.settings.routing.policy}
                  disabled={routingBusy}
                  onChange={(value) => setRoutingDraft((current) => ({ ...current, execution_policy: value }))}
                  options={routing.policies.map((policy) => ({ value: policy, label: policyLabel(policy, language) }))}
                />
              </div>
              <div className="field">
                <span>{t.settings.routing.reasoning}</span>
                <CustomSelect
                  value={routingDraft.local_agent_reasoning_effort}
                  ariaLabel={t.settings.routing.reasoning}
                  disabled={routingBusy}
                  onChange={(value) => setRoutingDraft((current) => ({
                    ...current,
                    local_agent_reasoning_effort: value as RoutingUpdate["local_agent_reasoning_effort"],
                  }))}
                  options={["", "low", "medium", "high", "xhigh"].map((value) => ({
                    value,
                    label: value || t.settings.routing.followCell,
                  }))}
                />
              </div>
              <label className="field">
                <span>{t.settings.routing.timeout}</span>
                <input
                  type="number"
                  min={10}
                  step={10}
                  disabled={routingBusy}
                  value={routingDraft.local_agent_timeout_seconds}
                  onChange={(event) => setRoutingDraft((current) => ({
                    ...current,
                    local_agent_timeout_seconds: Math.max(10, Number(event.target.value) || 10),
                  }))}
                />
              </label>
              <label className="field">
                <span>{t.settings.routing.parallel}</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  disabled={routingBusy}
                  value={routingDraft.local_agent_max_parallel}
                  onChange={(event) => setRoutingDraft((current) => ({
                    ...current,
                    local_agent_max_parallel: Math.max(1, Number(event.target.value) || 1),
                  }))}
                />
              </label>
            </div>

            <SakugaCheck className="switch-row routing-isolation"
                checked={routingDraft.local_agent_allow_unisolated_user_config} disabled={routingBusy}
                onChecked={(checked) => setRoutingDraft((current) => ({
                  ...current,
                  local_agent_allow_unisolated_user_config: checked,
                }))}>
              <span>
                <strong>{t.settings.routing.unisolated}</strong>
                <small>{t.settings.routing.unisolatedHint}</small>
              </span>
            </SakugaCheck>

            <div className="routing-actions">
              <span>{t.settings.routing.configPath}: <code>{routing.config_path}</code></span>
              <SakugaButton
                compact
                disabled={routingBusy || !routingDraft.preset || !routingDraft.execution_policy}
                onClick={async done => {
                  setRoutingBusy(true);
                  setRoutingError("");
                  try {
                    await onSaveRouting(routingDraft);
                    done();
                    showSuccess(t.toast.saved, "routing-settings-saved");
                  } catch (error) {
                    setRoutingError(error instanceof Error ? error.message : t.settings.routing.saveFailed);
                  } finally {
                    setRoutingBusy(false);
                  }
                }}
              >
                {routingBusy ? t.settings.routing.saving : t.settings.routing.save}
              </SakugaButton>
            </div>
            {routingError ? <p className="routing-error" role="alert">{routingError}</p> : null}

            <div className={`routing-catalog${routingCatalogOpen ? " is-open" : ""}`}>
              <button
                type="button"
                className="routing-catalog-toggle"
                aria-expanded={routingCatalogOpen}
                aria-controls="routing-catalog-content"
                onClick={() => setRoutingCatalogOpen((open) => !open)}
              >
                <ChevronDown size={14} aria-hidden="true" />
                <span>{t.settings.routing.catalog.replace("{groups}", String(Object.keys(routing.model_groups).length)).replace("{targets}", String(routing.targets.length))}</span>
              </button>
              <div
                id="routing-catalog-content"
                className="routing-catalog-reveal"
                role="region"
                aria-hidden={!routingCatalogOpen}
              >
                <div className="routing-catalog-reveal-inner">
                  <div className="routing-catalog-columns">
                    <div>
                      <strong>{t.settings.routing.groups}</strong>
                      <ul>{Object.entries(routing.model_groups).map(([group, targets]) => <li key={group}><code>{group}</code><span>{targets.length}</span></li>)}</ul>
                    </div>
                    <div>
                      <strong>{t.settings.routing.targets}</strong>
                      <ul>{routing.targets.map((target) => <li key={target.id}><code>{target.id}</code><span>{target.provider_tier}</span></li>)}</ul>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="agent-diagnostics" id="settings-agent-paths" tabIndex={-1}>
              <div className="settings-section-heading compact">
                <div><h3>{language === "ja" ? "ローカル Agent" : language === "en" ? "Local Agents" : "本地 Agent"}</h3><p>{t.settings.routing.agentsHint}</p></div>
                <button type="button" className="button button-secondary button-compact" disabled={agentProbeBusy} onClick={() => void probeAgents()}><RefreshCw size={14} />{agentProbeBusy ? t.settings.routing.probing : t.settings.routing.probe}</button>
              </div>
              <div id="agent-path-list" className="agent-path-list">
              <p className="field-help" id="agent-path-selection-hint">{language === "ja" ? "サポートされている CLI ファイルを選択するか、ディレクトリをインストールした後に保存します。選択した CLI のみを確認し、他のディスクをスキャンしません。" : language === "en" ? "Select a supported CLI file or its installation folder, then save. Only your selected CLI is checked; no other drives are scanned." : "选择受支持的 CLI 文件或安装目录后保存。仅检查选定的 CLI，不扫描其他磁盘。"}</p>
              {agentStatuses?.some((agent) => agent.detected_path) ? <p className="field-help">{t.settings.routing.detectedPathHint}</p> : null}
              {agentTiers.map((tier) => <AgentConfigDialog name={agentNames[tier] ?? tier} key={tier}
              status={(() => { const agent = agentStatuses?.find((item) => item.provider_tier === tier); return agent ? <span className={`resource-label is-${agent.status === "ready" ? "ready" : agent.status === "missing" ? "neutral" : "failed"}`}>{agent.status === "ready" ? (language === "ja" ? "CLI の準備" : language === "en" ? "CLI ready" : "CLI 就绪") : t.settings.routing.agentStatus[agent.status]}</span> : <span className="field-help">{language === "ja" ? "未検出" : language === "en" ? "Not checked" : "未检测"}</span>; })()}
              detail={agentStatuses?.find((agent) => agent.provider_tier === tier)?.version}
              onDismiss={() => {
                setAgentPaths((current) => ({ ...current, [tier]: savedAgentPaths.current[tier] ?? "" }));
                if (tier === "LOCAL_CODEX") setRoutingDraft((current) => ({ ...current, local_agent_service_tier: routing.local_agent_service_tier }));
              }}><div className="agent-path-card">
                <AgentInstallGuide tier={tier} onInstalled={onProbeLocalAgents} />
                <label className="field">
                  <span>{language === "ja" ? "CLI インストールパス" : language === "en" ? "CLI installation path" : "CLI 安装路径"}</span>
                  <input
                    value={agentPaths[tier] ?? ""}
                    readOnly
                    aria-describedby="agent-path-selection-hint"
                    placeholder={language === "ja" ? "下のボタンをクリックして CLI ファイルまたはインストールディレクトリを選択します。" : language === "en" ? "Select a CLI file or installation folder below" : "点击下方按钮选择 CLI 文件或安装目录"}
                    spellCheck={false}
                    disabled={Boolean(agentPathBusy)}
                  />
                </label>
                <div className="agent-path-actions">
                  <button type="button" className="button button-secondary button-compact" aria-label={`${tier.replace(/^LOCAL_/, "")} ${language === "ja" ? "CLI ファイルを選択" : language === "en" ? "select CLI file" : "选择 CLI 文件"}`} disabled={Boolean(agentPathBusy)} onClick={() => void chooseAgentPath(tier, "file")}><FolderOpen size={14} aria-hidden="true" />{language === "ja" ? "CLI ファイルを選択" : language === "en" ? "Select CLI file" : "选择 CLI 文件"}</button>
                  <button type="button" className="button button-secondary button-compact" aria-label={`${tier.replace(/^LOCAL_/, "")} ${language === "ja" ? "インストールディレクトリを選択" : language === "en" ? "select folder" : "选择安装目录"}`} disabled={Boolean(agentPathBusy)} onClick={() => void chooseAgentPath(tier, "directory")}>{language === "ja" ? "インストールディレクトリを選択" : language === "en" ? "Select folder" : "选择安装目录"}</button>
                  <button type="button" className="button button-secondary button-compact" disabled={Boolean(agentPathBusy) || !agentPaths[tier]} onClick={() => void saveAgentPath(tier, agentPaths[tier] ?? "")}>{t.settings.routing.dshPathSave}</button>
                  <button type="button" className="button button-secondary button-compact" disabled={Boolean(agentPathBusy) || !agentPaths[tier]} onClick={() => void saveAgentPath(tier, "")}>{t.settings.routing.dshPathClear}</button>
                </div>
                {agentPathError[tier] ? <p className="routing-error" role="alert">{agentPathError[tier]}</p> : null}
                {tier === "LOCAL_CODEX" ? <div className="speaker-model-grid">              <div className="field">
                <span>{t.settings.routing.serviceTier}</span>
                <CustomSelect
                  value={routingDraft.local_agent_service_tier}
                  ariaLabel={t.settings.routing.serviceTier}
                  disabled={routingBusy}
                  onChange={(value) => setRoutingDraft((current) => ({
                    ...current,
                    local_agent_service_tier: value as RoutingUpdate["local_agent_service_tier"],
                  }))}
                  options={[
                    { value: "", label: t.settings.routing.followCore },
                    { value: "fast", label: "fast" },
                    { value: "flex", label: "flex" },
                  ]}
                />
              </div>
<button type="button" className="button button-secondary" disabled={routingBusy} onClick={async () => { setRoutingBusy(true); try { await onSaveRouting({ ...toRoutingDraft(), local_agent_service_tier: routingDraft.local_agent_service_tier }); showSuccess(t.toast.saved, "codex-service-saved"); } catch (error) { setAgentPathError((current) => ({ ...current, [tier]: String(error) })); } finally { setRoutingBusy(false); } }}>{language === "ja" ? "Codex オプションを保存" : language === "en" ? "Save Codex options" : "保存 Codex 选项"}</button></div> : null}
                <p className="field-help">{agentStatuses?.find((agent) => agent.provider_tier === tier)?.detail || (language === "ja" ? "保存後、CLI 検出を実行してください。検出は、ログオンの有効または十分な範囲を表すものではありません。" : language === "en" ? "Run CLI detection after saving. Detection does not verify login or quota." : "保存后请运行 CLI 检测；检测不代表登录有效或额度充足。")}</p>
                {tier === "LOCAL_CODEBUDDY" ? <button type="button" className="button button-secondary" onClick={() => void desktopApi.openCodeBuddyLogin().catch((error) => setAgentPathError((current) => ({ ...current, [tier]: String(error) })))}>{language === "ja" ? "CLI ログインを開く" : language === "en" ? "Open CLI sign-in" : "打开 CLI 登录"}</button> : null}
                {tier === "LOCAL_CODEX" ? <button type="button" className="button button-secondary" onClick={() => void desktopApi.openCodexLogin().catch((error) => setAgentPathError((current) => ({ ...current, [tier]: String(error) })))}>{language === "ja" ? "ログイン FineSub 専用 Codex" : language === "en" ? "Sign in to Codex for FineSub" : "登录 FineSub 专用 Codex"}</button> : null}
              </div></AgentConfigDialog>)}
              </div>
            </div>

          </>
        )}
        </div>
      </details>

      <UpdateSection {...update} />

      <section className="settings-section">
        <h2><FieldHelp label={language === "ja" ? "前回の設定を記憶" : language === "en" ? "Remember task options" : "记住上次使用的设置"}
          hint={language === "ja" ? "入力したファイル、タスクノート、資格情報、または操作を記憶しません。保存したオプションは、閉じてから復元または更新されなくなります。" : language === "en" ? "Input files, notes, credentials and confirmations are not remembered. Turning this off stops restoring and updating saved choices." : "不会记忆输入文件、任务备注、凭据或操作确认。关闭后不再恢复或更新已保存的选项。"} /></h2>
        <SakugaCheck className="switch-row" checked={rememberLast} onChecked={(checked) => {
          setRememberLast(checked);
          saveUi({ rememberLastSettings: checked });
        }}><span>{language === "ja" ? "次回の新規ジョブ、バッチ、およびナレッジベース操作では、最後のオプションに従います" : language === "en" ? "Restore options for new tasks, batches and knowledge workflows" : "下次新建任务、批处理与知识库操作时沿用上次选项"}</span></SakugaCheck>
      </section>

      <section className="settings-section">
        <div className="settings-section-heading">
          <div>
            <h2>{t.settings.confirmMemory.title}</h2>
            {/* <p>{t.settings.confirm-Memory.description}</p> */}
          </div>
        </div>
        <div className="confirm-memory-list">
          <div className="confirm-memory-row">
            <span className="confirm-memory-label">{t.settings.confirmMemory.closePanel}</span>
            <CustomSelect
              value={closeWindowAction}
              ariaLabel={t.settings.confirmMemory.closePanel}
              onChange={(value) => {
                const action = value || "minimize";
                saveUi({ closeWindowAction: action });
                setCloseWindowAction(action);
              }}
              options={[
                { value: "minimize", label: t.settings.confirmMemory.minimizeToTray },
                { value: "close", label: t.settings.confirmMemory.exitApp },
              ]}
            />
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-heading">
          <div>
            <h2>{t.settings.subtitleLength.title}</h2>
            <p>{t.settings.subtitleLength.description}</p>
          </div>
        </div>
        <div className="confirm-memory-list">
          <div className="confirm-memory-row">
            <span className="confirm-memory-label">
              {t.settings.subtitleLength.label}
            </span>
            <CustomSelect
              value={lengthChoice}
              onChange={async (value) => {
                const previous = lengthChoice;
                // Empty = not set: the key is removed from config.toml rather
                // than written as an explicit default, so a better default
                // still reaches this user later.
                const scale = value === "" ? null : Number(value);
                setLengthChoice(value);
                setLengthError(false);
                try {
                  await onSaveSharedSettings({ split_length_scale: scale });
                  showSuccess(t.toast.saved, "subtitle-length-saved");
                } catch {
                  setLengthChoice(previous);
                  setLengthError(true);
                }
              }}
              options={[
                { value: "0.8", label: t.settings.subtitleLength.shorter },
                { value: "", label: t.settings.subtitleLength.standard },
                { value: "1.3", label: t.settings.subtitleLength.longer },
              ]}
            />
          </div>
          <p className="settings-hint">
            {lengthError
              ? t.settings.subtitleLength.failed
              : `${t.settings.subtitleLength.savedTo}${
                  state.configPath ? `：${state.configPath}` : ""
                }`}
          </p>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-heading">
          <div>
            <h2>{t.settings.acknowledgment.title}</h2>
            <p>{t.settings.acknowledgment.description}</p>
          </div>
        </div>
        <div className="acknowledgment-content">
          <div className="acknowledgment-item">
            <Github size={16} />
            <div className="acknowledgment-info">
              <span className="acknowledgment-label">{t.settings.acknowledgment.github}</span>
              <a
                href="https://github.com/tuzibuqiahuluobo/yanami-sub"
                target="_blank"
                rel="noopener noreferrer"
                className="acknowledgment-link"
              >
                tuzibuqiahuluobo/yanami-sub
                <ExternalLink size={12} />
              </a>
            </div>
          </div>
          <div className="acknowledgment-item">
            <Heart size={16} />
            <div className="acknowledgment-info">
              <span className="acknowledgment-label">{t.settings.acknowledgment.author}</span>
              <div className="acknowledgment-authors">
                <span className="acknowledgment-value">caca2331</span>
                <span className="acknowledgment-value">tuzibuqiahuluobo</span>
                <span className="acknowledgment-value">回不去的星光</span>
              </div>
            </div>
          </div>
          <div className="acknowledgment-item">
            <BookOpen size={16} />
            <div className="acknowledgment-info">
              <span className="acknowledgment-label">{t.settings.acknowledgment.documentation}</span>
              <button
                type="button"
                className="acknowledgment-link"
                onClick={() => setDocsOpen(true)}
              >
                {t.settings.acknowledgment.viewDocs}
                <BookOpen size={12} />
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-section system-logs-section">
        <div className="settings-section-heading">
          <div>
            <h2>{t.settings.systemLogs.title}</h2>
            <p>{t.settings.systemLogs.description}</p>
          </div>
        </div>
        <code className="system-logs-path">
          {state.systemLogsPath || t.settings.systemLogs.unavailable}
        </code>
        <button
          type="button"
          className="button button-secondary"
          onClick={async () => {
            setLogsError("");
            try {
              await desktopApi.openInstallLogs();
            } catch (error) {
              setLogsError(error instanceof Error ? error.message : t.settings.systemLogs.openFailed);
            }
          }}
        >
          <FolderOpen size={14} />
          {t.settings.systemLogs.openLocation}
        </button>
        {logsError ? <p className="api-key-error" role="alert">{logsError}</p> : null}
      </section>

      <TaskLogBrowser tasksPath={state.storage.tasks} />
      {docsOpen ? (
        <div className="dialog-overlay" onClick={() => setDocsOpen(false)}>
          <article
            className="dialog-card docs-dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="docs-dialog-header">
              <div>
                <span className="eyebrow">Yanami Sub</span>
                <h3>{t.settings.acknowledgment.docs.title}</h3>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={t.settings.acknowledgment.docs.close}
                onClick={() => setDocsOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <p>{t.settings.acknowledgment.docs.intro}</p>
            <div className="docs-dialog-content">
              {t.settings.acknowledgment.docs.sections.map((section) => (
                <section key={section.title}>
                  <h4>{section.title}</h4>
                  <p>{section.body}</p>
                </section>
              ))}
            </div>
            <div className="dialog-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => setDocsOpen(false)}
              >
                {t.settings.acknowledgment.docs.close}
              </button>
            </div>
          </article>
        </div>
      ) : null}
    </div>
  );
}
