import type {
  BootstrapState,
  GpuSnapshot,
  BridgeError,
  CapabilityState,
  JobSnapshot,
  ProcessingStage,
  PublicSettings,
  ResourceInstallSnapshot,
  ResourceStatus,
  Route,
  RoutingSettings,
  SharedSettings,
  StorageState,
  TaskRequest,
  WorkerEvent,
} from "./types";
import { formatTaskLog } from "./formatters";
import { uiValue } from "./preferences";


export type TaskPhase =
  | "empty"
  | "ready"
  | "checking"
  | "downloading"
  | "running"
  | "completed"
  | "failed";

export interface TaskState {
  phase: TaskPhase;
  selectedFile: string | null;
  request: Omit<TaskRequest, "input">;
  taskId: string | null;
  currentStage: ProcessingStage | null;
  /** Verified within-stage count only; never an overall task percentage. */
  stageProgress?: { stage: ProcessingStage; completed: number; total: number } | null;
  sourceRoute?: { source: string; targets: string[] } | null;
  /** Stages that were satisfied by an existing artifact instead of running. */
  reusedStages: ProcessingStage[];
  skippedStages?: ProcessingStage[];
  statusMessage: string;
  activity?: WorkerEvent[];
  logs: string[];
  outputs: Record<string, string>;
  error: BridgeError | null;
  startedAt: number | null;
}

export interface AppState {
  route: Route;
  bootstrapped: boolean;
  appVersion: string;
  systemLogsPath: string;
  startupUpdateIssue: string;
  resources: ResourceStatus[];
  resourceInstalls: ResourceInstallSnapshot[];
  history: JobSnapshot[];
  capabilities: CapabilityState;
  settings: PublicSettings;
  routing: RoutingSettings;
  /** Remembered task options; what a new task starts from. */
  taskDefaults: Partial<TaskRequest>;
  /** The config.toml slice the panel can write, and where that file is. */
  sharedSettings: SharedSettings;
  configPath: string;
  storage: StorageState;
  /** Undefined until the first bootstrap poll answers. */
  gpus?: GpuSnapshot;
  task: TaskState;
}

export type AppAction =
  | { type: "bootstrapLoaded"; payload: BootstrapState }
  | { type: "tasksLoaded"; tasks: JobSnapshot[] }
  | { type: "navigate"; route: Route }
  | { type: "fileSelected"; path: string }
  | { type: "reuseAsr"; snapshot: JobSnapshot }
  | { type: "reuseBatchAsr"; request: TaskRequest }
  | {
      type: "requestChanged";
      changes: Partial<Omit<TaskRequest, "input">>;
    }
  | { type: "taskChecking" }
  | { type: "taskStarted"; snapshot: JobSnapshot }
  | { type: "taskRejected"; error: BridgeError }
  | { type: "workerEvent"; event: WorkerEvent }
  | { type: "resourceChanged"; resource: ResourceStatus }
  | { type: "resourcesLoaded"; resources: ResourceStatus[] }
  | { type: "resourceInstallChanged"; install: ResourceInstallSnapshot }
  | { type: "resourceInstallsChanged"; installs: ResourceInstallSnapshot[] }
  | { type: "settingsChanged"; settings: PublicSettings }
  | { type: "routingChanged"; routing: RoutingSettings }
  | {
      type: "sharedSettingsChanged";
      settings: SharedSettings;
      configPath?: string;
    }
  | { type: "resetTask" }
  | { type: "historyRecordDeleted"; taskId: string };


/**
 * Task options carried from one task to the next -- the "how", not the "what".
 * The input, the output name and the per-task notes are content; the device is
 * remembered too, but by processingDevice, which writes the fields it becomes.
 */
export const REMEMBERED_TASK_FIELDS = [
  "asr", "song_rescue", "asr_rows", "asr_aligner", "asr_repair", "squeeze_repair", "gap_fill", "row_fill",
  "stage",
  "model_name",
  "language",
  "gpu_tier",
  "gap_sec",
  "separator_sample_rate",
  "separate",
  "vad_silero_assist",
  "qwen_verify",
  "lang_redecode",
  "asr_decode_batch",
  "asr_context",
  "word",
  "asr_stabilize_profile",
  "llm_media",
  "llm_correction_media",
  "llm_planning_media",
  "llm_retrieval",
  "llm_difficulty",
  "llm_continuity",
  "llm_parallel_windows",
  "llm_preset",
  "llm_preset_defaults",
  "diarize",
  "diarize_backend",
  "diarize_max_speakers",
  "speaker_tracks", "ass", "ass_palette", "small_track_lanes", "filler_tier",
  "llm_fast",
  "llm_output_scale",
  "llm_model",
  "llm_source",
  "llm_agent",
  "style",
  "style_mode",
  "download_video_source",
  "knowledge",
  "postprocess_profile",
  "max_retries_per_window",
  "max_replacements_per_window",
  "resume",
  "cleanup_intermediate",
] as const;

/**
 * Only the keys that carry a value.
 *
 * A remembered option that is absent must stay absent: spread over a request,
 * an explicit `null` overwrites a real default and the backend rejects the
 * task. The backend serializes sparsely for the same reason; this is the belt
 * to that suspenders, and it also covers a hand-edited settings.json.
 */
function definedOnly(values: Partial<TaskRequest> | undefined): Partial<TaskRequest> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values ?? {})) {
    if (value !== null && value !== undefined) out[key] = value;
  }
  return out as Partial<TaskRequest>;
}


function routingHasAvailableAgent(routing: RoutingSettings): boolean {
  return routing.targets.some(
    (target) =>
      target.available === true &&
      target.backend === "local_agent",
  );
}

const defaultRequest: Omit<TaskRequest, "input"> = {
  output: null,
  name: "",
  cleanup_intermediate: false,
  stage: "raw-srt",
  model_name: "large-v3-turbo",
  // Not "cuda": see TaskRequest.device. "Automatic" is the absence of a
  // choice, and `writeProcessingDevice` already stores it as null.
  device: null,
  gpu_index: null,
  language: null,
  gpu_tier: "auto",
  gap_sec: 0.3,
  separator_sample_rate: null,
  separate: null,
  vad_silero_assist: null,
  qwen_verify: "auto",
  lang_redecode: "auto",
  asr_decode_batch: "auto",
  asr_context: "terms",
  asr: "local",
  asr_aligner: "auto",
  ass: true, small_track_lanes: true, filler_tier: null,
  asr_repair: "on",
  song_rescue: "auto",
  gemini_transcribe_paid: false,
  moss_pro_paid: false,
  word: false,
  asr_stabilize_profile: 0,
  llm_media: "video",
  llm_correction_media: "",
  llm_planning_media: "",
  llm_retrieval: "local",
  llm_source: "auto",
  llm_difficulty: "intermediate",
  llm_continuity: "serial",
  llm_parallel_windows: 1,
  llm_fast: "auto",
  llm_output_scale: 1,
  llm_model: [],
  llm_video: null,
  extra_info: "",
  extra_style: "",
  task_summary: "",
  style: null,
  style_mode: null,
  download_video_source: true,
  knowledge: "update",
  refined_srt: null,
  postprocess_profile: 0,
  max_retries_per_window: 3,
  max_replacements_per_window: 2,
  resume: true,
};


const emptyTask = (defaults: Partial<TaskRequest> = {}): TaskState => ({
  phase: "empty",
  selectedFile: null,
  request: { ...defaultRequest, ...(uiValue("rememberLastSettings", true) ? defaults : {}) },
  taskId: null,
  currentStage: null,
  stageProgress: null,
  sourceRoute: null,
  reusedStages: [],
  skippedStages: [],
  statusMessage: "",
  activity: [], logs: [],
  outputs: {},
  error: null,
  startedAt: null,
});


function restoreRunningTask(
  snapshot: JobSnapshot | null,
  fallback: TaskState,
): TaskState {
  const taskId = snapshot?.task_id ?? snapshot?.taskId ?? null;
  if (snapshot?.state !== "running" || !snapshot.request || !taskId) {
    return fallback;
  }
  const { input, ...request } = snapshot.request;
  let currentStage: ProcessingStage | null = null;
  let stageProgress: TaskState["stageProgress"] = null;
  let sourceRoute: TaskState["sourceRoute"] = null;
  let statusMessage = "";
  // Stages the pipeline entered without doing work, because their output was
  // already on disk. Worth keeping apart: on a rerun most of the list is this,
  // and showing it as freshly finished work is a lie about what just happened.
  const reusedStages: ProcessingStage[] = [];
  const skippedStages: ProcessingStage[] = [];
  for (const event of snapshot.events ?? []) {
    if (event.type === "route" && typeof event.payload.source === "string" &&
        Array.isArray(event.payload.targets)) {
      sourceRoute = {
        source: event.payload.source,
        targets: event.payload.targets.filter((value): value is string => typeof value === "string"),
      };
      continue;
    }
    if (event.type === "progress" && typeof event.payload.stage === "string" &&
        typeof event.payload.completed === "number" && typeof event.payload.total === "number" &&
        event.payload.total > 0) {
      stageProgress = {
        stage: event.payload.stage as ProcessingStage,
        completed: event.payload.completed,
        total: event.payload.total,
      };
      continue;
    }
    if (event.type !== "stage") {
      continue;
    }
    if (typeof event.payload.stage === "string") {
      currentStage = event.payload.stage as ProcessingStage;
      stageProgress = null;
      if (event.payload.reused === true && !reusedStages.includes(currentStage)) {
        reusedStages.push(currentStage);
      }
      if (event.payload.skipped === true && !skippedStages.includes(currentStage)) {
        skippedStages.push(currentStage);
      }
    }
    if (typeof event.payload.message === "string") {
      statusMessage = event.payload.message;
    }
  }
  const logs = (snapshot.events ?? [])
    .filter((event) => event.type === "log")
    .map(formatTaskLog)
    .filter(Boolean)
    .slice(-200);
  return {
    phase: "running",
    selectedFile: input,
    request,
    taskId,
    currentStage,
    stageProgress,
    sourceRoute,
    reusedStages,
    skippedStages,
    statusMessage,
    logs,
    activity: (snapshot.events ?? []).slice(-200),
    outputs: snapshot.outputs ?? {},
    error: null,
    startedAt: (snapshot.created_at ?? Date.now() / 1000) * 1000,
  };
}


export const initialState: AppState = {
  route: "new-task",
  bootstrapped: false,
  appVersion: "development",
  systemLogsPath: "",
  startupUpdateIssue: "",
  resources: [],
  resourceInstalls: [],
  history: [],
  capabilities: {
    raw_srt: true,
    translation: false,
    web_search: false,
  },
  settings: {
    api_keys: {
      gemini_free: "missing",
      gemini_paid: "missing",
      exa: "missing",
      tavily: "missing",
    },
  },
  routing: {
    active_preset_id: "",
    execution_policy: "",
    local_agent_timeout_seconds: 1680,
    local_agent_allow_unisolated_user_config: false,
    local_agent_service_tier: "",
    local_agent_reasoning_effort: "",
    local_agent_max_parallel: 4,
    presets: [],
    policies: [],
    providers: [],
    targets: [],
    model_groups: {},
    task_groups: [],
    local_agent_bound: false,
    config_path: "",
    error: "",
  },
  taskDefaults: {},
  sharedSettings: { split_length_scale: null },
  configPath: "",
  storage: {
    big_data: "",
    default_big_data: "",
    runtime: "",
    models: "",
    cache: "",
    tasks: "",
    agent_capsules: "",
    relocated: false,
  },
  task: emptyTask(),
};


export function reduceAppState(
  state: AppState,
  action: AppAction,
): AppState {
  switch (action.type) {
    case "bootstrapLoaded": {
      const remembered = action.payload.preferences?.ui?.rememberLastSettings === false ? {} : definedOnly(action.payload.preferences?.task_defaults);
      return {
        ...state,
        bootstrapped: true,
        appVersion: action.payload.app_version,
        systemLogsPath: action.payload.system_logs_path ?? "",
        startupUpdateIssue: action.payload.startup_update_issue ?? "",
        resources: action.payload.resources,
        resourceInstalls: action.payload.resource_installs ?? [],
        history: action.payload.tasks ?? [],
        capabilities: action.payload.capabilities,
        settings: action.payload.settings,
        routing: action.payload.routing ?? state.routing,
        // Remembered task options seed the form, but never a task that is
        // already running or finished: those carry the request they ran with.
        task: restoreRunningTask(
          action.payload.task,
          state.task.phase === "empty"
            ? {
                ...state.task,
                request: { ...state.task.request, ...remembered },
              }
            : state.task,
        ),
        taskDefaults: remembered,
        sharedSettings: action.payload.shared_settings ?? state.sharedSettings,
        configPath: action.payload.config_path ?? state.configPath,
        storage: action.payload.storage ?? state.storage,
        gpus: action.payload.gpus ?? state.gpus,
      };
    }
    case "tasksLoaded":
      return {
        ...state,
        history: mergeHistorySnapshots(state.history, action.tasks),
      };
    case "sharedSettingsChanged":
      return {
        ...state,
        sharedSettings: action.settings,
        configPath: action.configPath ?? state.configPath,
      };
    case "navigate":
      return { ...state, route: action.route };
    case "fileSelected":
      return {
        ...state,
        route: "new-task",
        task: {
          ...state.task,
          phase: "ready",
          selectedFile: action.path,
          // A pinned output belongs to the previous file: a cancelled task
          // leaves its directory here (so restarting it is cheap), and a new
          // file must not write into it.
          request: { ...state.task.request, output: null, link_format: null,
            ...(state.task.selectedFile && state.task.selectedFile !== action.path ? {name:"", llm_video:null, refined_srt:null, side_track:null, gemini_transcribe_paid:false, moss_pro_paid:false} : {}) },
          error: null,
          outputs: {},
          activity: [], logs: [],
        },
      };
    case "reuseBatchAsr": {
      const { input, ...options } = action.request;
      return {
        ...state, route: "new-task",
        task: { ...state.task, phase: "ready", taskId: null, selectedFile: input, request: options,
          error: null, outputs: {}, activity: [], logs: [], currentStage: null, stageProgress: null,
          sourceRoute: null, reusedStages: [], skippedStages: [], statusMessage: "", startedAt: null },
      };
    }
    case "reuseAsr": {
      // Point the new task at the finished recognition run's directory: the
      // pipeline skips every stage whose artifact already exists there, so
      // only the LLM pass actually runs. The old run's extra context rides
      // along unless the form already has its own.
      const previous = action.snapshot.request;
      if (!previous?.output) {
        return state;
      }
      return {
        ...state,
        route: "new-task",
        task: {
          ...state.task,
          phase: "ready",
          selectedFile: previous.input,
          request: {
            ...state.task.request,
            stage: "final-srt",
            output: previous.output,
            side_track: null, asr_fallback:null, accept_flawed:false, allow_fish_repair:false, gemini_transcribe_paid:false, moss_pro_paid:false,
            link_format: previous.link_format ?? null,
            asr: previous.asr ?? "local",
            asr_rows: previous.asr_rows ?? null,
            download_video_source: previous.download_video_source,
            extra_info:
              state.task.request.extra_info || previous.extra_info || "",
          },
          error: null,
          outputs: {},
          activity: [], logs: [],
        },
      };
    }
    case "requestChanged": {
      const remembered: Record<string, unknown> = { ...state.taskDefaults };
      for (const field of REMEMBERED_TASK_FIELDS) {
        if (!uiValue("rememberLastSettings", true)) break;
        if (!(field in action.changes)) continue;
        const value = action.changes[field];
        // Kept in step with what the page persists, so "new task" starts from
        // this session's choices and not from what bootstrap happened to read.
        if (value === null || value === undefined) delete remembered[field];
        else remembered[field] = value;
      }
      return {
        ...state,
        taskDefaults: remembered as Partial<TaskRequest>,
        task: {
          ...state.task,
          request: { ...state.task.request, ...action.changes },
          error: null,
        },
      };
    }
    case "taskChecking":
      return {
        ...state,
        task: {
          ...state.task,
          phase: "checking",
          error: null,
          statusMessage: "正在检查运行环境",
        },
      };
    case "taskStarted": {
      const snapshotRequest = action.snapshot.request;
      const snapshotTaskId =
        action.snapshot.task_id ?? action.snapshot.taskId ?? null;
      const request = snapshotRequest
        ? (({ input: _input, ...settings }) => settings)(snapshotRequest)
        : state.task.request;
      return {
        ...state,
        route: "new-task",
        history: [
          action.snapshot,
          ...state.history.filter(
            (task) =>
              (task.task_id ?? task.taskId) !== snapshotTaskId,
          ),
        ],
        task: {
          ...state.task,
          phase: "running",
          selectedFile: snapshotRequest?.input ?? state.task.selectedFile,
          request,
          taskId: snapshotTaskId,
          startedAt: (action.snapshot.created_at ?? Date.now() / 1000) * 1000,
          error: null,
          activity: [], logs: [],
          currentStage: null, reusedStages: [], statusMessage: "",
          outputs: {},
          skippedStages: [],
          stageProgress: null,
          sourceRoute: null,
        },
      };
    }
    case "taskRejected": {
      const needsSettings =
        action.error.code === "api_key_required" ||
        action.error.action === "open_settings";
      const needsResources =
        action.error.code === "runtime_required" ||
        action.error.action === "open_resources";
      const route = needsSettings
        ? "settings"
        : needsResources
          ? "resources"
          : state.route;
      // A rejection that says a task is already running is *about* the live
      // task, not a failure of it. Rewriting the phase here tore down the
      // event poller, dropped the processing view and left the history row
      // stuck at "处理中" forever, while the run itself carried on in the
      // backend -- recoverable only by restarting the app. Reached by doing
      // anything to a history row (retry, cancel) while a task is running.
      if (state.task.phase === "running") {
        return {
          ...state,
          route,
          task: { ...state.task, error: action.error },
        };
      }
      return {
        ...state,
        route,
        task: {
          ...state.task,
          phase: state.task.selectedFile ? "ready" : "empty",
          error: action.error,
          statusMessage: "",
        },
      };
    }
    case "workerEvent":
      return applyWorkerEvent(state, action.event);
    case "resourceChanged":
      return {
        ...state,
        resources: state.resources.map((resource) =>
          resource.id === action.resource.id ? action.resource : resource,
        ),
      };
    case "resourceInstallChanged": {
      const installs = mergeResourceInstalls(state.resourceInstalls, [action.install]);
      const selected = installs.find((install) => install.resource_id === action.install.resource_id)!;
      return {
        ...state,
        resourceInstalls: installs,
        resources: applyResourceInstallToResources(
          state.resources,
          selected,
        ),
      };
    }
    case "resourceInstallsChanged": {
      const installs = mergeResourceInstalls(state.resourceInstalls, action.installs);
      return {
        ...state,
        resourceInstalls: installs,
        resources: installs.reduce(
          (resources, install) =>
            applyResourceInstallToResources(resources, install),
          state.resources,
        ),
      };
    }
    case "settingsChanged":
      return {
        ...state,
        settings: action.settings,
        capabilities: {
          ...state.capabilities,
          translation:
            action.settings.api_keys.gemini_free === "configured" ||
            action.settings.api_keys.gemini_paid === "configured" ||
            routingHasAvailableAgent(state.routing),
          web_search:
            action.settings.api_keys.exa === "configured" ||
            action.settings.api_keys.tavily === "configured",
        },
      };
    case "resourcesLoaded":
      return { ...state, resources: state.resourceInstalls
        .filter((install) => install.state === "running" || install.state === "queued")
        .reduce((resources, install) => applyResourceInstallToResources(resources, install), action.resources) };
    case "routingChanged":
      return {
        ...state,
        routing: action.routing,
        capabilities: {
          ...state.capabilities,
          translation:
            state.settings.api_keys.gemini_free === "configured" ||
            state.settings.api_keys.gemini_paid === "configured" ||
            routingHasAvailableAgent(action.routing),
        },
      };
    case "resetTask":
      return { ...state, route: "new-task", task: emptyTask(state.taskDefaults) };
    case "historyRecordDeleted":
      return {
        ...state,
        history: state.history.filter((row) => (row.task_id ?? row.taskId) !== action.taskId),
        task: state.task.taskId === action.taskId ? emptyTask(state.taskDefaults) : state.task,
      };
    default:
      return state;
  }
}

function mergeResourceInstalls(previous: ResourceInstallSnapshot[], incoming: ResourceInstallSnapshot[]): ResourceInstallSnapshot[] {
  const merged = new Map(previous.map((install) => [install.resource_id, install]));
  for (const install of incoming) {
    const current = merged.get(install.resource_id);
    if (!current || install.started_at > current.started_at ||
        (install.started_at === current.started_at && install.updated_at >= current.updated_at)) {
      merged.set(install.resource_id, install);
    }
  }
  return [...merged.values()];
}


function applyResourceInstallToResources(
  resources: ResourceStatus[],
  install: ResourceInstallSnapshot,
): ResourceStatus[] {
  return resources.map((resource) => {
    if (resource.id !== install.resource_id) {
      return resource;
    }
    if (install.state === "ready") {
      return { ...resource, state: "ready", detail: "" };
    }
    if (install.state === "failed") {
      return {
        ...resource,
        state: "failed",
        detail: install.error || install.message,
      };
    }
    if (install.state === "paused") {
      return { ...resource, state: "missing", detail: install.message };
    }
    return { ...resource, state: "downloading", detail: install.message };
  });
}


function applyWorkerEvent(state: AppState, event: WorkerEvent): AppState {
  if (state.task.taskId && state.task.taskId !== event.task_id) return state;
  const payload = event.payload;
  if (["stage","progress","log","started"].includes(event.type)) {
    const previous = event.type === "started" ? [] : state.task.activity ?? [];
    state = {...state, task:{...state.task, activity:[...previous.slice(-199),event]}};
  }
  if (event.type === "started") {
    return {
      ...state,
      task: { ...state.task, phase: "running", error: null, stageProgress: null, sourceRoute: null },
    };
  }
  if (event.type === "stage") {
    const stage =
      typeof payload.stage === "string"
        ? (payload.stage as ProcessingStage)
        : state.task.currentStage;
    const reused =
      payload.reused === true && stage && !state.task.reusedStages.includes(stage)
        ? [...state.task.reusedStages, stage]
        : state.task.reusedStages;
    const skipped =
      payload.skipped === true && stage && !(state.task.skippedStages ?? []).includes(stage)
        ? [...(state.task.skippedStages ?? []), stage]
        : state.task.skippedStages ?? [];
    return {
      ...state,
      task: {
        ...state.task,
        phase: "running",
        currentStage: stage,
        stageProgress: null,
        reusedStages: reused,
        skippedStages: skipped,
        statusMessage:
          typeof payload.message === "string"
            ? payload.message
            : state.task.statusMessage,
      },
    };
  }
  if (event.type === "progress") {
    const { stage, completed, total } = payload;
    if (stage !== state.task.currentStage || typeof completed !== "number" ||
        typeof total !== "number" || total <= 0) return state;
    return {
      ...state,
      task: {
        ...state.task,
        stageProgress: { stage: stage as ProcessingStage, completed, total },
      },
    };
  }
  if (event.type === "route") {
    if (typeof payload.source !== "string" || !Array.isArray(payload.targets)) return state;
    return {
      ...state,
      task: {
        ...state.task,
        sourceRoute: {
          source: payload.source,
          targets: payload.targets.filter((value): value is string => typeof value === "string"),
        },
      },
    };
  }
  if (event.type === "log") {
    const message = formatTaskLog(event);
    return {
      ...state,
      task: {
        ...state.task,
        logs: [...state.task.logs, message].slice(-200),
      },
    };
  }
  if (event.type === "completed") {
    const nested = payload.outputs;
    const outputs =
      nested && typeof nested === "object" && !Array.isArray(nested)
        ? nested
        : payload;
    const normalizedOutputs = Object.fromEntries(
      Object.entries(outputs).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    const partial = payload.correction_skipped === true && !!normalizedOutputs.rawSrt;
    const reason = partial ? String(payload.skip_reason || "未生成译文，已保留原始字幕。") : null;
    return {
      ...state,
      history: updateHistorySnapshot(state.history, event.task_id, {
        state: partial ? "interrupted" : "completed",
        outputs: normalizedOutputs,
        error: reason,
      }),
      task: {
        ...state.task,
        phase: "completed",
        stageProgress: null,
        statusMessage: reason || "字幕处理完成",
        outputs: normalizedOutputs,
        error: null,
      },
    };
  }
  if (event.type === "failed") {
    const message =
      typeof payload.message === "string"
        ? payload.message
        : "字幕任务失败。";
    return {
      ...state,
      history: updateHistorySnapshot(state.history, event.task_id, {
        state: "failed",
        error: message,
      }),
      task: {
        ...state.task,
        phase: "failed",
        stageProgress: null,
        logs: [...state.task.logs, formatTaskLog({ ...event, payload: { message } })].slice(-200),
        error: {
          code: "worker_failed",
          message,
        },
      },
    };
  }
  return {
    ...state,
    history: updateHistorySnapshot(state.history, event.task_id, {
      state: "cancelled",
    }),
    task: {
      ...state.task,
      phase: state.task.selectedFile ? "ready" : "empty",
      stageProgress: null,
      statusMessage: "任务已取消",
    },
  };
}


function updateHistorySnapshot(
  history: JobSnapshot[],
  taskId: string,
  changes: Partial<JobSnapshot>,
): JobSnapshot[] {
  return history.map((snapshot) =>
    (snapshot.task_id ?? snapshot.taskId) === taskId
      ? { ...snapshot, ...changes, updated_at: Date.now() / 1000 }
      : snapshot,
  );
}


function mergeHistorySnapshots(
  current: JobSnapshot[],
  incoming: JobSnapshot[],
): JobSnapshot[] {
  const merged = new Map<string, JobSnapshot>();
  for (const snapshot of incoming) {
    const id = snapshot.task_id ?? snapshot.taskId;
    if (id) merged.set(id, snapshot);
  }
  for (const snapshot of current) {
    const id = snapshot.task_id ?? snapshot.taskId;
    if (!id) continue;
    const server = merged.get(id);
    // Local worker events are more recent than a disk/history read that raced
    // the worker's persistence. Keep them until the backend catches up.
    if (!server || (snapshot.updated_at ?? 0) > (server.updated_at ?? 0)) {
      merged.set(id, snapshot);
    }
  }
  return [...merged.values()].sort(
    (left, right) =>
      (right.updated_at ?? right.created_at ?? 0) -
      (left.updated_at ?? left.created_at ?? 0),
  );
}
