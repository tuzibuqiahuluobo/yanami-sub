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
import { desktopApi } from "@/lib/bridge";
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
import { Hint } from "./FieldHelp";

const api = (action: string, data?: object) =>
  desktopApi.videoStudio(action, data);
const err = (e: unknown) => (e instanceof Error ? e.message : "io");
const mb = (n: number) => (n / 1048576).toFixed(1) + " MiB";
const useCopy = () => {
  const { language } = useLanguage();
  return (zh: string, en: string, ja: string) =>
    language === "ja" ? ja : language === "en" ? en : zh;
};
function useQueue(navigate: () => void) {
  const [pending, send] = useState("");
  const [rows, set] = useState<Row[]>([]);
  const [selected, select] = useState("");
  const [view, show] = useState<string>("captions");
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const active = useRef(false);
  const stop = useRef(false);
  const current = useRef("");
  const replacements = useRef(0);
  const row = rows.find((r) => r.key === selected) || rows[0];
  const patch = (key: string, change: Partial<Row>) =>
    set((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  function edit(changes: Partial<Spec>, preset?: string) {
    if (!row || active.current) return;
    const changed = Object.keys(changes).some(
      (k) =>
        Object.hasOwn(defaults, k) || ["subtitle", "burn", "video"].includes(k),
    );
    patch(row.key, {
      ...(preset ? { preset } : {}),
      spec: { ...row.spec, ...changes },
      result: {},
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
  function submit(action: Operation, all: boolean, done: () => void) {
    return run(async () => {
      let ok = true;
      for (const r of all ? rows : [row]) {
        if (stop.current) break;
        if (!r.spec.video || !r.info.duration) {
          patch(
            r.key,
            attemptUpdate(action, { status: "failed", error: "file" }),
          );
          ok = false;
          continue;
        }
        try {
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
    });
  }
  return {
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
  return <Studio.Provider value={model}>{children}</Studio.Provider>;
}
export function useStudio() {
  return useContext(Studio);
}
export function StudioLinks({ sources }: { sources: Source[] }) {
  const q = useStudio(),
    t = useCopy();
  if (!q || !sources.length) return null;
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
      <SakugaButton
        compact
        variant="secondary"
        disabled={q.busy}
        onClick={() => void q.add(sources, "package")}
      >
        <PackageOpen size={14} />
        {t("B 站投稿助手", "Bilibili assistant", "Bilibili 投稿支援")}
      </SakugaButton>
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
  const { pending, send } = q;
  const [approval, approve] = useState("");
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
    duplicate: t(
      "请勿重复上传或投稿。",
      "Already processed. Do not resend.",
      "重複送信しないでください。",
    ),
    component: t(
      "biliup 缺失或校验失败，请重装完整包。",
      "Missing or modified biliup. Reinstall the full package.",
      "biliup を検証できません。完全版を再インストールしてください。",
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
            id,
            uid: bili?.uid,
            ticket: r?.result.ticket,
            confirm: action === "bili_upload" || action === "bili_publish",
          });
          if (action === "bili_login" || action === "bili_logout")
            setBili(answer);
          else
            q.set((list) =>
              list.map((x) =>
                x.key === r.key && x.result.id === id
                  ? { ...x, result: { ...x.result, ...answer } }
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
              "扫码登录 → 核对投稿包 → 逐条上传 → 本人确认投稿。上传记录仅本次运行有效。",
              "Sign in → review package → upload → confirm each submission. Upload records last until exit.",
              "ログイン → 内容確認 → アップロード → 個別に投稿。終了時にアップロード記録は消えます。",
            )}
          </small>
          {pending && (
            <div role="status">
              {waiting}{" "}
              {["bili_upload", "bili_login"].includes(pending) &&
                secondary(
                  t("取消", "Cancel", "キャンセル"),
                  () => void go(() => api("bili_cancel")),
                )}
            </div>
          )}
        </section>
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
              {r.action === "encode" &&
                secondary(titles[1], () => q.show("package"), busy)}
            </div>
          )}
          {pack &&
            r.result.video &&
            r.result.path &&
            r.result.status === "done" && (
              <section className="studio-review" key={r.result.id}>
                <strong>{result(r)}</strong>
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
                {q.error && <small role="alert">{problem(q.error)}</small>}
                {r.result.reviewed &&
                  !["submitted", "uncertain"].includes(
                    r.result.posting || "",
                  ) && (
                    <>
                      {loginRow}
                      {pending && <small role="status">{waiting}</small>}
                      {r.result.posting === "uploaded" ? (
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
                          disabled={busy || checking || login !== "in"}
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
