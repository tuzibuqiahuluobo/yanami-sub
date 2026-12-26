"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Film,
  FolderOpen,
  PackageOpen,
  UploadCloud,
  ShieldCheck,
} from "lucide-react";
import {previewTools,useTools} from "./ToolShelf";
import { desktopApi } from "@/lib/bridge";
import type { BatchSnapshot, JobSnapshot } from "@/lib/types";
import type { AutoPlan, PostRecord } from "@/lib/studio";
import { nativeDropPaths } from "@/lib/fileDrop";
import {
  defaults,
  replacement,
  attemptUpdate,
  type Operation,
  exportSpec,
  filename,
  isVideo,
  newRow,
  optionsOf,
  predictedBytes,
  type Source,
  type Row,
  type Spec,
  type Mode,
  type StudioResult,
} from "@/lib/studio";
import { useLanguage } from "./LanguageProvider";
import { CustomSelect } from "./CustomSelect";
import { SakugaButton, SakugaCheck, SakugaText } from "./SakugaControls";
import { UploadCenter } from "./UploadCenter";
import { useToast } from "./ToastProvider";
import { Hint } from "./FieldHelp";

const api = (action: string, data?: object) =>
  desktopApi.videoStudio(action, data);
const err = (e: unknown) => (e instanceof Error ? e.message : "io");
const mb = (n: number) => (n / 1048576).toFixed(1) + " MiB";
const useCopy = () => {
  const { language } = useLanguage();
  return useCallback(
    (zh: string, en: string, ja: string) =>
      language === "ja" ? ja : language === "en" ? en : zh,
    [language],
  );
};
function useQueue(navigate: () => void) {
  const [pending, send] = useState("");
  const [rows, set] = useState<Row[]>([]);
  const [selected, select] = useState("");
  const [view, show] = useState<string>("shelf");
  const [issue,report]=useState({view:"",message:""});
  const warn=useCallback((message:string)=>report({view,message:message==="cancelled"?"":message}),[view]);
  const error=issue.view===view?issue.message:"";
  const [busy, lock] = useState(false);
  const active = useRef(false);
  const stop = useRef(false);
  const [autoActive, markAuto] = useState(false);
  const current = useRef("");
  const replacements = useRef(0);
  const row = rows.find((r) => r.key === selected) || rows[0];
  const patch = (key: string, change: Partial<Row>) =>
    set((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const autoUploads = useRef(new Set<string>());
  function edit(changes: Partial<Spec>, preset?: string) {
    if (!row || active.current) return;
    const changed = Object.keys(changes).some(
      (k) =>
        Object.hasOwn(defaults, k) ||
        ["subtitle", "second", "burn", "video"].includes(k),
    );
    patch(row.key, {
      ...(preset ? { preset } : {}),
      spec: { ...row.spec, ...changes },
      result:
        row.result.posting === "uploaded" &&
        Object.keys(changes).every((k) =>
          [
            "title",
            "source",
            "author",
            "rights",
            "tags",
            "category",
            "description",
          ].includes(k),
        )
          ? { ...row.result, dirty: true }
          : {},
      ...(changed
        ? {
            encoded: "",
            useEncoded: false,
            blockedOriginal: row.blockedOriginal || !!row.encoded,
          }
        : {}),
    });
  }
  async function probe(r: Row) {
    try {
      if (!r.spec.video) {
        if (r.spec.source && r.spec.subtitle) {
          const res = await api("match", r.spec);
          r.candidates = res.videos || [];
          // A nearby file is a suggestion, never evidence that it is this URL.
        }
        if (!r.spec.video) throw new Error("file");
      }
      r.info = await api("inspect", { video: r.spec.video });
      if (!r.spec.subtitle) {
        r.subs = (await api("match", { video: r.spec.video })).subs || [];
        if (r.subs.length === 1) {
          r.spec.subtitle = r.subs[0];
          r.spec.burn = !r.raw;
        }
      }
    } catch (e) {
      r.result = { status: "failed", error: err(e) };
    }
    return r;
  }
  async function run(fn: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    lock(true);
    warn("");
    stop.current = false;
    try {
      await fn();
    } catch (e) {
      warn(err(e));
    } finally {
      lock(false);
      active.current = false;
      current.current = "";
    }
  }
  function add(sources: Source[], mode?: Mode) {
    if (mode) {
      show(mode);
      navigate();
    }
    return run(async () => {
      const seen = new Set(rows.map((r) => r.key));
      let first = "";
      for (const source of sources) {
        if (stop.current) break;
        const r = newRow(source);
        if (!first) {
          first = r.key;
          select(first);
        }
        if (seen.has(r.key)) {
          const prior = rows.find((x) => x.key === r.key);
          if (prior && !prior.info.duration)
            patch(
              r.key,
              await probe({ ...prior, spec: { ...prior.spec }, result: {} }),
            );
          continue;
        }
        seen.add(r.key);
        const loaded = await probe(r);
        set((list) => [...list, loaded]);
      }
    });
  }
  function replace(path: string) {
    return run(async () => {
      const next = replacement(
        row,
        path,
        "replacement:" + ++replacements.current,
      );
      patch(row.key, await probe(next));
      select(next.key);
    });
  }
  async function processRows(
    action: Operation,
    targets: Row[],
    done: () => void,
    uid?: string,
  ) {
    let ok = true;
    for (const r of targets) {
      if (stop.current) break;
      if (uid && (r.raw || !r.spec.subtitle || !r.spec.burn)) {
        patch(r.key, { result: { status: "failed", error: "fallback" } });
        ok = false;
        continue;
      }
      if (!r.spec.video || !r.info.duration) {
        patch(
          r.key,
          attemptUpdate(action, { status: "failed", error: "file" }),
        );
        ok = false;
        continue;
      }
      try {
        async function verifySource() {
          const stamps = (
            await api("source_stamps", { inputs: [r.spec.video] })
          ).stamps;
          if (!r.stamp || stamps?.[0] !== r.stamp) throw new Error("changed");
        }
        if (uid) await verifySource();
        if (stop.current) break;
        let res = await api(action, exportSpec(r, action));
        current.current = res.id || "";
        if (stop.current) await api("cancel", { id: current.current });
        while (res.status === "running") {
          patch(r.key, { result: res, action });
          await new Promise((resolve) => setTimeout(resolve, 450));
          res = await api("status");
          if (res.id !== current.current) throw new Error("busy");
        }
        current.current = "";
        patch(r.key, attemptUpdate(action, res));
        if (res.status !== "done") ok = false;
        else if (uid && !stop.current && res.id) {
          const id = res.id;
          await verifySource();
          if (stop.current) break;
          try {
            await api("review", { id, confirm: true });
            await api("bili_stage", { id, confirm: true, uid });
            if (stop.current) break;
            send("bili_upload");
            patch(r.key, { result: { ...res, reviewed: true, owner: uid } });
            autoUploads.current.add(id);
            const uploaded = await api("bili_upload", {
              id,
              confirm: true,
              uid,
            });
            if (stop.current) await api("bili_pause", { id });
            patch(r.key, { result: { ...res, reviewed: true, ...uploaded } });
          } catch (e) {
            ok = false;
            warn(err(e));
            patch(r.key, {
              result: {
                ...res,
                owner: uid,
                error: err(e),
                reviewed: !!res.valid,
              },
            });
          } finally {
            send("");
          }
        }
      } catch (e) {
        ok = false;
        patch(
          r.key,
          attemptUpdate(action, { status: "failed", error: err(e) }),
        );
        if (current.current || err(e) === "busy") break;
      }
    }
    if (ok && !stop.current) done();
  }
  function submit(action: Operation, all: boolean, done: () => void) {
    return run(() => processRows(action, all ? rows : [row], done));
  }
  function follow(plan: AutoPlan, start: JobSnapshot | BatchSnapshot) {
    return run(async () => {
      autoUploads.current.clear();
      markAuto(true);
      try {
        const batch = "batch_id" in start;
        const id = batch ? start.batch_id : start.task_id || start.taskId;
        if (!id) throw new Error("changed");
        let state: JobSnapshot | BatchSnapshot = start;
        const seen = new Set<number>();
        while (!stop.current) {
          if (
            state.state === "running" &&
            !(
              "batch_id" in state &&
              state.items.some(
                (item) => item.state === "done" && !seen.has(item.index),
              )
            )
          ) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const next = batch
              ? await desktopApi.getBatchSnapshot()
              : await desktopApi.getTaskSnapshot();
            if (
              !next ||
              ("batch_id" in next
                ? next.batch_id
                : next.task_id || next.taskId) !== id
            )
              throw new Error("changed");
            state = next;
          }
          if (
            stop.current ||
            ["interrupted", "cancelled"].includes(state.state)
          )
            return;
          const targets: Row[] = [];
          const list =
            "batch_id" in state
              ? state.items
              : [
                  {
                    index: 0,
                    input: state.request?.input || plan.inputs[0],
                    outputs: state.outputs,
                    state: state.state === "completed" ? "done" : "failed",
                    correction_skipped: false,
                  },
                ];
          for (const item of list) {
            if (stop.current) return;
            const i = item.index;
            if (item.state !== "done" || seen.has(i)) continue;
            seen.add(i);
            if (
              item.outputs?.reviewReport || item.correction_skipped ||
              plan.eligible?.[i] === false ||
              item.input !== plan.inputs[i] ||
              item.state !== "done"
            )
              continue;
            const link = /^https?:/i.test(item.input);
            const input = link ? item.outputs?.downloadedVideo : item.input;
            if (!input || !isVideo(input)) {
              warn("file");
              continue;
            }
            const r = newRow({
              input,
              outputs: item.outputs,
              origin: "auto:" + id + ":" + i,
              raw: item.correction_skipped,
            });
            const title = r.spec.title;
            Object.assign(r.spec, plan.settings[i]);
            if (plan.preferAss && item.outputs?.finalAss) r.spec.subtitle = item.outputs.finalAss;
            if (!r.spec.title) r.spec.title = title;
            try {
              r.stamp =
                (link
                  ? (await api("source_stamps", { inputs: [input] }))
                      .stamps?.[0]
                  : plan.stamps?.[i]) || "";
            } catch (e) {
              warn(err(e));
              continue;
            }
            if (r.raw || !r.spec.subtitle || !r.stamp) continue;
            try {
              await probe(r);
            } catch (e) {
              warn(err(e));
              continue;
            }
            targets.push(r);
          }
          if (targets.length && !stop.current) {
            set((old) => [...targets, ...old]);
            select(targets[0].key);
            show("package");
            navigate();
            await processRows("prepare", targets, () => {}, plan.uid);
          }
          if (state.state !== "running") break;
        }
      } finally {
        markAuto(false);
      }
    });
  }
  return {
    follow,
    autoActive,
    pending,
    send,
    rows,
    row,
    select,
    set,
    show,
    view,
    patch,
    add,
    edit,
    replace,
    submit,
    run,
    busy,
    error,
    warn,
    cancel: () => {
      stop.current = true;
      if (autoActive)
        for (const id of autoUploads.current)
          void api("bili_pause", { id }).catch((e) => warn(err(e)));
      if (pending === "bili_upload")
        void api("bili_cancel").catch((e) => warn(err(e)));
      if (current.current)
        void api("cancel", { id: current.current }).catch((e) => warn(err(e)));
    },
  };
}
const Studio = createContext<ReturnType<typeof useQueue> | null>(null);
export function StudioProvider({
  navigate,
  children,
}: {
  navigate: () => void;
  children: ReactNode;
}) {
  const model = useQueue(navigate);
  const { showNotice } = useToast();
  const t = useCopy();
  const attempted = useRef(new Map<string, number>());
  useEffect(() => {
    let alive = true,
      checking = false;
    async function tick() {
      if (checking || model.busy) return;
      checking = true;
      try {
        const posts = (await api("bili_history")).posts || [];
        const last = (p: PostRecord) =>
          Math.max(p.checked || 0, attempted.current.get(p.id) || 0);
        const due = posts
          .filter(
            (p) =>
              p.posting === "submitted" &&
              p.bvid &&
              Date.now() / 1000 - last(p) >
                (p.auditCode === 0 || p.reason ? 86400 : 300),
          )
          .sort((a, b) => last(a) - last(b));
        if (!alive || !due.length) return;
        const status = await api("bili_status");
        const post = due.find((p) => p.uid === status.uid);
        if (!alive || !post || status.login !== "in") return;
        attempted.current.set(post.id, Date.now() / 1000);
        const result = await api("bili_audit", { id: post.id, uid: post.uid });
        if (alive && result.audit && result.audit !== post.audit)
          showNotice(
            t("审核状态", "Review status", "審査状況") +
              " · " +
              post.title +
              " · " +
              result.audit,
            "review-" + post.id,
          );
      } catch {
        /* No update on offline or busy. */
      } finally {
        checking = false;
      }
    }
    if(!previewTools)return;
    const timer = window.setInterval(tick, 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [model.busy, showNotice, t]);
  return <Studio.Provider value={model}>{children}</Studio.Provider>;
}
export function useStudio() {
  return useContext(Studio);
}
export function StudioLinks({ sources }: { sources: Source[] }) {
  const q = useStudio(),
    t = useCopy();
  const tools=useTools();
  if (!q || !sources.length || !tools?.installed.includes("encode")) return null;
  return (
    <div className="studio-actions">
      <SakugaButton
        compact
        variant="secondary"
        disabled={q.busy}
        onClick={() => void q.add(sources, "encode")}
      >
        <Film size={14} />
        {t("视频压制", "Encode video", "動画圧縮")}
      </SakugaButton>
      {previewTools&&<SakugaButton
        compact
        variant="secondary"
        disabled={q.busy}
        onClick={() => void q.add(sources, "package")}
      >
        <PackageOpen size={14} />
        {t("B 站投稿助手", "Bilibili assistant", "Bilibili 投稿支援")}
      </SakugaButton>}
    </div>
  );
}

export function VideoStudio({ mode }: { mode: Mode }) {
  const q = useStudio()!,
    t = useCopy();
  const { row: r, rows, edit, busy, warn } = q;
  const pack = mode === "package";
  const [encoders, available] = useState<string[]>([]);
  const preset = r?.preset || "default";
  const [remember, keep] = useState(() => {
    try {
      return localStorage.getItem("biliup-remember") === "yes";
    } catch {
      return false;
    }
  });
  const [bili, setBili] = useState<StudioResult>();
  const [history, historySet] = useState<PostRecord[]>([]);
  const [stale, staleSet] = useState(false);
  useEffect(() => {
    if (!pack) return;
    let alive = true;
    const poll = () =>
      void api("bili_history")
        .then((answer) => {
          if (alive) {
            const posts = answer.posts || [];
            historySet(posts);
            for (const post of posts) {
              if (
                !rows.some(
                  (x) =>
                    x.result.id === post.id && x.result.posting === "uploading",
                ) ||
                !["ready", "uploaded"].includes(post.posting)
              )
                continue;
              void api("bili_restore", { id: post.id })
                .then((result) => {
                  if (alive)
                    q.set((old) =>
                      old.map((x) =>
                        x.result.id === post.id &&
                        x.result.posting === "uploading"
                          ? { ...x, result }
                          : x,
                      ),
                    );
                })
                .catch(() => {
                  if (alive) staleSet(true);
                });
            }
            staleSet(!!answer.skipped);
          }
        })
        .catch(() => {
          if (alive) staleSet(true);
        });
    poll();
    const timer = window.setInterval(
      poll,
      history.some((p) => p.posting === "uploading") ? 2500 : 30000,
    );
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [pack, busy, rows, history.some((p) => p.posting === "uploading")]);
  const { pending, send } = q;
  const [approval, approve] = useState("");
  useEffect(() => {
    approve("");
  }, [r?.key, bili?.uid, pack]);
  const [checking, setChecking] = useState(false);
  const epoch = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++epoch.current;
    setChecking(true);
    try {
      const status = await api("bili_status");
      if (ticket === epoch.current) setBili(status);
    } catch (e) {
      if (ticket === epoch.current && err(e) !== "busy")
        setBili({ login: "unknown" });
    } finally {
      if (ticket === epoch.current) setChecking(false);
    }
  }, []);
  useEffect(() => {
    if (!pack || busy) return;
    void refresh();
    const check = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", check);
    const timer = window.setInterval(check, 300000);
    return () => {
      epoch.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [pack, busy, refresh]);
  const [custom, save] = useState<typeof defaults>();
  const [copied, copy] = useState("");
  useEffect(() => {
    let alive = true;
    void api("capabilities")
      .then((x) => {
        if (alive) available(x.encoders || []);
      })
      .catch((e) => {
        if (alive) warn(err(e));
      });
    try {
      const s = localStorage.getItem("yanami-encode-preset");
      if (s) save(optionsOf({ ...defaults, ...JSON.parse(s) }));
    } catch {
      /* No saved preset. */
    }
    return () => {
      alive = false;
    };
  }, [warn]);
  useEffect(() => {
    function receive(event: Event) {
      if (busy) return;
      const paths = nativeDropPaths(event);
      const inputs = paths.filter(isVideo);
      if (inputs.length) void q.add(inputs.map((input) => ({ input })));
      else if (r && /\.(srt|ass)$/i.test(paths[0]))
        edit({ subtitle: paths[0], burn: true });
      else warn("file");
    }
    window.addEventListener("finesub:file-drop", receive);
    return () => window.removeEventListener("finesub:file-drop", receive);
  }, [q]);
  useEffect(() => {
    copy("");
  }, [r?.key]);
  const errors: Record<string, string> = {
    offline: t(
      "请先扫码登录。",
      "Scan to sign in first.",
      "先にスキャンしてログインしてください。",
    ),
    unknown: t(
      "无法确认登录状态，请检查网络后刷新。",
      "Cannot verify sign-in. Check the connection and refresh.",
      "ログイン状態を確認できません。接続を確認して更新してください。",
    ),
    expired: t(
      "会话已失效，请从头上传",
      "Session expired. Restart upload.",
      "期限切れ。最初から送信してください。",
    ),
    merge: t(
      "合并未确认，分片已保留",
      "Finalization unconfirmed. Parts saved.",
      "結合未確認。分割データ保持中",
    ),
    duplicate: t(
      "请勿重复上传或投稿。",
      "Already processed. Do not resend.",
      "重複送信しないでください。",
    ),
    component: t(
      "请在投稿设置安装或修复 biliup，检查 GitHub 连接。",
      "Install or repair biliup in Posting. Check your GitHub connection.",
      "投稿設定から biliup をインストールし、GitHub 接続を確認してください。",
    ),
    vault: t(
      "无法访问加密登录信息，请清除后重新扫码。",
      "Cannot access saved session. Clear it and sign in again.",
      "保存情報を削除し再ログインしてください。",
    ),
    account: t(
      "请切回上传时使用的账号。",
      "Sign in with the original upload account.",
      "アップロード時のアカウントに戻してください。",
    ),
    scan: t(
      "扫码未完成，请检查网络并重新登录。",
      "Sign-in failed. Check your network and scan again.",
      "接続を確認し再スキャンしてください。",
    ),
    transfer: t(
      "上传未确认。请检查网络、账号和文件后重试。没有投稿。",
      "Upload unconfirmed. Check network, account and file. Nothing submitted.",
      "アップロード未確認。接続・アカウント・ファイルを確認してください。未投稿です。",
    ),
    postmeta: t(
      "请核对数字分区 ID、标题（1–80 字）、标签（1–12 个，每个最多 20 字）和版权。",
      "Check category ID, title (1–80), tags (1–12, max 20 chars each) and rights.",
      "カテゴリ ID、タイトル（1–80文字）、タグ（1–12個、各20文字以内）と権利を確認してください。",
    ),
    cancelled: t("已取消", "Cancelled", "キャンセル済み"),
    uncertain: t(
      "结果未知，请先去创作中心查稿。",
      "Check Creator Center before retrying.",
      "再送前に投稿状況を確認してください。",
    ),
    review: t(
      "请先核对投稿包。",
      "Review this package first.",
      "先に投稿内容を確認してください。",
    ),
    fallback: t(
      "成片不可用，请重新压制或明确选择原片。",
      "Re-encode or explicitly choose the original.",
      "再圧縮するか元動画を明示的に選んでください。",
    ),
    changed: t(
      "投稿包已变化，请重新打包并核对。",
      "Files changed. Rebuild and review the package.",
      "ファイルが変更されました。再作成して確認してください。",
    ),
    metadata: t(
      "请填写标题和版权类型；转载还需原作者与来源。修改后请重新打包。",
      "Enter title and rights. Reposts also require author and source. Export again after edits.",
      "タイトルと権利区分、転載の場合は原作者と出典も入力し、再作成してください。",
    ),
    browser: t(
      "无法打开浏览器，请手动访问 B 站创作中心。",
      "Open Bilibili Creator Center manually.",
      "ブラウザーで Bilibili の投稿画面を開いてください。",
    ),
    busy: t(
      "请等其他任务完成后重试。",
      "Wait for other jobs to finish.",
      "他の処理が終了してから再試行してください。",
    ),
    template: t(
      "请先保存模板。",
      "Save a template first.",
      "テンプレートを先に保存してください。",
    ),
    tools: t(
      "请到资源页安装 FFmpeg 和 ffprobe。",
      "Install FFmpeg and ffprobe in Resources.",
      "リソースから FFmpeg と ffprobe をインストールしてください。",
    ),
    desktop: t(
      "请在桌面版使用。",
      "Open the desktop app.",
      "デスクトップ版をご利用ください。",
    ),
    file: t(
      "请补选有效的本地视频或附件。",
      "Select a valid local video or attachment.",
      "有効なローカル動画または添付ファイルを選択してください。",
    ),
    invalid: t(
      "无法验证画面、音轨或时长。",
      "Could not verify video, audio or duration.",
      "映像・音声・長さを確認できません。",
    ),
    settings: t(
      "请检查参数和音轨。",
      "Check settings and audio track.",
      "設定と音声トラックを確認してください。",
    ),
    time: t(
      "请将起点设在视频时长内。",
      "Choose a time within the video.",
      "動画の範囲内で指定してください。",
    ),
    space: t(
      "输出磁盘空间不足。",
      "Not enough space on the output drive.",
      "出力先の空き容量が不足しています。",
    ),
    bitrate: t(
      "目标体积不适合当前时长，请调整。",
      "Adjust target size for this duration.",
      "長さに合わせて目標サイズを変更してください。",
    ),
    encode: t(
      "压制失败，请检查字幕或改用 CPU。",
      "Check captions or switch to CPU.",
      "字幕を確認するか CPU に変更してください。",
    ),
    subtitle: t(
      "请检查字幕文件（最大 32 MiB）。",
      "Check subtitle file (32 MiB max).",
      "字幕ファイルを確認してください（最大 32 MiB）。",
    ),
    folder: t(
      "请重新选择输出目录。",
      "Choose another output folder.",
      "出力先を選び直してください。",
    ),
  };
  const problem = (code: string) =>
    errors[code] ||
    t(
      "操作失败，请检查文件、权限和可用空间。",
      "Check files, permissions and disk space.",
      "ファイル、アクセス権と空き容量を確認してください。",
    );
  const titles = [
    t("视频压制", "Encode video", "動画圧縮"),
    t("B 站投稿助手", "Bilibili assistant", "Bilibili 投稿支援"),
  ];
  const caption = t("字幕", "Subtitles", "字幕"),
    folder = t("输出目录", "Output folder", "保存先");
  const choose = t("选择视频", "Choose video", "動画を選択");
  const go = async (op: () => Promise<unknown>) => {
    warn("");
    try {
      await op();
    } catch (e) {
      if (err(e) === "changed" && r?.result.id) {
        q.set((list) =>
          list.map((x) =>
            x.key === r.key && x.result.id === r.result.id
              ? {
                  ...x,
                  result: { status: "failed", error: "changed" },
                  encoded: "",
                  useEncoded: false,
                  blockedOriginal: true,
                }
              : x,
          ),
        );
      }
      warn(err(e));
    }
  };
  const s = r?.spec;
  const login = bili?.login;
  function historyAction(post: PostRecord, action: string, bvid?: string) {
    if (action === "bili_pause" || action === "bili_stop") {
      void api(action, { id: post.id }).catch((e) => warn(err(e)));
      return;
    }
    void q.run(async () => {
      if (action === "bili_resume" || action === "bili_restart") {
        await api("bili_restore", { id: post.id });
        const answer = await api(
          action === "bili_resume" ? "bili_upload" : action,
          { id: post.id, uid: bili?.uid, confirm: true },
        );
        q.set((old) =>
          old.map((x) =>
            x.result.id === post.id
              ? { ...x, result: { ...x.result, ...answer } }
              : x,
          ),
        );
        return;
      }
      const res = await api(action, {
        bvid,
        id: post.id,
        uid: bili?.uid,
        confirm: action === "bili_forget" || action === "bili_bind",
      });
      approve("");

      if (action === "bili_forget") {
        q.set((list) => list.filter((x) => x.result.id !== post.id));
      } else if (action === "bili_restore" && res.video && res.path) {
        const input = res.path + "/" + res.video;
        const restored = newRow({ input, origin: post.id });
        Object.assign(restored.spec, res.draft);
        restored.action = "package";
        restored.result = res;
        q.set((list) => [
          restored,
          ...list.filter((x) => x.result.id !== post.id),
        ]);
        q.select(restored.key);
      }
    });
  }
  const [installed, markInstalled] = useState(false);
  const loginLabel =
    login === "in"
      ? t("已登录", "Signed in", "ログイン済み")
      : login === "unknown"
        ? t("无法确认登录", "Sign-in unknown", "確認できません")
        : !login && checking
          ? t("检查中…", "Checking…", "確認中…")
          : t("未登录", "Signed out", "未ログイン");
  const loginRow = (
    <div className="creator-login">
      <strong role="status" data-state={login || "unknown"}>
        {loginLabel}
        {bili?.uid && " · UID " + bili.uid}
      </strong>
      <SakugaButton
        compact
        variant="secondary"
        disabled={busy || checking}
        onClick={() => {
          if (["login", "unknown", "offline"].includes(q.error)) warn("");
          void refresh();
        }}
      >
        {checking
          ? t("检查中…", "Checking…", "確認中…")
          : t("刷新登录状态", "Refresh sign-in", "ログイン状態を更新")}
      </SakugaButton>
    </div>
  );
  const operate = (action: string) =>
    void q.run(() =>
      go(async () => {
        const id = r?.result.id;
        if (
          action === "bili_publish" &&
          (!approval || approval !== r?.result.ticket)
        )
          return;
        send(action);
        approve("");
        try {
          const answer = await api(action, {
            remember,
            fields: action === "bili_edit" ? s : undefined,
            id,
            uid: bili?.uid,
            ticket: r?.result.ticket,
            confirm: action === "bili_upload" || action === "bili_publish",
          });
          if (action === "bili_install") markInstalled(true);
          else if (action === "bili_login" || action === "bili_logout")
            setBili(answer);
          else
            q.set((list) =>
              list.map((x) =>
                x.key === r.key && x.result.id === id
                  ? {
                      ...x,
                      result: {
                        ...x.result,
                        dirty: false,
                        error: undefined,
                        ...answer,
                      },
                    }
                  : x,
              ),
            );
        } finally {
          send("");
        }
      }),
    );
  const waiting =
    pending === "bili_upload"
      ? t(
          "正在上传视频，请勿退出…",
          "Uploading video. Keep the app open…",
          "アップロード中。終了しないでください…",
        )
      : pending === "bili_publish"
        ? t("正在提交审核…", "Submitting for review…", "投稿中…")
        : pending === "bili_install" ? t("校验并安装 biliup…","Verifying and installing biliup…","biliup を検証・インストール中…")
        : pending === "bili_login"
          ? t(
              "请在新窗口用哔哩哔哩客户端扫码…",
              "Scan the new window with the Bilibili app…",
              "新しい画面を Bilibili アプリでスキャン…",
            )
          : t("处理中…", "Working…", "処理中…");
  const secondary = (label: string, fn: () => void, disabled = false) => (
    <SakugaButton compact variant="secondary" disabled={disabled} onClick={fn}>
      {label}
    </SakugaButton>
  );
  const select = (
    label: string,
    value: string | number,
    options: (string | number | [string, string])[],
    change: (v: string) => void,
  ) => (
    <div className="field">
      <span>{label}</span>
      <CustomSelect
        ariaLabel={label}
        disabled={busy}
        value={String(value)}
        options={options.map((v) =>
          Array.isArray(v)
            ? { value: v[0], label: v[1] }
            : { value: String(v), label: String(v) },
        )}
        onChange={change}
      />
    </div>
  );
  const number = (key: keyof Spec, label: string, min: number, max: number) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        disabled={busy}
        value={String(s[key])}
        onChange={(e) => edit({ [key]: Number(e.target.value) })}
      />
    </label>
  );
  const result = (item: Row) => {
    const x = item.result;
    if (x.status === "running")
      return (
        (x.step === "package" ? t("打包中 ", "Packaging ", "保存中 ") : "") +
        Math.floor(x.progress || 0) +
        "%"
      );
    if (x.status === "failed") return problem(x.error || "");
    if (x.posting === "uploaded")
      return t(
        "已上传，待本人投稿",
        "Uploaded, awaiting your confirmation",
        "アップロード済み・投稿待ち",
      );
    if (x.posting === "submitted")
      return (
        t("已提交审核", "Submitted for review", "審査に提出済み") +
        " " +
        (x.bvid || "")
      );
    if (x.posting === "uncertain") return problem("uncertain");
    if (x.status === "cancelled")
      return t("已取消", "Cancelled", "キャンセル済み");
    if (x.status === "done")
      return item.action === "package" || item.action === "prepare"
        ? x.reviewed
          ? t("已核对，未上传", "Reviewed, not uploaded", "確認済み・未送信")
          : t(
              "待核对，未上传",
              "Review required, not uploaded",
              "要確認・未送信",
            )
        : item.action === "preview"
          ? t("试压完成", "Sample ready", "試し出力完了")
          : t("压制完成", "Encoded", "圧縮完了");
    return "";
  };
  const original = t("保持原样", "Original", "元のまま");
  const running = rows.find((item) => item.result.status === "running");
  return (
    <section
      className="primary-panel studio"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="studio-head">
        <h2>
          {pack ? <PackageOpen size={19} /> : <Film size={19} />}
          {titles[Number(pack)]}
        </h2>
        <Hint
          label={titles[Number(pack)]}
          hint={t(
            "仅在本机生成文件，不覆盖原片，也不自动上传。",
            "Local files only. No overwriting or automatic upload.",
            "ローカル処理のみ。上書きや自動送信はしません。",
          )}
        />
      </div>
      {pack&&<p className="field-help">{t("① 安装或复用 biliup 并扫码登录 → ② 添加视频、核对标题与分区 → ③ 生成并检查投稿包 → ④ 上传后由你确认发布。","Sign in with biliup → Add videos and check details → Review the package → Upload and confirm publication yourself.","biliup でログイン → 動画と投稿情報を確認 → パッケージを確認 → アップロード後、本人が公開を確定。")}</p>}
      <div className="studio-drop">
        <UploadCloud size={23} />
        <span>
          {t(
            "拖入本地视频，可一次添加多个",
            "Drop one or more local videos",
            "動画をドロップ（複数可）",
          )}
        </span>
        {secondary(
          choose,
          () =>
            void go(async () => {
              const { paths } = await desktopApi.selectBatchFiles();
              if (paths.length) await q.add(paths.map((input) => ({ input })));
            }),
          busy,
        )}
      </div>
      {pack && (
        <section className="studio-review creator-settings">
          <strong className="studio-line">
            <ShieldCheck size={17} />
            {t("投稿设置", "Posting", "投稿設定")} · biliup{" "}
          </strong>
          {loginRow}
          <SakugaCheck
            checked={remember}
            disabled={busy}
            onChecked={(v) => {
              keep(v);
              try {
                localStorage.setItem("biliup-remember", v ? "yes" : "no");
              } catch {}
            }}
          >
            {t(
              "在此电脑记住登录",
              "Remember sign-in on this PC",
              "この PC でログインを保持",
            )}
          </SakugaCheck>
          <small>
            {t(
              "下次扫码生效。默认仅本次有效；记住登录会用当前 Windows 账号加密保存。退出会清除本地登录。",
              "Applies on next scan. Session only by default. Saved sessions use Windows account encryption. Sign out to clear.",
              "次回スキャンから適用。既定は今回のみ。保存時は Windows アカウントで暗号化。ログアウトで削除。",
            )}
          </small>
          <div className="studio-actions">
            {secondary(installed?t("biliup 已就绪","biliup ready","biliup 準備完了"):t("安装 / 复用 biliup（自选目录）","Install / reuse biliup (choose folder)","biliup 導入・再利用（保存先を選択）"),()=>operate("bili_install"),busy||checking||installed)}
            {secondary(
              t("扫码登录", "QR sign-in", "QR ログイン"),
              () => operate("bili_login"),
              busy || checking,
            )}
            {secondary(
              t("退出并清除登录", "Clear sign-in", "ログアウト・削除"),
              () => operate("bili_logout"),
              busy || checking,
            )}
            {secondary(
              t("打开创作中心", "Creator Center", "投稿管理"),
              () => void go(() => api("creator")),
              busy,
            )}
          </div>
          <small>
            {t(
              "上传不会公开发布。请逐条检查成片和资料，再本人确认投稿。记录在此电脑加密保存。",
              "Uploading does not publish. Review each video and confirm separately. Records are encrypted locally.",
              "アップロードだけでは公開されません。動画ごとに確認・投稿してください。履歴は暗号化して保存します。",
            )}
          </small>
          {pending && (
            <div role="status">
              {waiting}{" "}
              {["bili_upload", "bili_install", "bili_login"].includes(pending) &&
                secondary(t("取消", "Cancel", "キャンセル"), () =>
                  q.autoActive ? q.cancel() : void go(() => api("bili_cancel")),
                )}
            </div>
          )}
        </section>
      )}
      {pack && stale && <small role="alert">{problem("vault")}</small>}
      {pack && (
        <UploadCenter
          posts={history}
          busy={busy || checking}
          uid={bili?.uid}
          act={historyAction}
          problem={problem}
        />
      )}
      {q.error && <p role="alert">{problem(q.error)}</p>}
      {running && (
        <progress
          aria-label={filename(running.spec.video)}
          max={100}
          value={running.result.progress || 0}
        />
      )}
      {r && (
        <>
          <div className="studio-queue">
            {rows.map((item, i) => (
              <button
                type="button"
                key={item.key}
                aria-pressed={r === item}
                onClick={() => q.select(item.key)}
              >
                <b>{i + 1}</b>
                <span>
                  {filename(item.spec.video) || item.spec.title || choose}
                </span>
                <small>{result(item)}</small>
              </button>
            ))}
          </div>
          <div className="studio-line">
            <code>{s.video || choose}</code>
            {secondary(
              t("更换", "Replace", "変更"),
              () =>
                void go(async () => {
                  const { path } = await desktopApi.selectInputFile();
                  if (path) await q.replace(path);
                }),
              busy,
            )}
            {secondary(
              t("移除", "Remove", "削除"),
              () => q.set(rows.filter((x) => x !== r)),
              busy,
            )}
          </div>
          {r.candidates.length > 0 &&
            select(choose, s.video, [["", choose], ...r.candidates], (v) => {
              if (v) void q.replace(v);
            })}
          {r.info.duration && (
            <div className="studio-readout">
              {r.info.width} × {r.info.height} · {r.info.duration.toFixed(1)} s
              · {mb(r.info.bytes || 0)}
              {!pack && <strong> → ≈ {mb(predictedBytes(s, r.info))}</strong>}
            </div>
          )}
          <div className="studio-line">
            <span>
              {caption} · {filename(s.subtitle) || "—"}
            </span>
            {secondary(
              t("选择字幕", "Choose subtitles", "字幕を選択"),
              () =>
                void go(async () => {
                  const { path } = await desktopApi.selectSubtitleFile();
                  if (path) edit({ subtitle: path, burn: true });
                }),
              busy,
            )}
            {s.subtitle &&
              secondary(
                t("清除", "Clear", "解除"),
                () => edit({ subtitle: "", burn: false }),
                busy,
              )}
          </div>
          {r.subs.length > 1 &&
            select(caption, s.subtitle, [["", "—"], ...r.subs], (v) =>
              edit({ subtitle: v, burn: !!v }),
            )}
          {r.raw && (
            <small>
              {t(
                "该任务只有原文字幕，请核对后使用。",
                "Only raw subtitles were generated. Review before use.",
                "原文字幕のみです。使用前に確認してください。",
              )}
            </small>
          )}

          {pack ? (
            <>
              <SakugaCheck
                checked={s.burn}
                disabled={busy || !s.subtitle}
                onChecked={(burn) => edit({ burn })}
              >
                {t(
                  "压制并打包时烧录字幕",
                  "Burn subtitles when encoding & packaging",
                  "圧縮して保存する際に字幕を焼き込む",
                )}
              </SakugaCheck>
              <div className="studio-note">
                <span>
                  {r.blockedOriginal
                    ? problem("fallback")
                    : r.useEncoded && r.encoded
                      ? t("打包成片", "Encoded video", "圧縮済み動画")
                      : t(
                          "打包原片（字幕单独保存）",
                          "Original video with separate subtitles",
                          "元動画と字幕を別々に保存",
                        )}{" "}
                  {!r.blockedOriginal &&
                    " · " + filename(exportSpec(r, "package").video)}
                </span>
                {r.blockedOriginal &&
                  secondary(
                    t("确认改用原片", "Use original instead", "元動画に変更"),
                    () =>
                      q.patch(r.key, {
                        blockedOriginal: false,
                        useEncoded: false,
                        result: {},
                      }),
                    busy,
                  )}
                {r.encoded &&
                  secondary(
                    r.useEncoded
                      ? t("改用原片", "Use original", "元動画を使用")
                      : t("改用成片", "Use encoded", "圧縮済みを使用"),
                    () =>
                      q.patch(r.key, {
                        useEncoded: !r.useEncoded,
                        blockedOriginal: false,
                        result: {},
                      }),
                    busy,
                  )}
                {rows.length > 1 &&
                  rows.every((x) => x.encoded) &&
                  secondary(
                    t(
                      "全部改用已压制成片",
                      "Use all encoded videos",
                      "すべて圧縮済みに変更",
                    ),
                    () =>
                      q.set(
                        rows.map((x) => ({
                          ...x,
                          useEncoded: true,
                          blockedOriginal: false,
                          result: {},
                        })),
                      ),
                    busy,
                  )}
              </div>
              <div className="studio-grid">
                {select(
                  t(
                    "版权类型（请本人核实）",
                    "Rights (verify yourself)",
                    "権利区分（要確認）",
                  ),
                  s.rights,
                  [
                    ["", t("尚未确认", "Unconfirmed", "未確認")],
                    ["original", t("自制", "Original", "オリジナル")],
                    [
                      "repost",
                      t(
                        "转载（请填写原作者和来源）",
                        "Repost (credit the source)",
                        "転載（原作者と出典を入力）",
                      ),
                    ],
                  ],
                  (rights) => edit({ rights }),
                )}
                {(
                  [
                    ["title", t("标题", "Title", "タイトル")],
                    ["source", t("原视频链接", "Source URL", "元動画の URL")],
                    ["author", t("原作者", "Original creator", "原作者")],
                    [
                      "category",
                      t(
                        "分区 ID（数字）",
                        "Category ID (number)",
                        "カテゴリ ID（数字）",
                      ),
                    ],
                    ["tags", t("标签", "Tags", "タグ")],
                    ["description", t("简介", "Description", "説明")],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className="field">
                    <span>
                      {label}{" "}
                      {secondary(
                        copied === key
                          ? t("已复制", "Copied", "コピー済み")
                          : t("复制", "Copy", "コピー"),
                        () =>
                          void go(async () => {
                            await navigator.clipboard.writeText(s[key]);
                            copy(key);
                          }),
                        !s[key],
                      )}
                    </span>
                    {key === "description" ? (
                      <textarea
                        aria-label={label}
                        disabled={busy}
                        value={s[key]}
                        onChange={(e) => {
                          copy("");
                          edit({ description: e.target.value });
                        }}
                      />
                    ) : (
                      <SakugaText
                        label={label}
                        maxLength={key === "title" ? 200 : 4096}
                        disabled={busy}
                        value={s[key]}
                        onChange={(e) => {
                          copy("");
                          edit({ [key]: e.target.value });
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="studio-line">
                <SakugaCheck
                  checked={s.capture}
                  disabled={busy}
                  onChecked={(capture) => edit({ capture })}
                >
                  {t("截帧作封面", "Capture cover", "サムネイルを抽出")}
                </SakugaCheck>
                {s.capture ? (
                  number(
                    "start",
                    t("截帧位置（秒）", "Frame time (s)", "位置（秒）"),
                    0,
                    86400,
                  )
                ) : (
                  <>
                    <span>{filename(s.cover)}</span>
                    {secondary(
                      t("选择封面", "Choose cover", "画像を選択"),
                      () =>
                        void go(async () => {
                          const { path } = await api("cover");
                          if (path) edit({ cover: path });
                        }),
                      busy,
                    )}
                    {s.cover &&
                      secondary(
                        t("清除", "Clear", "解除"),
                        () => edit({ cover: "" }),
                        busy,
                      )}
                  </>
                )}
              </div>

              <div className="studio-actions">
                {secondary(
                  t(
                    "从 submission.json 恢复文案",
                    "Load text from submission.json",
                    "submission.json から文章を復元",
                  ),
                  () =>
                    void go(async () => {
                      const { draft } = await api("load_draft");
                      if (draft) edit({ ...draft, rights: "" });
                    }),
                  busy,
                )}
                {secondary(
                  t("保存简介模板", "Save template", "テンプレートを保存"),
                  () =>
                    void go(async () =>
                      localStorage.setItem(
                        "studio-template",
                        JSON.stringify({
                          category: s.category,
                          description: s.description,
                          tags: s.tags,
                        }),
                      ),
                    ),
                  busy,
                )}
                {secondary(
                  t("套用模板", "Use template", "適用"),
                  () =>
                    void go(async () => {
                      const saved = JSON.parse(
                        localStorage.getItem("studio-template") || "null",
                      );
                      if (!saved) throw new Error("template");
                      edit({
                        category: saved.category,
                        tags: saved.tags,
                        description: saved.description,
                      });
                    }),
                  busy,
                )}
              </div>
            </>
          ) : (
            <>
              <div className="studio-grid">
                {select(
                  t("预设", "Preset", "プリセット"),
                  preset,
                  [
                    ["default", original],
                    [
                      "bili",
                      t("B 站通用 · MP4", "Bilibili · MP4", "Bilibili · MP4"),
                    ],
                    ["target", t("指定体积", "Target size", "目標サイズ")],
                    ...(custom
                      ? [
                          [
                            "custom",
                            t("我的预设", "My preset", "マイ設定"),
                          ] as [string, string],
                        ]
                      : []),
                  ],
                  (v) => {
                    edit(
                      v === "custom"
                        ? custom!
                        : v === "bili"
                          ? { ...defaults, height: 1080 }
                          : v === "target"
                            ? { ...defaults, target: 100 }
                            : defaults,
                      v,
                    );
                  },
                )}
                {select(
                  t("编码器", "Encoder", "エンコーダー"),
                  s.encoder,
                  encoders,
                  (v) => edit({ encoder: v }),
                )}
                {s.target !== 0 || preset === "target"
                  ? number(
                      "target",
                      t("目标大小 (MiB)", "Target (MiB)", "目標 (MiB)"),
                      1,
                      102400,
                    )
                  : number(
                      "quality",
                      t(
                        "质量（越小越清晰）",
                        "Quality (lower is better)",
                        "品質（低いほど高画質）",
                      ),
                      12,
                      40,
                    )}
                {number(
                  "start",
                  t("试压起点（秒）", "Sample start (s)", "試し出力開始（秒）"),
                  0,
                  86400,
                )}
              </div>
              <SakugaCheck
                checked={s.burn}
                disabled={busy || !s.subtitle}
                onChecked={(burn) => edit({ burn })}
              >
                {t(
                  "将字幕烧录到画面",
                  "Burn subtitles into video",
                  "字幕を焼き込む",
                )}
              </SakugaCheck>
              <details>
                <summary>
                  {t(
                    "视频、音轨与字幕样式",
                    "Video, audio and subtitle style",
                    "映像・音声・字幕スタイル",
                  )}
                </summary>
                <div className="studio-grid">
                  {select(
                    t("封装", "Container", "コンテナ"),
                    s.container,
                    ["mp4", "mkv"],
                    (container) => edit({ container }),
                  )}
                  {select(
                    t("最大高度", "Max height", "最大の高さ"),
                    s.height,
                    [["0", original], 720, 1080, 1440, 2160],
                    (v) => edit({ height: +v }),
                  )}
                  {select(
                    t("帧率", "Frame rate", "フレームレート"),
                    s.fps,
                    [["0", original], 24, 25, 30, 50, 60],
                    (v) => edit({ fps: +v }),
                  )}
                  {s.encoder.startsWith("lib") &&
                    select(
                      t("速度", "Speed", "速度"),
                      s.speed,
                      [
                        ["fast", t("快速", "Fast", "高速")],
                        ["medium", t("均衡", "Balanced", "標準")],
                        ["slow", t("慢速", "Slow", "低速")],
                      ],
                      (speed) => edit({ speed }),
                    )}
                  {!!r.info.audio &&
                    select(
                      t("音轨", "Audio track", "音声トラック"),
                      s.audio,
                      Array.from(
                        { length: r.info.audio },
                        (_, i): [string, string] => [String(i), String(i + 1)],
                      ),
                      (v) => edit({ audio: +v }),
                    )}
                  {!!r.info.audio &&
                    select(
                      "AAC · kbps",
                      s.kbps,
                      [96, 128, 192, 256, 320],
                      (v) => edit({ kbps: +v }),
                    )}
                  {!!r.info.audio &&
                    number(
                      "volume",
                      t("音量（%）", "Volume (%)", "音量（%）"),
                      0,
                      300,
                    )}
                  {s.burn && (
                    <div className="field">
                      <span>
                        {t("第二字幕轨", "Second subtitle track", "第2字幕")} ·{" "}
                        {filename(s.second) || "—"}
                      </span>
                      {secondary(
                        s.second
                          ? t(
                              "移除第二轨",
                              "Remove second track",
                              "第2字幕を削除",
                            )
                          : t(
                              "添加双语字幕",
                              "Add bilingual track",
                              "二言語字幕を追加",
                            ),
                        () =>
                          void go(async () => {
                            if (s.second) {
                              edit({ second: "" });
                              return;
                            }
                            const { path } =
                              await desktopApi.selectSubtitleFile();
                            if (path) edit({ second: path });
                          }),
                        busy,
                      )}
                    </div>
                  )}
                  {s.burn && /\.srt$/i.test(s.second) && (
                    <>
                      {number(
                        "secondSize",
                        t("第二轨字号", "Second font size", "第2字幕サイズ"),
                        8,
                        72,
                      )}
                      {select(
                        t("第二轨位置", "Second position", "第2字幕位置"),
                        s.secondPosition,
                        [
                          ["8", t("顶部", "Top", "上")],
                          ["5", t("居中", "Middle", "中央")],
                          ["2", t("底部", "Bottom", "下")],
                        ],
                        (v) => edit({ secondPosition: +v }),
                      )}
                    </>
                  )}
                  {s.burn &&
                    (/\.ass$/i.test(s.subtitle) ? (
                      <small>
                        {t(
                          "沿用 ASS 内嵌样式",
                          "Preserve ASS styles",
                          "ASS のスタイルを使用",
                        )}
                      </small>
                    ) : (
                      <>
                        {select(
                          t("字体", "Font", "フォント"),
                          s.font,
                          ["Microsoft YaHei", "Arial", "Yu Gothic", "SimHei"],
                          (font) => edit({ font }),
                        )}
                        {number(
                          "size",
                          t("字号", "Font size", "サイズ"),
                          8,
                          72,
                        )}
                        {number(
                          "outline",
                          t("描边", "Outline", "縁取り"),
                          0,
                          8,
                        )}
                        {number("margin", t("边距", "Margin", "余白"), 0, 120)}
                        {select(
                          t("位置", "Position", "位置"),
                          s.position,
                          [
                            ["2", t("底部", "Bottom", "下")],
                            ["5", t("居中", "Middle", "中央")],
                            ["8", t("顶部", "Top", "上")],
                          ],
                          (v) => edit({ position: +v }),
                        )}
                      </>
                    ))}
                </div>
                <div className="studio-actions">
                  {secondary(
                    t("保存为我的预设", "Save as my preset", "マイ設定に保存"),
                    () =>
                      void go(async () => {
                        const opts = optionsOf(s);
                        localStorage.setItem(
                          "yanami-encode-preset",
                          JSON.stringify(opts),
                        );
                        save(opts);
                        q.patch(r.key, { preset: "custom" });
                      }),
                    busy,
                  )}
                  {rows.length > 1 &&
                    secondary(
                      t(
                        "编码参数应用到全部",
                        "Apply encoding to all",
                        "全件に設定を適用",
                      ),
                      () =>
                        q.set(
                          rows.map((x) => ({
                            ...x,
                            result: {},
                            preset: r.preset,
                            blockedOriginal: x.blockedOriginal || !!x.encoded,
                            encoded: "",
                            useEncoded: false,
                            spec: { ...x.spec, ...optionsOf(s) },
                          })),
                        ),
                      busy,
                    )}
                </div>
              </details>
            </>
          )}

          <div className="studio-line">
            <code>
              {s.directory ||
                t(
                  "默认保存到视频旁",
                  "Next to the video",
                  "動画と同じフォルダー",
                )}
            </code>
            {secondary(
              folder,
              () =>
                void go(async () => {
                  const { path } = await api("folder");
                  if (path) edit({ directory: path });
                }),
              busy,
            )}
            {s.directory &&
              rows.length > 1 &&
              secondary(
                t("共用目录", "Use folder for all", "全件に適用"),
                () =>
                  q.set(
                    rows.map((x) => ({
                      ...x,
                      result: {},
                      spec: { ...x.spec, directory: s.directory },
                    })),
                  ),
                busy,
              )}
            {s.directory &&
              secondary(
                t("恢复默认", "Reset", "リセット"),
                () => edit({ directory: "" }),
                busy,
              )}
          </div>
          {r.result.path && (
            <div className="studio-line">
              <code>{r.result.path}</code>
              {secondary(
                t("打开结果", "Open result", "結果を開く"),
                () =>
                  void go(() => api("open", { id: r.result.id, play: true })),
              )}
              {previewTools && r.action === "encode" &&
                secondary(titles[1], () => q.show("package"), busy)}
            </div>
          )}
          {pack &&
            r.result.video &&
            r.result.path &&
            r.result.status === "done" && (
              <section className="studio-review" key={r.result.id}>
                <strong>{result(r)}</strong>
                {r.result.error && (
                  <small role="alert">{problem(r.result.error)}</small>
                )}
                <span>
                  {r.action === "prepare"
                    ? t("本次新压制", "New encode", "今回の圧縮結果")
                    : r.useEncoded
                      ? t("成片", "Encoded", "圧縮済み")
                      : t("原片", "Original", "元動画")}{" "}
                  · {r.result.video}
                </span>
                <span>
                  {s.title} · {s.category} · {s.tags}
                </span>
                {s.rights === "repost" && (
                  <span>
                    {s.author} · {s.source}
                  </span>
                )}
                {!r.result.valid && <small>{problem("metadata")}</small>}
                <div className="studio-actions">
                  {secondary(
                    t("播放包内视频", "Play packaged video", "動画を再生"),
                    () =>
                      void go(() => api("play_package", { id: r.result.id })),
                    busy,
                  )}
                  {!r.result.reviewed &&
                    secondary(
                      t(
                        "本人已核对内容及版权",
                        "I checked content and rights",
                        "内容と権利を確認しました",
                      ),
                      () =>
                        void go(async () => {
                          const id = r.result.id;
                          const check = await api("review", {
                            id,
                            confirm: true,
                          });
                          q.set((list) =>
                            list.map((x) =>
                              x.key === r.key && x.result.id === id
                                ? { ...x, result: { ...x.result, ...check } }
                                : x,
                            ),
                          );
                        }),
                      busy || !r.result.valid,
                    )}
                </div>

                {r.result.reviewed &&
                  !["submitted", "uncertain"].includes(
                    r.result.posting || "",
                  ) && (
                    <>
                      {loginRow}
                      {pending && <small role="status">{waiting}</small>}
                      {r.result.dirty ? (
                        <SakugaButton
                          disabled={busy || bili?.uid !== r.result.owner}
                          onClick={() => operate("bili_edit")}
                        >
                          {t(
                            "保存资料，保留已上传视频",
                            "Save details without re-uploading",
                            "再送せずに情報を保存",
                          )}
                        </SakugaButton>
                      ) : r.result.posting === "uploading" ? (
                        <span role="status">
                          {t(
                            "后台上传中 · 在上方记录查看进度或暂停",
                            "Uploading · see history for progress or pause",
                            "送信中・履歴で確認または一時停止",
                          )}
                        </span>
                      ) : r.result.posting === "uploaded" ? (
                        <>
                          <strong>UID {r.result.owner}</strong>
                          <span>{s.description}</span>
                          {bili?.uid !== r.result.owner ? (
                            <small>{problem("account")}</small>
                          ) : (
                            <>
                              <SakugaCheck
                                checked={
                                  !!approval && approval === r.result.ticket
                                }
                                disabled={busy}
                                onChecked={(v) =>
                                  approve(v ? r.result.ticket || "" : "")
                                }
                              >
                                {t(
                                  "本人确认以上账号、视频、封面和投稿信息无误",
                                  "I confirm the account, video, cover and details",
                                  "アカウント、動画、表紙、投稿内容を確認しました",
                                )}
                              </SakugaCheck>
                              <SakugaButton
                                disabled={
                                  busy ||
                                  checking ||
                                  login !== "in" ||
                                  !approval ||
                                  approval !== r.result.ticket
                                }
                                onClick={() => operate("bili_publish")}
                              >
                                {t(
                                  "确认投稿至 B 站",
                                  "Submit to Bilibili",
                                  "Bilibili に投稿する",
                                )}
                              </SakugaButton>
                            </>
                          )}
                        </>
                      ) : (
                        <SakugaButton
                          disabled={
                            busy ||
                            checking ||
                            login !== "in" ||
                            (!!r.result.owner && bili?.uid !== r.result.owner)
                          }
                          onClick={() => operate("bili_upload")}
                        >
                          {t(
                            "仅上传此视频，不投稿",
                            "Upload only, do not submit",
                            "動画のみアップロード（未投稿）",
                          )}
                        </SakugaButton>
                      )}
                    </>
                  )}
              </section>
            )}
          <div className="studio-actions">
            {pending ? (
              <span role="status">{waiting}</span>
            ) : busy ? (
              secondary(t("停止队列", "Stop queue", "キューを停止"), q.cancel)
            ) : (
              <>
                {pack && (
                  <>
                    <SakugaButton
                      variant="secondary"
                      disabled={!s.video}
                      onClick={(done) => void q.submit("prepare", false, done)}
                    >
                      {t("压制并打包", "Encode & package", "圧縮して保存")}
                    </SakugaButton>
                    {rows.length > 1 && (
                      <SakugaButton
                        variant="secondary"
                        onClick={(done) => void q.submit("prepare", true, done)}
                      >
                        {t(
                          "全部压制并打包",
                          "Encode & package all",
                          "全件圧縮して保存",
                        )}{" "}
                        · {rows.length}
                      </SakugaButton>
                    )}
                  </>
                )}
                {!pack &&
                  secondary(
                    t("试压 8 秒", "8s sample", "8 秒の試し出力"),
                    () => void q.submit("preview", false, () => {}),
                    !s.video,
                  )}
                {rows.length > 1 && (
                  <SakugaButton
                    variant="secondary"
                    onClick={(done) => void q.submit(mode, true, done)}
                  >
                    {pack
                      ? t("全部打包", "Package all", "一括保存")
                      : t("全部压制", "Encode all", "一括圧縮")}{" "}
                    · {rows.length}
                  </SakugaButton>
                )}
                <SakugaButton
                  disabled={!s.video || (pack && r.blockedOriginal)}
                  onClick={(done) => void q.submit(mode, false, done)}
                >
                  {pack
                    ? t("导出投稿包", "Export package", "投稿用に保存")
                    : t("开始压制", "Encode video", "圧縮開始")}
                </SakugaButton>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
