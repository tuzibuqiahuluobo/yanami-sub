/**
 * One definition of "ready", "required" and "installing".
 *
 * These questions used to be answered by five predicates that disagreed:
 * the start-task gate treated *every* not-ready resource as blocking, while
 * the environment panel and the resource list both filtered `optional` out.
 * That difference was the bug — `yt-dlp` has no system-tool finder by design,
 * so it is permanently "missing" on a healthy machine, and the gate therefore
 * refused to start any task until the user installed both on-demand tools.
 * The backend flags them optional precisely so that cannot happen.
 */

import type { DesktopApi, ResourceInstallSnapshot, ResourceStatus } from "./types";

const RESOURCE_IDS = new Set(["uv", "ffmpeg", "git", "yt-dlp", "tokcount", "models"]);

export function validatedResourceIds(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === "string" && RESOURCE_IDS.has(id)))]
    : [];
}

export function missingRequiredResources(ids: string[], resources: ResourceStatus[], submitting: string[]): string[] {
  return ids.filter((id) => submitting.includes(id) ||
    !resources.some((resource) => resource.id === id && isUsable(resource)));
}

/** Resources a task genuinely cannot run without. */
export function requiredResources(resources: ResourceStatus[]): ResourceStatus[] {
  return resources.filter((resource) => !resource.optional);
}

/**
 * Whether a task can run on what is installed right now.
 *
 * Not `state === "ready"`: that also asserts "and it is the newest version",
 * which is a different claim. An outdated tool still works, and treating the
 * two alike turned every yt-dlp version bump into a wall in front of users who
 * had a perfectly good copy.
 */
export function isUsable(resource: ResourceStatus): boolean {
  return resource.state === "ready" || resource.state === "outdated";
}

/** The dependency that still blocks this resource, if any. */
export function unresolvedDependency(
  resource: ResourceStatus,
  resources: ResourceStatus[],
): string {
  if (!resource.blocked_by || isUsable(resource)) {
    return "";
  }
  const dependency = resources.find(
    (candidate) => candidate.id === resource.blocked_by,
  );
  // An absent dependency is not proof that it is ready. Keep the action safe
  // until the next bootstrap supplies a usable status for it.
  return dependency && isUsable(dependency) ? "" : resource.blocked_by;
}

/** Required resources that are not usable — i.e. what actually blocks a task. */
export function blockingResources(resources: ResourceStatus[]): ResourceStatus[] {
  return requiredResources(resources).filter(
    (resource) => !isUsable(resource),
  );
}

export function isEnvironmentReady(resources: ResourceStatus[]): boolean {
  return blockingResources(resources).length === 0;
}

/**
 * Whether the pipeline weights are already on this machine.
 *
 * Not `false` when the row is absent: the models row is a *guess* about
 * somebody else's cache (`existing_hf_home` / `existing_separator_dir`), and a
 * payload that has not been resolved yet must not read as "you will download
 * 3.4 GB". Claiming that download on a machine which already has the weights is
 * the exact complaint this answers -- the task page said "about 3.4 GB" while
 * the resources page said "ready".
 */
export function pipelineModelsReady(resources: ResourceStatus[]): boolean {
  const models = resources.find((resource) => resource.id === "models");
  return models !== undefined && isUsable(models);
}

/** An install that is under way, so the UI should keep polling it. */
export function isInstallActive(install: ResourceInstallSnapshot): boolean {
  return install.state === "queued" || install.state === "running";
}

export function hasActiveInstall(installs: ResourceInstallSnapshot[]): boolean {
  return installs.some(isInstallActive);
}

export function watchResources(
  api: Pick<DesktopApi, "listResourceInstalls" | "getResourceStatuses">,
  active: boolean,
  onUpdate: (installs: ResourceInstallSnapshot[], resources: ResourceStatus[] | null) => void,
  isHidden = () => document.hidden,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poll = async () => {
    try {
      const installs = await api.listResourceInstalls();
      if (stopped) return;
      // A terminal install should be followed by a fresh catalog, not one read before it finished.
      const resources = await api.getResourceStatuses().catch(() => null);
      if (!stopped) onUpdate(installs, resources);
    } catch {
      // Keep the last known progress during a transient bridge failure.
    } finally {
      // Start the next poll only after this one settles, including failures.
      if (!stopped) timer = setTimeout(poll, active ? (isHidden() ? 1500 : 500) : 5000);
    }
  };
  void poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
