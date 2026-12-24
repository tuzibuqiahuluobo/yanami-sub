"use client";
import { useState } from "react";
import { UploadCloud } from "lucide-react";
import { SakugaButton, SakugaText } from "./SakugaControls";
import { useLanguage } from "./LanguageProvider";
import type { PostRecord } from "@/lib/studio";

const size = (n: number) => (n / 1048576).toFixed(1) + " MiB";
export function UploadCenter({
  posts,
  uid,
  busy,
  act,
  problem,
}: {
  posts: PostRecord[];
  uid?: string;
  busy: boolean;
  act: (post: PostRecord, action: string, vid?: string) => void;
  problem: (s: string) => string;
}) {
  const { language } = useLanguage();
  const t = (zh: string, en: string, ja: string) =>
    language === "zh" ? zh : language === "ja" ? ja : en;
  const [tab, setTab] = useState(0),
    [limit, more] = useState(10),
    [confirm, ask] = useState(""),
    [ids, bind] = useState<Record<string, string>>({});
  const group = (p: PostRecord) =>
    p.posting === "uploading"
      ? 1
      : p.posting === "uploaded"
        ? 2
        : p.posting === "submitted"
          ? 3
          : 4;
  const labels = [
    t("全部", "All", "すべて"),
    t("上传中", "Transfers", "送信中"),
    t("待确认", "Confirm", "確認待ち"),
    t("已提交", "Submitted", "投稿済み"),
    t("需处理", "Needs action", "要対応"),
  ];
  const filtered = posts
    .filter((p) => !tab || tab === group(p))
    .sort(
      (a, b) =>
        Number(b.posting === "uploading") - Number(a.posting === "uploading"),
    );
  return (
    <section className="studio-review creator-settings transfer-center">
      <strong>
        <UploadCloud size={17} />{" "}
        {t("上传管理中心", "Upload manager", "アップロード管理")}
      </strong>
      <small>
        {t(
          "退出后已启动的上传继续。取消会丢弃断点，不删除成片。投稿必须逐条确认。",
          "Started transfers continue after exit. Cancel discards progress, not the video. Confirm each submission.",
          "終了後も転送は継続。中止すると進捗のみ破棄されます。投稿には個別の確認が必要です。",
        )}
      </small>
      <div className="studio-actions">
        {labels.map((label, i) => (
          <SakugaButton
            compact
            key={i}
            variant={i === tab ? undefined : "secondary"}
            onClick={() => {
              setTab(i);
              more(10);
              ask("");
            }}
          >
            {label} ·{" "}
            {i ? posts.filter((p) => group(p) === i).length : posts.length}
          </SakugaButton>
        ))}
      </div>
      {!filtered.length && (
        <small>{t("暂无记录", "No uploads here", "履歴なし")}</small>
      )}
      {filtered.slice(0, limit).map((p) => {
        const active = p.posting === "uploading",
          ready = p.posting === "ready",
          unknown = p.posting === "uncertain",
          wrong = uid !== p.uid;
        const speed =
          p.updated && Date.now() / 1000 - p.updated < 30 ? p.speed || 0 : 0;
        const remaining = Math.ceil(
          ((p.total || 0) - (p.sent || 0)) / Math.max(speed, 1),
        );
        const progress = p.total
          ? Math.min(
              active || ready ? 99 : 100,
              Math.floor(((p.sent || 0) * 100) / p.total),
            )
          : 0;
        const button = (
          label: string,
          action: string,
          disabled = false,
          double = false,
        ) => {
          const key = p.id + ":" + action;
          return (
            <SakugaButton
              compact
              variant="secondary"
              disabled={disabled}
              onClick={() => {
                if (double && confirm !== key) {
                  ask(key);
                  return;
                }
                ask("");
                act(p, action, ids[p.id]);
              }}
            >
              {double && confirm === key
                ? t("确认：", "Confirm: ", "確認：")
                : ""}
              {label}
            </SakugaButton>
          );
        };
        const state = active
          ? p.phase === "queued"
            ? t("排队中", "Queued", "待機中")
            : p.phase === "checking"
              ? t("校验成片", "Checking file", "ファイル確認中")
              : p.phase === "merging"
                ? t("服务器合并中", "Finalizing", "結合中")
                : labels[1]
          : unknown
            ? problem("uncertain")
            : ready
              ? p.issue === "paused"
                ? t("已暂停", "Paused", "一時停止中")
                : p.issue === "cancelled"
                  ? t("已取消", "Cancelled", "中止済み")
                  : p.issue
                    ? problem(p.issue)
                    : t("待上传", "Ready", "送信待ち")
              : p.posting === "uploaded"
                ? labels[2]
                : p.audit || labels[3];
        return (
          <article key={p.id} className="transfer-job">
            <div className="transfer-title">
              <strong>{p.title}</strong>
              <span>{state}</span>
            </div>
            <small>
              UID {p.uid} · {new Date(p.created * 1000).toLocaleString()}{" "}
              {p.bvid}
            </small>
            {!!p.total && (active || ready) && (
              <>
                <progress aria-label={p.title} max={100} value={progress} />
                <small>
                  {progress}% · {size(p.sent || 0)} / {size(p.total)}{" "}
                  {active &&
                    speed > 0 &&
                    remaining > 0 &&
                    " · " +
                      size(speed) +
                      "/s · " +
                      t("剩余", "ETA", "残り") +
                      " " +
                      Math.floor(remaining / 60) +
                      ":" +
                      String(remaining % 60).padStart(2, "0")}
                </small>
              </>
            )}
            {!!p.checked && (
              <small>
                {new Date(p.checked * 1000).toLocaleString()} {p.reason}
              </small>
            )}
            {unknown && (
              <SakugaText
                label={t(
                  "核对创作中心同名稿件的 BV 号",
                  "Verify matching video ID in Creator Center",
                  "同名の投稿の BV 番号を確認",
                )}
                placeholder="BV…"
                value={ids[p.id] || ""}
                onChange={(e) =>
                  bind({ ...ids, [p.id]: e.target.value.trim() })
                }
              />
            )}
            <div className="studio-actions">
              {active && p.phase !== "merging" && (
                <>
                  {button(t("暂停", "Pause", "一時停止"), "bili_pause")}
                  {button(
                    t("取消上传", "Cancel upload", "送信中止"),
                    "bili_stop",
                    false,
                    true,
                  )}
                </>
              )}
              {ready &&
                p.issue !== "expired" &&
                button(
                  p.issue === "merge"
                    ? t("重试合并", "Retry finalization", "結合を再試行")
                    : t("继续上传", "Resume", "送信再開"),
                  "bili_resume",
                  busy || wrong,
                )}
              {ready &&
                !!p.issue &&
                button(
                  t("从头上传", "Restart upload", "最初から送信"),
                  "bili_restart",
                  busy || wrong,
                  true,
                )}
              {(ready || p.posting === "uploaded") &&
                button(
                  t("查看与编辑", "Review & edit", "確認・編集"),
                  "bili_restore",
                  busy,
                )}
              {unknown &&
                button(
                  t("核对并关联稿件", "Verify and link", "確認して関連付け"),
                  "bili_bind",
                  busy || wrong || !/^BV[0-9a-zA-Z]{10}$/.test(ids[p.id] || ""),
                  true,
                )}
              {p.bvid &&
                button(
                  t("查询审核", "Check status", "審査状況を確認"),
                  "bili_audit",
                  busy || wrong,
                )}
              {!active &&
                !unknown &&
                button(
                  t("移除记录", "Remove record", "履歴削除"),
                  "bili_forget",
                  busy,
                  true,
                )}
            </div>
          </article>
        );
      })}
      {filtered.length > limit && (
        <SakugaButton
          variant="secondary"
          compact
          onClick={() => more(limit + 10)}
        >
          {t("更多", "More", "もっと見る")}
        </SakugaButton>
      )}
    </section>
  );
}
