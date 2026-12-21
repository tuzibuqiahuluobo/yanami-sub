"use client";
import { useState } from "react";
import { Volume2 } from "lucide-react";
import { saveUi } from "@/lib/preferences";
import { playNotification, soundSettings, type SoundSettings as SoundPreferences } from "@/lib/notificationSound";
import { useLanguage } from "./LanguageProvider";
import { SakugaButton, SakugaRange, SakugaToggle } from "./SakugaControls";

export function SoundSettings() {
  const { language } = useLanguage();
  const en = language === "en";
  const [value, setValue] = useState(soundSettings);
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);
  const update = (patch: Partial<SoundPreferences>) => {
    const next = { ...value, ...patch };
    setValue(next);
    saveUi({ sound: next });
  };
  return (
    <section className="sound-settings" aria-labelledby="settings-sounds-title">
      <div className="sound-heading">
        <div>
          <h3 id="settings-sounds-title">{language === "ja" ? "プロンプト音" : en ? "Notification sound" : "提示音"}</h3>
          <p className="field-help">{language === "ja" ? "組み込み:you ron · デフォルト音量 50%、このアプリの音量のみを調整します。" : en ? "Built-in: you ピロリン · Default volume 50%. App volume only." : "内置：you ピロリン · 默认音量 50%，仅调整本应用音量。"}</p>
        </div>
        <SakugaToggle label={language === "ja" ? "アラームを有効にする" : en ? "Enable sounds" : "启用提示音"} checked={value.enabled} onChecked={(enabled) => update({ enabled })} />
      </div>
      <div className="sound-events">
        {(["task", "batch", "download"] as const).map((key) => {
          const label = language === "ja" ? { task: "タスク完了", batch: "一括処理完了", download: "ダウンロード準備完了" }[key] : en ? { task: "Task complete", batch: "Batch complete", download: "Download ready" }[key] : { task: "任务完成", batch: "批处理完成", download: "下载就绪" }[key];
          return (
            <div key={key} className={`sound-event${value.enabled ? "" : " is-disabled"}`}>
              <span>{label}</span>
              <SakugaToggle label={label} checked={value[key]} disabled={!value.enabled} onChecked={(checked) => update({ [key]: checked })} />
            </div>
          );
        })}
      </div>
      <div className="sound-volume-row">
        <div className="sound-volume-control">
          <div className="sound-volume-label">
            <label htmlFor="notification-volume">{language === "ja" ? "音量" : en ? "Volume" : "音量"}</label>
          </div>
          <SakugaRange id="notification-volume" className="sound-range" label={language === "ja" ? "音量" : en ? "Volume" : "音量"}
            min={0} max={100} value={value.volume} onValue={volume => setValue(current => ({ ...current, volume }))}
            onCommit={volume => update({ volume })} />
        </div>
        <SakugaButton variant="secondary" compact disabled={testing} busy={testing} onClick={async () => {
          setTesting(true);
          setError("");
          try {
            setError(await playNotification("task", true) ? "" : language === "ja" ? "再生に失敗しました。音量、音声デバイス、または再生許可を確認してください。" : en ? "No sound played. Check volume, audio device or playback permission." : "未能播放，请检查音量、音频设备或播放权限。");
          } finally {
            setTesting(false);
          }
        }}><Volume2 size={15} aria-hidden="true" />{language === "ja" ? "音声を試聴" : en ? "Test sound" : "试听音效"}</SakugaButton>
      </div>
      {error ? <p role="status" className="field-help">{error}</p> : null}
    </section>
  );
}
