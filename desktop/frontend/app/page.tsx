"use client";
import { currentLanguage, interfaceMessage } from "@/lib/interfaceMessages";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { BatchQueue } from "@/components/BatchQueue";
import { BatchCompletionObserver } from "@/components/BatchCompletionObserver";
import { Feedback } from "@/components/Feedback";
import {Tools,useToolStore} from "@/components/ToolShelf";
import { SubtitleTools } from "@/components/SubtitleTools";
import { StudioProvider } from "@/components/VideoStudio";
import type {AfterTranslation} from "@/components/AutoPost";
import { CaptionProvider } from "@/components/CaptionSubscriptions";
import { VideoCaptions } from "@/components/VideoCaptions";
import type { ChannelVideo } from "@/lib/types";
import { playNotification } from "@/lib/notificationSound";
import { taskForSubmit } from "@/lib/batchItemSettings";
import { motionIsReduced } from "@/lib/useExitPresence";
import { hasRequestedSubtitleOutput, preferredTaskOutput } from "@/lib/subtitleOutputs";
import { BootstrapScreen } from "@/components/BootstrapScreen";
import { CompletedView } from "@/components/CompletedView";
import { ConfirmDialog, isConfirmRemembered } from "@/components/ConfirmDialog";
import { KnowledgeCenter } from "@/components/KnowledgeCenter";
import { LanguageProvider, useLanguage } from "@/components/LanguageProvider";
import { NewTask } from "@/components/NewTask";
import { ProcessingView } from "@/components/ProcessingView";
import { PrerequisiteNotice } from "@/components/PrerequisiteNotice";
import { ResourceManager } from "@/components/ResourceManager";
import { Settings } from "@/components/Settings";
import { TaskHistory } from "@/components/TaskHistory";
import { ToastProvider, ToastViewport, useToast } from "@/components/ToastProvider";
import { UpdateReadyDialog } from "@/components/UpdateSection";
import { UpdateAnnouncement } from "@/components/UpdateAnnouncement";
import {
  BridgeCallError,
  desktopApi,
} from "@/lib/bridge";
import {
  hydratePreferences,
  saveTaskDefaults,
  saveUi,
  uiValue,
} from "@/lib/preferences";
import {
  readProcessingDevice,
  requestDeviceFields,
} from "@/lib/processingDevice";
import { blockingResources, hasActiveInstall, isUsable, missingRequiredResources, pipelineModelsReady, validatedResourceIds, watchResources } from "@/lib/resources";
import {
  REMEMBERED_TASK_FIELDS,
  initialState,
  reduceAppState,
} from "@/lib/state";
import type {
  ApiProvider,
  BridgeError,
  LocalAgentStatus,
  Route,
  RoutingUpdate,
  TaskRequest,
  UpdateCheck,
  UpdateInstallSnapshot,
} from "@/lib/types";
import { useAppearance } from "@/lib/useAppearance";


function rememberTaskOptions(changes: Partial<Omit<TaskRequest, "input">>): void {
  if (!uiValue("rememberLastSettings", true)) return;
  const patch: Record<string, unknown> = {};
  for (const field of REMEMBERED_TASK_FIELDS) {
    if (field in changes) patch[field] = changes[field];
  }
  if (Object.keys(patch).length > 0) {
    saveTaskDefaults(patch);
  }
}


function toBridgeError(error: unknown): BridgeError {
  if (error instanceof BridgeCallError) {
    return {
      code: error.code,
      message: error.message,
      action: error.action,
      resource_ids: error.resourceIds,
    };
  }
  return {
    code: "internal_error",
    message: error instanceof Error ? error.message : interfaceMessage("操作失败，请稍后重试。", currentLanguage()),
  };
}

/** Not a backend failure: the workspace has to leave "checking" before the
 *  resource page takes over, or it sits on a spinner with no task behind it. */
const RESOURCE_REQUIRED_ERROR: BridgeError = {
  code: "runtime_required",
  message: "还缺少运行所需的组件，正在为你安装。",
  action: "open_resources",
};

const isPreviewVersion = (version: string) => /(?:^|[-.\d])rc(?:[.\d-])/i.test(version);


export default function Home() {
  return (
    <LanguageProvider>
      <ToastProvider>
        <HomeContent />
      </ToastProvider>
    </LanguageProvider>
  );
}


function HomeContent() {
  const [state, dispatch] = useReducer(reduceAppState, initialState);
  const [busy, setBusy] = useState(false);
  const tools=useToolStore(state.bootstrapped);
  const [ocrVideo, setOcrVideo] = useState("");
  const [captionVideo, setCaptionVideo] = useState<ChannelVideo>();
  const [bootstrapError, setBootstrapError] = useState<BridgeError | null>(null);
  const [agentStatuses, setAgentStatuses] = useState<LocalAgentStatus[] | null>(null);
  const startupAgentProbeFired = useRef(false);
  const agentProbeGeneration = useRef(0);
  const eventCursor = useRef(0);
  const { t, language } = useLanguage();
  const { showSuccess } = useToast();
  const { settings: appearance, update: updateAppearance } = useAppearance();
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Which task the cleanup dialog is asking about; null when it is closed.
  const [cleanupTaskId, setCleanupTaskId] = useState<string | null>(null);
  const [deleteRecordId, setDeleteRecordId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [settingsFocus, setSettingsFocus] = useState<{ target: ApiProvider | "agents" | "routing" | "credentials"; sequence: number } | null>(null);
  const [resourceFocus, setResourceFocus] = useState({ id: "", sequence: 0 });
  const [guide, setGuide] = useState<{
    origin: "new-task" | "batch" | "history";
    target: "settings" | "resources";
    error: BridgeError;
    resourceIds: string[];
  } | null>(null);
  const submittingRef = useRef(new Set<string>());
  const [submittingResources, setSubmittingResources] = useState<string[]>([]);
  const focusSettings = (target: ApiProvider | "agents" | "routing" | "credentials") => {
    setSettingsFocus((current) => ({ target, sequence: (current?.sequence ?? 0) + 1 }));
    dispatch({ type: "navigate", route: "settings" });
  };
  const focusResource = (id: string) => {
    setResourceFocus((current) => ({ id: validatedResourceIds([id])[0] ?? "", sequence: current.sequence + 1 }));
    dispatch({ type: "navigate", route: "resources" });
  };
  const guideBlocked = (error: BridgeError, origin: "new-task" | "batch" | "history") => {
    if (error.action === "open_resources" || error.code === "runtime_required") {
      const resourceIds = validatedResourceIds(error.resource_ids);
      for (const id of resourceIds) {
        const resource = state.resources.find((item) => item.id === id);
        if (resource && isUsable(resource)) {
          dispatch({ type: "resourceChanged", resource: { ...resource, state: "missing" } });
        }
      }
      setGuide({ origin, target: "resources", error, resourceIds });
      focusResource(resourceIds[0] ?? "");
    } else if (error.code === "api_key_required" || error.action === "open_settings" || error.action === "open_agents") {
      setGuide({ origin, target: "settings", error, resourceIds: [] });
      focusSettings(error.code === "api_key_required" ? "gemini_free" : error.code === "asr_credentials_required" ? "credentials" : error.action === "open_agents" ? "agents" : "routing");
    }
  };
  const [startupUpdate, setStartupUpdate] = useState<UpdateCheck | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState("");
  const [autoUpdateCheck, setAutoUpdateCheck] = useState(
    () => uiValue<boolean>("autoUpdateCheck", true),
  );
  const [previewUpdates, setPreviewUpdates] = useState(
    () => uiValue<boolean>("previewUpdates", false),
  );
  const [readyDeferred, setReadyDeferred] = useState(false);
  const [updateInstall, setUpdateInstall] = useState<UpdateInstallSnapshot | null>(null);

  const pollUpdateInstall = useCallback(async () => {
    try {
      const snapshot = await desktopApi.getUpdateInstall();
      setUpdateInstall((current) =>
        snapshot === null &&
        (current?.state === "queued" || current?.state === "running")
          ? current
          : snapshot,
      );
    } catch {
      // Keep the last useful progress through a transient bridge failure.
    }
  }, []);

  const startUpdateInstall = useCallback(
    async (kind: "app" | "full", version: string) => {
      const snapshot = await desktopApi.installUpdate(kind, version);
      setReadyDeferred(false);
      setUpdateInstall(snapshot);
      return snapshot;
    },
    [],
  );

  const updateInstallActive =
    updateInstall?.state === "queued" || updateInstall?.state === "running";

  useEffect(() => {
    void pollUpdateInstall();
  }, [pollUpdateInstall]);

  useEffect(() => {
    if (!updateInstallActive) return;
    const timer = window.setInterval(() => void pollUpdateInstall(), 500);
    return () => window.clearInterval(timer);
  }, [pollUpdateInstall, updateInstallActive]);

  const changeAutoUpdateCheck = useCallback((enabled: boolean) => {
    setAutoUpdateCheck(enabled);
    saveUi({ autoUpdateCheck: enabled });
  }, []);

  const changePreviewUpdates = useCallback((enabled: boolean) => {
    setPreviewUpdates(enabled);
    setStartupUpdate(null);
    saveUi({ previewUpdates: enabled });
  }, []);

  const dismissUpdateAnnouncement = useCallback(() => {
    if (startupUpdate) setDismissedUpdateVersion(startupUpdate.version);
  }, [startupUpdate]);

  const disableUpdateAnnouncements = useCallback(() => {
    changeAutoUpdateCheck(false);
    if (startupUpdate) setDismissedUpdateVersion(startupUpdate.version);
  }, [changeAutoUpdateCheck, startupUpdate]);

  const installAnnouncedUpdate = useCallback(async () => {
    if (!startupUpdate?.kind) return;
    await startUpdateInstall(startupUpdate.kind, startupUpdate.version);
    setDismissedUpdateVersion(startupUpdate.version);
    dispatch({ type: "navigate", route: "settings" });
  }, [startupUpdate, startUpdateInstall]);

  const openAnnouncedUpdatePage = useCallback(
    () => desktopApi.openUpdatePage(),
    [],
  );

  // One release-feed query per launch, when the user leaves it on. Held here
  // rather than in the settings page so the sidebar can point at it: a check
  // nobody is told about is the same as no check. Fired from `loadBootstrap`
  // rather than its own mount effect so the preference is read *after*
  // hydration -- settings.json is the record, and a mount-time read would ask
  // the localStorage mirror instead. The ref makes "one per launch" literal:
  // a retried bootstrap goes through here again, and dev StrictMode would
  // otherwise double the request.
  const startupCheckFired = useRef(false);
  const maybeCheckForUpdates = useCallback((appVersion: string) => {
    if (startupCheckFired.current || !uiValue("autoUpdateCheck", true)) {
      return;
    }
    startupCheckFired.current = true;
    void (async () => {
      try {
        const includePreview = uiValue<boolean>("previewUpdates", isPreviewVersion(appVersion));
        const result = await desktopApi.checkUpdates(includePreview);
        if (result.available && uiValue<boolean>("previewUpdates", isPreviewVersion(appVersion)) === includePreview) {
          setStartupUpdate(result);
        }
      } catch {
        // No release source, no network, a rate limit: none of that is worth
        // an error on a screen the user did not ask anything of.
      }
    })();
  }, []);

  const probeAgents = useCallback(async () => {
    const generation = ++agentProbeGeneration.current;
    let statuses: LocalAgentStatus[];
    try {
      statuses = await desktopApi.probeLocalAgents();
    } catch (error) {
      if (generation === agentProbeGeneration.current) setAgentStatuses([]);
      throw error;
    }
    if (generation !== agentProbeGeneration.current) return statuses;
    setAgentStatuses(statuses);
    try {
      dispatch({ type: "routingChanged", routing: await desktopApi.getRoutingSettings() });
    } catch {
      // CLI readiness is still valid when the routing refresh is unavailable.
    }
    return statuses;
  }, []);

  const loadBootstrap = useCallback(async () => {
    setBootstrapError(null);
    try {
      const payload = await desktopApi.getBootstrapState();
      // Before the dispatch: the theme and language readers are synchronous
      // and would otherwise render one frame from the mirror.
      hydratePreferences(payload.preferences);
      setAutoUpdateCheck(uiValue<boolean>("autoUpdateCheck", true));
      setPreviewUpdates(uiValue<boolean>("previewUpdates", isPreviewVersion(payload.app_version)));
      dispatch({ type: "bootstrapLoaded", payload });
      maybeCheckForUpdates(payload.app_version);
      if (!startupAgentProbeFired.current) {
        startupAgentProbeFired.current = true;
        if (payload.startup_agent_statuses != null) {
          setAgentStatuses(payload.startup_agent_statuses);
        } else {
          void probeAgents().catch(() => undefined);
        }
      }
    } catch (error) {
      setBootstrapError(toBridgeError(error));
    }
  }, [maybeCheckForUpdates, probeAgents]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (!state.bootstrapped) return;
    // Window loaded only means index.html was read. Confirm a pending update
    // after the first successful bootstrap bridge call and painted app frame.
    const frame = window.requestAnimationFrame(() => {
      void desktopApi.confirmAppHealth().catch(() => undefined);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [state.bootstrapped]);

  // `%LOCALAPPDATA%\FineSub\user-data` is shared with the CLI on purpose, so a
  // key can appear from outside this application -- a CLI run, another front
  // end, or a `.env` the user copied in. Every read backend-side goes to the
  // file, but the payload this window renders was snapshotted at start-up, so
  // the answer used to need a restart. Re-reading when the window regains focus
  // is the moment such a change becomes real for the user.
  useEffect(() => {
    const onFocus = () => {
      void (async () => {
        try {
          const refreshed = await desktopApi.reloadSettings();
          dispatch({ type: "settingsChanged", settings: refreshed.settings });
        } catch {
          // A refresh nobody asked for must not raise an error banner.
        }
      })();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    if (state.task.phase !== "running" || !state.task.taskId) {
      eventCursor.current = 0;
      return;
    }
    let stopped = false;
    // Without this, a poll slower than the 700ms interval overlaps the next
    // one: two responses land out of order, the older `nextCursor` wins, and
    // the drawer replays log lines it already showed.
    let inFlight = false;
    const poll = async () => {
      if (inFlight) {
        return;
      }
      inFlight = true;
      try {
        const result = await desktopApi.pollEvents(eventCursor.current);
        if (stopped) {
          return;
        }
        for (const event of result.events) {
          dispatch({ type: "workerEvent", event });
        }
        eventCursor.current = result.nextCursor;
      } catch {
        // A transient bridge poll failure must not destroy task state. A
        // permanent one is indistinguishable from here, which is why the
        // worker also writes task-log.txt beside the outputs.
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 700);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [state.task.phase, state.task.taskId]);

  useEffect(() => {
    if (!state.bootstrapped) {
      return;
    }
    let stopped = false;
    let inFlight = false;
    const syncHistory = async () => {
      if (inFlight) {
        return;
      }
      inFlight = true;
      try {
        const tasks = await desktopApi.listTasks();
        if (!stopped) {
          dispatch({ type: "tasksLoaded", tasks });
        }
      } catch {
        // History is durable on disk; a transient refresh failure should not
        // clear the rows already visible in the interface.
      } finally {
        inFlight = false;
      }
    };
    void syncHistory();
    const timer = window.setInterval(
      () => void syncHistory(),
      document.hidden ? 5000 : 2000,
    );
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [state.bootstrapped]);

  const hasActiveResourceInstall = hasActiveInstall(state.resourceInstalls);
  const shouldWatchResources = hasActiveResourceInstall || state.route === "resources";

  useEffect(() => {
    if (!state.bootstrapped || !shouldWatchResources) return;
    return watchResources(desktopApi, hasActiveResourceInstall, (installs, resources) => {
      dispatch({ type: "resourceInstallsChanged", installs });
      if (resources) dispatch({ type: "resourcesLoaded", resources });
    });
  }, [hasActiveResourceInstall, state.bootstrapped, shouldWatchResources]);

  const completedTaskToasts = useRef(new Set<string>());
  const [subtitlePopFor, setSubtitlePopFor] = useState("");
  const currentRun = `${state.task.taskId}-${state.task.startedAt}`;
  const previousTaskPhase = useRef(state.task.phase);
  const previousUpdateState = useRef(updateInstall?.state);
  useEffect(() => {
    if (updateInstall?.state === "ready" && previousUpdateState.current === "running") void playNotification("download");
    previousUpdateState.current = updateInstall?.state;
  }, [updateInstall?.state]);
  useEffect(() => {
    const wasRunning = previousTaskPhase.current === "running";
    previousTaskPhase.current = state.task.phase;
    if (
      state.task.phase !== "completed" ||
      !state.task.taskId ||
      !wasRunning || completedTaskToasts.current.has(currentRun)
    ) {
      return;
    }
    completedTaskToasts.current.add(currentRun);
    const rawFallback = ["translated-srt", "final-srt"].includes(state.task.request.stage)
      && Boolean(state.task.outputs.rawSrt)
      && !state.task.outputs.translatedSrt
      && !state.task.outputs.finalSrt;
    if (!rawFallback) {
      showSuccess(t.toast.taskCompleted + " · " + (preferredTaskOutput(state.task.outputs) || ""), `task-completed-${currentRun}`);
      void playNotification("task");
    }
    if (state.route === "new-task" && hasRequestedSubtitleOutput(state.task.request.stage, state.task.outputs)
      && !motionIsReduced()) {
      setSubtitlePopFor(currentRun);
    }
  }, [showSuccess, currentRun, state.route, state.task.phase, state.task.taskId, state.task.outputs, state.task.request.stage, t.toast.taskCompleted]);

  const previousResourceStates = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const next = new Map(state.resources.map((resource) => [resource.id, resource.state]));
    const previous = previousResourceStates.current;
    if (previous) {
      for (const resource of state.resources) {
        if (resource.state === "ready" && previous.get(resource.id) === "downloading") {
          void playNotification("download");
          showSuccess(
            t.toast.resourceInstalled.replace("{name}", resource.id),
            `resource-ready-${resource.id}-${resource.version}`,
          );
        }
      }
    }
    previousResourceStates.current = next;
  }, [showSuccess, state.resources, t.toast.resourceInstalled]);

  const selectFile = async () => {
    try {
      const result = await desktopApi.selectInputFile();
      if (result.path) {
        dispatch({ type: "fileSelected", path: result.path });
      }
    } catch (error) {
      dispatch({ type: "taskRejected", error: toBridgeError(error) });
    }
  };

  const installResource = async (resourceId: string, automatic = false) => {
    const current = state.resources.find((resource) => resource.id === resourceId);
    if (!current || submittingRef.current.has(resourceId)) {
      return;
    }
    submittingRef.current.add(resourceId);
    setSubmittingResources([...submittingRef.current]);
    dispatch({
      type: "resourceChanged",
      resource: { ...current, state: "downloading", detail: "" },
    });
    try {
      const install = await desktopApi.installResource(resourceId, automatic);
      dispatch({ type: "resourceInstallChanged", install });
      try {
        const resources = await desktopApi.getResourceStatuses();
        dispatch({ type: "resourcesLoaded", resources });
      } catch {
        // The install has started; a status refresh failure is not an install failure.
      }
    } catch (error) {
      dispatch({
        type: "resourceChanged",
        resource: {
          ...current,
          state: "failed",
          detail: toBridgeError(error).message,
        },
      });
    } finally {
      submittingRef.current.delete(resourceId);
      setSubmittingResources([...submittingRef.current]);
    }
  };

  const pauseResource = async (resourceId: string) => {
    try {
      const install = await desktopApi.pauseResourceInstall(resourceId);
      dispatch({ type: "resourceInstallChanged", install });
    } catch (error) {
      const current = state.resources.find(
        (resource) => resource.id === resourceId,
      );
      if (current) {
        dispatch({
          type: "resourceChanged",
          resource: {
            ...current,
            state: "failed",
            detail: toBridgeError(error).message,
          },
        });
      }
    }
  };

  const pendingPost=useRef<AfterTranslation|undefined>(undefined);
  const startTask = async (auto?:AfterTranslation) => {
    if (!state.task.selectedFile) {
      return;
    }
    if (!isConfirmRemembered("start-task")) {
      pendingPost.current=auto;
      setConfirmOpen(true);
      return;
    }
    await executeStartTask(auto);
  };

  const executeStartTask = async (auto?:AfterTranslation) => {
    if (!state.task.selectedFile) {
      return;
    }
    setBusy(true);
    dispatch({ type: "taskChecking" });
    try {
      // Only what a task genuinely needs. `yt-dlp` has no system-tool finder
      // by design, so it is permanently "missing" on a healthy machine; gating
      // on it meant no task could ever start until both on-demand tools were
      // installed, which is exactly what marking them optional prevents.
      const missing = blockingResources(state.resources);
      if (missing.length) {
        // Leave "checking" before handing off, or the workspace sits on a
        // spinner with no task behind it.
        const error = { ...RESOURCE_REQUIRED_ERROR, resource_ids: missing.map((resource) => resource.id) };
        dispatch({ type: "taskRejected", error });
        guideBlocked(error, "new-task");
        await installResource(missing[0]!.id, true);
        return;
      }
      // The processing device is one global setting, not a per-task control,
      // but it has to ride along with the request: that is the only thing the
      // backend receives, and it is what retry and resume replay later.
      const processing = readProcessingDevice();
      await auto?.verify();
      const snapshot = await desktopApi.startTask(taskForSubmit({
        input: state.task.selectedFile,
        ...state.task.request,
        ...requestDeviceFields(processing),
      }));
      dispatch({ type: "taskStarted", snapshot });
      auto?.follow(snapshot);
      setGuide(null);
    } catch (error) {
      const bridgeError = toBridgeError(error);
      dispatch({ type: "taskRejected", error: bridgeError });
      guideBlocked(bridgeError, "new-task");
      if (bridgeError.action === "show_batch") {
        dispatch({ type: "navigate", route: "batch" });
      }
    } finally {
      setBusy(false);
    }
  };

  const cancelTask = async () => {
    if (!state.task.taskId) {
      return;
    }
    try {
      await desktopApi.cancelTask(state.task.taskId);
      dispatch({
        type: "workerEvent",
        event: {
          type: "cancelled",
          task_id: state.task.taskId,
          timestamp: new Date().toISOString(),
          payload: {},
        },
      });
    } catch (error) {
      dispatch({ type: "taskRejected", error: toBridgeError(error) });
    }
  };

  const restartHistoryTask = async (
    taskId: string,
    mode: "retry" | "resume",
  ) => {
    setBusy(true);
    try {
      const snapshot =
        mode === "resume"
          ? await desktopApi.resumeTask(taskId)
          : await desktopApi.retryTask(taskId);
      dispatch({ type: "taskStarted", snapshot });
      setGuide(null);
    } catch (error) {
      const bridgeError = toBridgeError(error);
      dispatch({ type: "taskRejected", error: bridgeError });
      guideBlocked(bridgeError, "history");
    } finally {
      setBusy(false);
    }
  };

  const deleteIntermediates = async (taskId: string) => {
    try {
      await desktopApi.deleteTaskIntermediates(taskId);
    } catch (error) {
      dispatch({ type: "taskRejected", error: toBridgeError(error) });
    } finally {
      setCleanupTaskId(null);
    }
  };

  const deleteHistoryRecord = async (taskId: string) => {
    try {
      await desktopApi.deleteTaskRecord(taskId);
      dispatch({ type: "historyRecordDeleted", taskId });
      setHistoryError("");
      showSuccess(t.history.recordDeleted, `history-record-${taskId}`);
    } catch (error) {
      setHistoryError(toBridgeError(error).message);
    } finally {
      setDeleteRecordId(null);
    }
  };

  const cancelHistoryTask = async (taskId: string) => {
    try {
      await desktopApi.cancelTask(taskId);
      dispatch({
        type: "workerEvent",
        event: {
          type: "cancelled",
          task_id: taskId,
          timestamp: new Date().toISOString(),
          payload: {},
        },
      });
    } catch (error) {
      dispatch({ type: "taskRejected", error: toBridgeError(error) });
    }
  };

  const saveKey = async (
    provider: ApiProvider,
    value: string,
  ) => {
    const settings = await desktopApi.saveApiKeys({ [provider]: value });
    dispatch({ type: "settingsChanged", settings });
    dispatch({ type: "routingChanged", routing: await desktopApi.getRoutingSettings() });
  };

  const deleteKey = async (provider: ApiProvider) => {
    const settings = await desktopApi.deleteApiKey(provider);
    dispatch({ type: "settingsChanged", settings });
    dispatch({ type: "routingChanged", routing: await desktopApi.getRoutingSettings() });
  };



  let content;
  if (state.route === "batch") {
    content = null;
  } else if (state.route === "history") {
    content = (
      <TaskHistory
        tasks={state.history}
        error={historyError}
        reuseDisabled={
          busy ||
          state.task.phase === "running" ||
          state.task.phase === "checking"
        }
        onCancel={(taskId) => void cancelHistoryTask(taskId)}
        onRetry={(taskId) => void restartHistoryTask(taskId, "retry")}
        onResume={(taskId) => void restartHistoryTask(taskId, "resume")}
        onReuse={(snapshot) => dispatch({ type: "reuseAsr", snapshot })}
        onOpenOutput={(path) => void desktopApi.openOutput(path)}
        onOpenTasksDirectory={() => void desktopApi.openTasksDirectory()}
        onDeleteIntermediates={(taskId) => {
          if (isConfirmRemembered("delete-intermediates")) {
            void deleteIntermediates(taskId);
            return;
          }
          setCleanupTaskId(taskId);
        }}
        onDeleteRecord={setDeleteRecordId}
      />
    );
  } else if (state.route === "knowledge") {
    content = <KnowledgeCenter tasks={state.history} routing={state.routing} />;
  } else if (state.route === "resources") {
    content = (
      <ResourceManager
        focusResourceId={resourceFocus.id}
        focusSequence={resourceFocus.sequence}
        requiredResourceIds={guide?.target === "resources" ? guide.resourceIds : []}
        submittingResources={submittingResources}
        resources={state.resources}
        installs={state.resourceInstalls}
        onInstall={(resourceId) => void installResource(resourceId)}
        onPause={(resourceId) => void pauseResource(resourceId)}
        onGetDownloadRoute={desktopApi.getDownloadRoute}
        onSetDownloadRoute={desktopApi.setDownloadRoute}
        onOpenLocation={(resourceId, kind) =>
          void desktopApi.openResourceLocation(resourceId, kind)
        }
        onOpenDependencyDownload={(filename) =>
          desktopApi.openResourceDependencyDownload(filename)
        }
        onOpenLogs={() => void desktopApi.openInstallLogs()}
        onRunDiagnostics={() => desktopApi.getDiagnostics()}
        onCheckPythonInterpreter={() => desktopApi.getPythonInterpreter()}
        onSelectPythonInterpreter={() => desktopApi.selectPythonInterpreter()}
        onClearPythonInterpreter={() => desktopApi.clearPythonInterpreter()}
        storage={state.storage}
        onRelocateData={async (reset) => {
          const result = await desktopApi.relocateData(reset);
          if (!result.cancelled) await loadBootstrap();
          return result;
        }}
        onPurgeRebuildableData={async () => {
          const result = await desktopApi.purgeRebuildableData(
            "PURGE_REBUILDABLE_DATA",
          );
          await loadBootstrap();
          return result;
        }}
      />
    );
  } else if (state.route === "tools") {
    content = <SubtitleTools key={ocrVideo} initialOcrVideo={ocrVideo} onOpenResources={() => dispatch({ type: "navigate", route: "resources" })} />;
  } else if (state.route === "feedback") {
    content = <Feedback />;
  } else if (state.route === "settings") {
    content = (
      <Settings
        state={state}
        focusTarget={settingsFocus?.target}
        focusSequence={settingsFocus?.sequence}
        appearance={appearance}
        onAppearanceChange={updateAppearance}
        onSaveKey={saveKey}
        onDeleteKey={deleteKey}
        onOpenExternalUrl={(url) => desktopApi.openExternalUrl(url)}
        onRevealKeys={() => desktopApi.revealApiKeys()}
        onExportKeys={() => desktopApi.exportApiKeys()}
        onSaveRouting={async (values: RoutingUpdate) => {
          const routing = await desktopApi.saveRoutingSettings(values);
          dispatch({ type: "routingChanged", routing });
        }}
        onConfigMigrated={async () => {
          const routing = await desktopApi.getRoutingSettings();
          dispatch({ type: "routingChanged", routing });
        }}
        onSaveProviderKey={async (providerId, value) => {
          const routing = await desktopApi.saveProviderKey(providerId, value);
          dispatch({ type: "routingChanged", routing });
        }}
        onDeleteProviderKey={async (providerId) => {
          const routing = await desktopApi.deleteProviderKey(providerId);
          dispatch({ type: "routingChanged", routing });
        }}
        onProbeLocalAgents={probeAgents}
        agentStatuses={agentStatuses}
        onAgentPathsChanged={() => {
          agentProbeGeneration.current += 1;
          setAgentStatuses(null);
        }}
        onUseRawSubtitle={() => {
          dispatch({
            type: "requestChanged",
            changes: { stage: "raw-srt" },
          });
          dispatch({ type: "navigate", route: "new-task" });
        }}
        onShowReady={()=>setReadyDeferred(false)}
        updateIssue={state.startupUpdateIssue}
        onCheckUpdates={() => desktopApi.checkUpdates(previewUpdates)}
        updateInstall={updateInstall}
        onInstallUpdate={startUpdateInstall}
        onOpenUpdatePage={() => desktopApi.openUpdatePage()}
        autoCheck={autoUpdateCheck}
        onAutoCheckChange={changeAutoUpdateCheck}
        previewUpdates={previewUpdates}
        onPreviewUpdatesChange={changePreviewUpdates}
        onRescanGpus={() => desktopApi.rescanGpus()}
        onSaveSharedSettings={async (values) => {
          const result = await desktopApi.saveSharedSettings(values);
          dispatch({
            type: "sharedSettingsChanged",
            settings: result.shared,
            configPath: result.config_path,
          });
        }}
      />
    );
  } else if (
    state.task.phase === "running" ||
    // A failed task keeps the workspace only while the user is looking at
    // it. Pinning the view regardless of route left "新建任务" rendering the
    // same error screen from every page, with no drop zone and no way out
    // but retrying the file that just failed.
    (state.task.phase === "failed" && state.route === "new-task")
  ) {
    content = (
      <ProcessingView
        task={state.task}
        firstRun={
          !state.history.some((snapshot) => snapshot.state === "completed")
        }
        modelsReady={pipelineModelsReady(state.resources)}
        onCancel={() => void cancelTask()}
        onRetry={() => void startTask()}
        onBackToNewTask={() => dispatch({ type: "resetTask" })}
      />
    );
  } else if (
    state.task.phase === "completed" && state.route === "new-task"
  ) {
    content = (
      <CompletedView
        onResume={(id) => void restartHistoryTask(id, "resume")}
        task={state.task}
        animateSavedSubtitle={subtitlePopFor === currentRun}
        onSavedAnimationEnd={() => setSubtitlePopFor("")}
        onOpen={(path) => void desktopApi.openOutput(path)}
        onReset={() => dispatch({ type: "resetTask" })}
      />
    );
  } else {
    content = (
      <NewTask
        state={state}
        busy={busy}
        submittingResources={submittingResources}
        modelsReady={pipelineModelsReady(state.resources)}
        onSelectFile={() => void selectFile()}
        onDropPath={(path) => dispatch({ type: "fileSelected", path })}
        onRequestChange={(changes: Partial<Omit<TaskRequest, "input">>) => {
          dispatch({ type: "requestChanged", changes });
          rememberTaskOptions(changes);
        }}
        onReuse={(snapshot) => dispatch({ type: "reuseAsr", snapshot })}
        onInstallResource={(resourceId) => void installResource(resourceId)}
        onOpenResources={() => {
          const missing = blockingResources(state.resources);
          if (!missing.length) return focusResource("");
          guideBlocked({ code: "runtime_required", action: "open_resources",
            message: language === "ja" ? "タスクを開始する前に必要なコンポーネントをインストールする必要があります。" : language === "en" ? "Install the required components before starting." : "开始任务前需要安装所需组件。",
            resource_ids: missing.map((resource) => resource.id) }, "new-task");
        }}
        onOpenSettings={focusSettings}
        onStart={(auto) => void startTask(auto)}
        onOpenFlowOcr={(path) => { setOcrVideo(path); dispatch({ type: "navigate", route: "tools" }); }}
      />
    );
  }

  const guideReady = guide?.target === "resources" && guide.resourceIds.length > 0 &&
    missingRequiredResources(guide.resourceIds, state.resources, submittingResources).length === 0;
  const guideMessage = language === "zh" || !guide ? guide?.error.message ?? "" :
    guide.target === "resources" && guide.resourceIds.length
      ? language === "ja" ? `必要なコンポーネントをインストールしてください：${guide.resourceIds.map(id => id === "uv" ? "Python 実行環境" : id).join("、")}` : `Install the required components before continuing: ${guide.resourceIds.map((id) => id === "uv" ? "Python runtime" : id).join(", ")}.`
      : guide.error.code === "api_key_required"
        ? language === "ja" ? "Gemini API キーを設定するか、別のモデルを選択してください。" : "Configure a Gemini API key or choose another model source."
        : guide.error.message;

  return (
    <Tools.Provider value={tools}>
    <CaptionProvider enabled={state.bootstrapped && tools.installed.includes("captions")} show={setCaptionVideo}>
      {captionVideo && <VideoCaptions video={captionVideo} close={() => setCaptionVideo(undefined)} />}
      {!state.bootstrapped ? (
        <BootstrapScreen error={bootstrapError} onRetry={loadBootstrap} />
      ) : (
        <StudioProvider navigate={() => {setOcrVideo("");dispatch({type:"navigate",route:"tools"});}}>
        <AppShell
          state={state}
          agentStatuses={agentStatuses}
          api={desktopApi}
          batchContent={<BatchQueue
            visible={state.route === "batch"}
            request={state.task.request}
            capabilities={state.capabilities}
            routing={state.routing}
            apiKeys={state.settings.api_keys}
            onOpenSettings={focusSettings}
            onRequestChange={(changes) => {
              dispatch({ type: "requestChanged", changes });
              rememberTaskOptions(changes);
            }}
            onOpenResources={(ids) => focusResource(ids?.[0] ?? guide?.resourceIds[0] ?? "")}
            onBlocked={(error) => guideBlocked(toBridgeError(error), "batch")}
            onStarted={() => setGuide(null)}
            onReuseItem={(request) => { setGuide(null); dispatch({ type: "reuseBatchAsr", request }); }}
          />}
          onNavigate={(route: Route) => {
            if(route!=="tools") setOcrVideo("");
            if (route !== "settings") setSettingsFocus(null);
            if (route !== "new-task") setSubtitlePopFor("");
            dispatch({ type: "navigate", route });
          }}
          updateAvailable={startupUpdate?.available === true}
        >
          {guide && guide.target === state.route ? <PrerequisiteNotice
            message={guideMessage}
            origin={guide.origin}
            ready={!!guideReady}
            onBack={() => { setSettingsFocus(null); dispatch({ type: "navigate", route: guide.origin }); }}
            onDismiss={() => setGuide(null)}
          /> : null}
          {content}
          <StartTaskConfirmDialog
            open={confirmOpen}
            onConfirm={() => {
              setConfirmOpen(false);
              void executeStartTask(pendingPost.current);
              pendingPost.current=undefined;
            }}
            onCancel={() => setConfirmOpen(false)}
          />
          <DeleteIntermediatesConfirmDialog
            open={cleanupTaskId !== null}
            onConfirm={() => {
              if (cleanupTaskId !== null) {
                void deleteIntermediates(cleanupTaskId);
              }
            }}
            onCancel={() => setCleanupTaskId(null)}
          />
          <ConfirmDialog
            config={{
              id: "delete-task-record",
              title: t.history.deleteRecordConfirmTitle,
              message: t.history.deleteRecordConfirmBody,
              confirmLabel: t.history.deleteRecordConfirmAction,
              allowRemember: false,
            }}
            open={deleteRecordId !== null}
            onConfirm={() => { if (deleteRecordId) void deleteHistoryRecord(deleteRecordId); }}
            onCancel={() => setDeleteRecordId(null)}
          />
          {updateInstall?.state === "ready" && !readyDeferred && <UpdateReadyDialog install={updateInstall} onLater={()=>setReadyDeferred(true)} />}
          <UpdateAnnouncement
            open={
              !updateInstallActive && updateInstall?.state !== "ready" &&
              startupUpdate?.available === true &&
              dismissedUpdateVersion !== startupUpdate.version
            }
            update={startupUpdate}
            onClose={dismissUpdateAnnouncement}
            onDisableAnnouncements={disableUpdateAnnouncements}
            onInstall={installAnnouncedUpdate}
            onOpenUpdatePage={openAnnouncedUpdatePage}
          />
        </AppShell>
        </StudioProvider>
      )}
      <ToastViewport updateInstall={updateInstall} task={state.task} route={state.route} />
      <BatchCompletionObserver enabled={state.bootstrapped} />
    </CaptionProvider></Tools.Provider>
  );
}

function DeleteIntermediatesConfirmDialog({
  open,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();

  return (
    <ConfirmDialog
      config={{
        id: "delete-intermediates",
        title: t.history.deleteIntermediatesConfirmTitle,
        message: t.history.deleteIntermediatesConfirmBody,
        confirmLabel: t.history.deleteIntermediatesConfirmAction,
      }}
      open={open}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function StartTaskConfirmDialog({
  open,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();

  return (
    <ConfirmDialog
      config={{
        id: "start-task",
        title: t.startTaskConfirm.title,
        message: t.startTaskConfirm.message,
        confirmLabel: t.startTaskConfirm.confirm,
        cancelLabel: t.startTaskConfirm.cancel,
      }}
      open={open}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
