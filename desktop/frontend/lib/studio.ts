import { preferredSubtitleOutput } from "./subtitleOutputs";

export type StudioResult = {
  dirty?: boolean;
  stamps?: string[];
  posts?: PostRecord[];
  skipped?: number;
  audit?: string;

  login?: "in" | "out" | "unknown" | "closed";
  uid?: string;
  owner?: string;
  ticket?: string;
  posting?: "uploading" | "uploaded" | "submitted" | "uncertain";
  bvid?: string;
  remember?: boolean;
  draft?: Record<
    "title" | "author" | "source" | "category" | "tags" | "description",
    string
  >;
  valid?: boolean;
  reviewed?: boolean;
  video?: string;
  step?: string;
  application?: string;
  account?: string;
  scope?: string;
  canUpload?: boolean;
  canSubmit?: boolean;
  id?: string;
  status?: string;
  path?: string | null;
  error?: string;
  progress?: number;
  duration?: number;
  width?: number;
  height?: number;
  audio?: number;
  bytes?: number;
  videos?: string[];
  subs?: string[];
  encoders?: string[];
};
export type Source = {
  origin?: string;
  input: string;
  outputs?: Record<string, string>;
  label?: string;
  raw?: boolean;
};
export type PostRecord = {
  id: string;
  uid: string;
  title: string;
  created: number;
  phase?: string;
  speed?: number;
  updated?: number;
  auditCode?: number;
  sent?: number;
  total?: number;
  issue?: string;
  posting: "uploading" | "ready" | "uploaded" | "submitted" | "uncertain";
  bvid?: string;
  audit?: string;
  checked?: number;
  reason?: string;
};
export type AutoPlan = {
  preferAss?: boolean;
  eligible?: boolean[];
  stamps?: string[];
  uid: string;
  inputs: string[];
  settings: Partial<Spec>[];
};
export type Mode = "encode" | "package";
export type Operation = Mode | "preview" | "prepare";
export const defaults = {
  encoder: "libx264",
  container: "mp4",
  speed: "fast",
  target: 0,
  quality: 21,
  height: 0,
  fps: 0,
  audio: 0,
  volume: 100,
  kbps: 192,
  font: "Microsoft YaHei",
  size: 20,
  outline: 2,
  margin: 16,
  secondSize: 18,
  secondPosition: 8,
  position: 2,
};
export type Options = typeof defaults;
export const filename = (s: string) => s.split(/[/\\]/).pop() || "";
export const isVideo = (s: string) =>
  /\.(mp4|mov|mkv|webm|flv|avi|m4v|m2?ts|wmv)$/i.test(s);
export function newRow(source: Source) {
  const link = /^https?:\/\//i.test(source.input);
  const video = !link && isVideo(source.input) ? source.input : "";
  const subtitle = preferredSubtitleOutput(source.outputs) || "";
  const raw =
    !!source.raw ||
    (!!source.outputs?.rawSrt &&
      !source.outputs.translatedSrt &&
      !source.outputs.finalSrt);
  return {
    key: JSON.stringify([source.origin || "", source.input, subtitle]),
    preset: "default",
    stamp: "",
    blockedOriginal: false,
    spec: {
      ...defaults,
      video,
      subtitle,
      second: "",
      burn: !!subtitle && !raw,
      start: 0,
      directory: "",
      title: (source.label || filename(video || subtitle))
        .replace(/\.(mp4|mov|mkv|webm|flv|avi|m4v|m2?ts|wmv|ass|srt)$/i, "")
        .slice(0, 200),
      source: link ? source.input : "",
      author: "",
      category: "",
      tags: "",
      description: "",
      cover: "",
      capture: false,
      rights: "",
    },
    raw,
    info: {} as StudioResult,
    candidates: [] as string[],
    subs: [subtitle, source.outputs?.finalAss || source.outputs?.rawAss].filter((v): v is string => !!v),
    result: {} as StudioResult,
    encoded: "",
    useEncoded: false,
    action: "",
  };
}
export type Row = ReturnType<typeof newRow>;
export type Spec = Row["spec"];
export function exportSpec(row: Row, action: Operation): Spec {
  if (action === "package" && row.blockedOriginal) throw new Error("fallback");
  if (action === "package" && row.useEncoded && row.encoded)
    return { ...row.spec, video: row.encoded };
  return row.spec;
}
export function replacement(row: Row, path: string, key?: string): Row {
  // Relinking a missing source should retain its task subtitle. Replacing a
  // usable video must not silently attach the previous programme's metadata.
  const linking =
    !row.spec.video ||
    row.spec.video === path ||
    (row.result.error === "file" && !row.info.duration);
  const fresh = newRow({ input: path });
  return {
    ...fresh,
    key: linking ? row.key : (key ?? fresh.key),
    blockedOriginal: linking && row.blockedOriginal,
    preset: row.preset,
    raw: linking && row.raw,
    candidates: linking ? row.candidates : [],
    spec: {
      ...(linking ? row.spec : fresh.spec),
      ...optionsOf(row.spec),
      video: path,
      audio: 0,
      directory: row.spec.directory,
      title: linking && row.spec.title ? row.spec.title : fresh.spec.title,
    },
  };
}
export function attemptUpdate(
  action: Operation,
  result: StudioResult,
): Partial<Row> {
  const update: Partial<Row> = { result, action };
  if (action === "encode") {
    const encoded = result.status === "done" ? result.path || "" : "";
    Object.assign(update, {
      encoded,
      useEncoded: !!encoded,
      blockedOriginal: !encoded,
    });
  }
  if (action === "prepare") {
    update.blockedOriginal = result.status !== "done";
    if (result.status === "done" && result.path && result.video) {
      update.encoded = result.path + "/" + result.video;
      update.useEncoded = true;
    }
  }
  return update;
}
export function optionsOf(spec: Spec): Options {
  return Object.fromEntries(
    Object.keys(defaults).map((k) => [k, spec[k as keyof Options]]),
  ) as Options;
}
export function predictedBytes(spec: Spec, info: StudioResult) {
  if (spec.target) return spec.target * 1024 ** 2;
  if (!info.duration || !info.height || !info.width) return 0;
  const scale = Math.min(1, (spec.height || info.height) / info.height);
  const bitrate =
    info.width *
    info.height *
    scale ** 2 *
    (spec.fps || 30) *
    0.09 *
    2 ** ((21 - spec.quality) / 6);
  return Math.round(
    (info.duration * (bitrate + (info.audio ? spec.kbps * 1000 : 0))) / 8,
  );
}
