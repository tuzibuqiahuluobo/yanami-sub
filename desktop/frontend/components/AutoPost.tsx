"use client";
import { useEffect, useState } from "react";
import { desktopApi } from "@/lib/bridge";
import type { AutoPlan } from "@/lib/studio";
import { filename, isVideo } from "@/lib/studio";
import type { BatchSnapshot, JobSnapshot } from "@/lib/types";
import { SakugaButton, SakugaCheck, SakugaText } from "./SakugaControls";
import { CustomSelect } from "./CustomSelect";
import {previewTools} from "./ToolShelf";
import { useStudio } from "./VideoStudio";
import { useLanguage } from "./LanguageProvider";

export type AfterTranslation = {
  verify: () => Promise<void>;
  follow: (snapshot: JobSnapshot | BatchSnapshot) => void;
};
export function useAutoPost(
  items: {
    input: string;
    stage: string;
    accept_flawed?: boolean;
    download_video_source?: boolean;
    llm_video?: string | null;
  }[],
  busy: boolean,
) {
  const q = useStudio(),
    { language } = useLanguage();
  const t = (zh: string, en: string, ja: string) =>
    language === "zh" ? zh : language === "ja" ? ja : en;
  const scope = JSON.stringify(
    items.map((x) => [x.input, x.stage, x.download_video_source, x.llm_video]),
  );
  const [armed, arm] = useState(""),
    [uid, login] = useState(""),
    [checking, check] = useState(false);
  const [category, tid] = useState(""),
    [tags, tag] = useState(""),
    [author, by] = useState(""),
    [source, url] = useState(""),
    [rights, setRights] = useState("");
  const [height, size] = useState("1080"),
    [custom, override] = useState<Record<string, string>>({});
  const [preferAss, setAss] = useState(false);
  const eligible = items.map(
    (x) =>
      !x.accept_flawed && (/^https?:/i.test(x.input)
        ? !!x.download_video_source && !x.llm_video
        : isVideo(x.input)) &&
      ["translated-srt", "final-srt"].includes(x.stage),
  );
  const [skipped, skip] = useState<number[]>([]);
  const [overrides, change] = useState<Record<number, Record<string, string>>>(
    {},
  );
  const allowed = previewTools && eligible.some(Boolean);
  const selected = eligible.map((yes, i) => yes && !skipped.includes(i));
  const enabled = allowed && armed === scope;
  function reset() {
    arm("");
    login("");
    override({});
    skip([]);
    change({});
  }
  useEffect(() => {
    reset();
  }, [scope]);
  async function refresh() {
    check(true);
    try {
      const result = await desktopApi.videoStudio("bili_status");
      login(result.login === "in" ? result.uid || "" : "");
    } catch {
      login("");
    } finally {
      check(false);
    }
  }
  const presets = [
    { label: t("保持原画幅", "Original size", "元サイズ"), value: "0" },
    { label: "1080p", value: "1080" },
    { label: "720p", value: "720" },
  ];
  const field = (label: string, value: string, change: (v: string) => void) => (
    <div className="field">
      <span>{label}</span>
      <SakugaText
        disabled={busy}
        label={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  );
  const plan: AutoPlan = {
    uid,
    preferAss, eligible: selected,
    inputs: items.map((i) => i.input),
    settings: items.map(({ input }, i) => ({
      title:
        overrides[i]?.title?.trim().slice(0, 80) ||
        (/^https?:/i.test(input) ? "" : filename(input))
          .replace(/\.[^.]+$/, "")
          .slice(0, 80),
      height: Number(custom[input] || height),
      author:
        (overrides[i]?.rights || rights) === "repost"
          ? overrides[i]?.author?.trim() || author
          : "",
      source:
        (overrides[i]?.rights || rights) === "repost"
          ? overrides[i]?.source?.trim() || source
          : "",
      rights: overrides[i]?.rights || rights,
      tags: overrides[i]?.tags?.trim() || tags,
      category: overrides[i]?.category?.trim() || category,
    })),
  };
  const invalid =
    enabled &&
    (!selected.some(Boolean) ||
      !uid ||
      checking ||
      selected.some((yes, i) => {
        if (!yes) return false;
        const item = plan.settings[i];
        const tags = (item.tags || "").split(/[,，]/);
        return (
          !item.rights ||
          !/^[1-9]\d{0,4}$/.test(item.category || "") ||
          Number(item.category) > 65535 ||
          tags.length > 12 ||
          tags.some((v) => !v.trim() || v.trim().length > 20) ||
          (item.rights === "repost" &&
            (!item.author?.trim() || !item.source?.trim()))
        );
      }) ||
      q?.busy);
  const after: AfterTranslation | undefined =
    enabled && q
      ? {
          async verify() {
            plan.stamps = (
              await desktopApi.videoStudio("source_stamps", {
                inputs: plan.inputs,
              })
            ).stamps;
            const result = await desktopApi.videoStudio("bili_status");
            if (
              invalid ||
              !plan.stamps ||
              selected.some(
                (yes, i) =>
                  yes && !/^https?:/i.test(plan.inputs[i]) && !plan.stamps?.[i],
              ) ||
              result.uid !== uid ||
              result.login !== "in"
            )
              throw new Error(
                t(
                  "请重新确认投稿账号和设置",
                  "Check posting account and settings",
                  "アカウントと投稿設定を再確認してください",
                ),
              );
          },
          follow(snapshot) {
            reset();
            void q.follow(plan, snapshot);
          },
        }
      : undefined;
  const panel = q?.autoActive ? (
    <div className="studio-review">
      <span>
        {t(
          "自动处理已开启，上传后仍需本人确认。",
          "Auto processing active. Submission needs your approval.",
          "自動処理中。投稿には確認が必要です。",
        )}
      </span>
      <SakugaButton variant="secondary" onClick={q.cancel}>
        {t(
          "停止后续压制和上传",
          "Stop encoding and uploads",
          "圧縮・アップロードを停止",
        )}
      </SakugaButton>
    </div>
  ) : q && allowed ? (
    <section className="studio-review">
      <SakugaCheck
        disabled={busy || q.busy}
        checked={enabled}
        onChecked={(v) => {
          reset();
          if (v) {
            arm(scope);
            void refresh();
          }
        }}
      >
        {t(
          "翻译后自动压制并上传至 B 站",
          "Encode and upload to Bilibili after translation",
          "翻訳後に圧縮し Bilibili にアップロード",
        )}
      </SakugaCheck>
      {enabled && <SakugaCheck className="checkbox-row" checked={preferAss} disabled={busy} onChecked={setAss}>
        {t("优先压制彩色 ASS，不可用时用 SRT", "Prefer ASS for burn-in, otherwise SRT", "ASS を優先して焼き込み、なければ SRT")}
      </SakugaCheck>}
      {enabled && (
        <>
          <strong>
            {uid
              ? "UID " + uid
              : t(
                  "请在工具 → B 站投稿助手扫码登录",
                  "Sign in under Tools → Bilibili assistant",
                  "ツール → Bilibili 投稿支援でログインしてください",
                )}{" "}
            · {selected.filter(Boolean).length}/{items.length} × H.264 / MP4
          </strong>
          <small>
            {t(
              "仅本次：烧录字幕并上传成片，使用文件名作标题。最后仍需逐条确认投稿。",
              "This run only: burn subtitles and upload using filenames as titles. Confirm each submission yourself.",
              "今回のみ字幕を焼き込みファイル名をタイトルにアップロード。投稿は個別に確認します。",
            )}
          </small>
          <SakugaButton
            compact
            variant="secondary"
            disabled={checking || busy}
            onClick={() => void refresh()}
          >
            {t("刷新登录状态", "Refresh sign-in", "ログイン状態を更新")}
          </SakugaButton>
          <div className="studio-grid">
            <CustomSelect
              ariaLabel={t("压制预设", "Preset", "プリセット")}
              disabled={busy}
              value={height}
              options={presets}
              onChange={size}
            />
            <CustomSelect
              ariaLabel={t("版权", "Rights", "権利")}
              disabled={busy}
              value={rights}
              options={[
                {
                  value: "",
                  label: t("确认版权", "Select rights", "権利を選択"),
                },
                {
                  value: "original",
                  label: t("自制", "Original", "オリジナル"),
                },
                {
                  value: "repost",
                  label: t("授权转载", "Authorized repost", "許諾済み転載"),
                },
              ]}
              onChange={setRights}
            />
            {field(
              t("分区 ID（数字）", "Category ID", "カテゴリ ID"),
              category,
              tid,
            )}
            {field(
              t(
                "标签（逗号分隔）",
                "Tags (comma-separated)",
                "タグ（カンマ区切り）",
              ),
              tags,
              tag,
            )}
            {rights === "repost" && (
              <>
                {field(t("原作者", "Author", "原作者"), author, by)}
                {field(t("来源", "Source", "出典"), source, url)}
              </>
            )}
          </div>
          {items.length >= 1 && (
            <details>
              <summary>
                {t(
                  "选择视频、标题、来源和画质",
                  "Choose videos, titles, sources and quality",
                  "動画・タイトル・出典・画質の選択",
                )}
              </summary>
              {items.map(
                ({ input }, i) =>
                  eligible[i] && (
                    <div className="field" key={i}>
                      <SakugaCheck
                        checked={selected[i]}
                        disabled={busy}
                        onChecked={(yes) =>
                          skip((old) =>
                            yes ? old.filter((n) => n !== i) : [...old, i],
                          )
                        }
                      >
                        {/^https?:/i.test(input) ? input : filename(input)}
                      </SakugaCheck>
                      {selected[i] && (
                        <CustomSelect
                          ariaLabel={t(
                            "本条版权",
                            "Video rights",
                            "動画の権利",
                          )}
                          disabled={busy}
                          value={overrides[i]?.rights || ""}
                          options={[
                            {
                              value: "",
                              label: t(
                                "沿用共享版权",
                                "Shared rights",
                                "共通の権利",
                              ),
                            },
                            {
                              value: "original",
                              label: t("自制", "Original", "オリジナル"),
                            },
                            {
                              value: "repost",
                              label: t(
                                "授权转载",
                                "Authorized repost",
                                "許諾済み転載",
                              ),
                            },
                          ]}
                          onChange={(v) =>
                            change((old) => ({
                              ...old,
                              [i]: { ...old[i], rights: v },
                            }))
                          }
                        />
                      )}
                      {selected[i] &&
                        [
                          ["category", t("分区", "Category", "カテゴリ")],
                          ["tags", t("标签", "Tags", "タグ")],
                          ["title", t("标题", "Title", "タイトル")],
                          ...((overrides[i]?.rights || rights) === "repost"
                            ? [
                                ["author", t("作者", "Author", "作者")],
                                ["source", t("来源", "Source", "出典")],
                              ]
                            : []),
                        ].map(([k, label]) => (
                          <div key={k}>
                            {field(
                              label +
                                " · " +
                                t(
                                  "留空用默认值",
                                  "Blank uses default",
                                  "空欄は既定値",
                                ),
                              overrides[i]?.[k] || "",
                              (v) =>
                                change((old) => ({
                                  ...old,
                                  [i]: { ...old[i], [k]: v },
                                })),
                            )}
                          </div>
                        ))}
                      <CustomSelect
                        disabled={busy}
                        ariaLabel={filename(input)}
                        options={[
                          {
                            value: "",
                            label: t("共享预设", "Shared preset", "共通設定"),
                          },
                          ...presets,
                        ]}
                        value={custom[input] || ""}
                        onChange={(v) => override({ ...custom, [input]: v })}
                      />
                    </div>
                  ),
              )}
            </details>
          )}
          {invalid && (
            <small role="status">
              {t(
                "请核实账号、版权、数字分区和标签后开始。",
                "Verify sign-in, rights, numeric category and tags.",
                "ログイン、権利、カテゴリ番号、タグをご確認ください。",
              )}
            </small>
          )}
        </>
      )}
    </section>
  ) : null;
  return previewTools ? { panel, after, invalid, reset } : {panel:null,after:undefined,invalid:false,reset};
}
