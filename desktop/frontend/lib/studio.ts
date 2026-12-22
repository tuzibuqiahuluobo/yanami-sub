import { preferredSubtitleOutput } from "./subtitleOutputs";

export type StudioResult = {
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
  input: string;
  outputs?: Record<string, string>;
  label?: string;
  raw?: boolean;
};
export type Mode = "encode" | "package";
export const defaults = {
  encoder: "libx264",
  container: "mp4",
  speed: "fast",
  target: 0,
  quality: 21,
  height: 0,
  fps: 0,
  audio: 0,
  kbps: 192,
  font: "Microsoft YaHei",
  size: 20,
  outline: 2,
  margin: 16,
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
    key: source.input + "\n" + subtitle,
    spec: {
      ...defaults,
      video,
      subtitle,
      burn: !!subtitle && !raw,
      start: 0,
      directory: "",
      title: (source.label || filename(video || subtitle)).replace(
        /\.[^.]+$/,
        "",
      ),
      source: link ? source.input : "",
      author: "",
      category: "",
      tags: "",
      description: "",
      cover: "",
      capture: false,
    },
    raw,
    info: {} as StudioResult,
    candidates: [] as string[],
    subs: [] as string[],
    result: {} as StudioResult,
    encoded: "",
    useEncoded: false,
    action: "",
  };
}
export type Row = ReturnType<typeof newRow>;
export type Spec = Row["spec"];
export function exportSpec(row: Row, action: Mode | "preview"): Spec {
  if (action === "package" && row.useEncoded && row.encoded)
    return { ...row.spec, video: row.encoded };
  return row.spec;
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
