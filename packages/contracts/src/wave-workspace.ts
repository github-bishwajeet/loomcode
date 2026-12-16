import { z } from "zod";

// ---------- Wave 4 Workspace OS (thread groups + pop-out + browser.preview + devices.list + workflows.list + dictation.status live) ----------

/** Named cluster of threads for board / pop-out layouts. */
export const ThreadGroup = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(200),
  threadIds: z.array(z.string().min(1).max(128)).max(256).default([]),
  /** True when this group is shown in a detached desktop window. */
  poppedOut: z.boolean().optional(),
});
export type ThreadGroup = z.infer<typeof ThreadGroup>;

/**
 * Result of `thread.popOut`.
 * Records group `poppedOut` when `groupId` is set; the desktop shell opens the window.
 */
export const ThreadPopOutResult = z.object({
  threadId: z.string().min(1).max(128).nullable(),
  groupId: z.string().min(1).max(128).nullable(),
  /** Echo of the group after the flag flip (when groupId was provided). */
  group: ThreadGroup.optional(),
  poppedOut: z.literal(true),
  implemented: z.literal(true),
});
export type ThreadPopOutResult = z.infer<typeof ThreadPopOutResult>;

/**
 * Browser preview session. Server tracks sessions in memory and best-effort
 * opens the URL in the system browser; embedded pane is still future work.
 */
export const BrowserPreviewSession = z.object({
  id: z.string().min(1).max(128),
  url: z.string().min(1).max(2048),
  title: z.string().max(500).nullable().optional(),
  /** Thread that requested the preview, when known. */
  threadId: z.string().min(1).max(128).nullable().optional(),
  /** null = not observed yet */
  active: z.boolean().nullable().optional(),
});
export type BrowserPreviewSession = z.infer<typeof BrowserPreviewSession>;

export const DeviceKind = z.enum([
  "phone",
  "tablet",
  "simulator",
  "emulator",
  "desktop",
  "other",
]);
export type DeviceKind = z.infer<typeof DeviceKind>;

/** Target device for preview / remote console (USB, simulator, paired phone, …). */
export const DeviceTarget = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(200),
  kind: DeviceKind,
  /** Platform hint when known (ios, android, …). */
  platform: z.string().max(64).nullable().optional(),
  online: z.boolean().nullable().optional(),
});
export type DeviceTarget = z.infer<typeof DeviceTarget>;

/**
 * Saved multi-step agent workflow catalog entry.
 * Documentation-only until a workflow runner exists (stepCount is descriptive).
 */
export const WorkflowDefinition = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  /** Opaque step placeholders; real schema lands with the runner. */
  stepCount: z.number().int().min(0).max(10_000).default(0),
});
export type WorkflowDefinition = z.infer<typeof WorkflowDefinition>;

export const DictationStatus = z.enum([
  "idle",
  "listening",
  "processing",
  "error",
  "unavailable",
]);
export type DictationStatus = z.infer<typeof DictationStatus>;

/**
 * Voice dictation pipeline state.
 * Server reports `unavailable` (no mic) or `idle` when a desktop Speech shell is
 * detected — never `listening` until a real speech bridge exists.
 */
export const DictationState = z.object({
  status: DictationStatus,
  detail: z.string().nullable().optional(),
  /** Partial transcript while listening/processing; null when idle. */
  transcript: z.string().nullable().optional(),
});
export type DictationState = z.infer<typeof DictationState>;

/** Result of `threadGroups.list` — groups persist in SQLite. */
export const ThreadGroupsListResult = z.object({
  groups: z.array(ThreadGroup),
  implemented: z.literal(true),
});
export type ThreadGroupsListResult = z.infer<typeof ThreadGroupsListResult>;

/**
 * Result of `threadGroups.create` / `threadGroups.update`.
 * Unknown `threadIds` are skipped (not an error); see `skippedThreadIds`.
 */
export const ThreadGroupMutationResult = z.object({
  group: ThreadGroup,
  skippedThreadIds: z.array(z.string().min(1).max(128)).default([]),
});
export type ThreadGroupMutationResult = z.infer<typeof ThreadGroupMutationResult>;

/** Result of `threadGroups.delete`. */
export const ThreadGroupDeleteResult = z.object({
  id: z.string().min(1).max(128),
  deleted: z.literal(true),
});
export type ThreadGroupDeleteResult = z.infer<typeof ThreadGroupDeleteResult>;

/**
 * Result of `browser.preview`.
 * Sessions are tracked server-side; `opened` is true when the OS browser was launched.
 */
export const BrowserPreviewResult = z.object({
  sessions: z.array(BrowserPreviewSession),
  /** True when the URL was handed to the system browser (soft-fails to false). */
  opened: z.boolean(),
  /** URL that was opened / tracked for this call. */
  url: z.string().min(1).max(2048),
  implemented: z.literal(true),
});
export type BrowserPreviewResult = z.infer<typeof BrowserPreviewResult>;

/**
 * Result of `devices.list`.
 * Discovers iOS Simulator (simctl) + Android (adb) targets; soft-fails to empty when tools are missing.
 */
export const DevicesListResult = z.object({
  devices: z.array(DeviceTarget),
  implemented: z.literal(true),
});
export type DevicesListResult = z.infer<typeof DevicesListResult>;

/**
 * Result of `workflows.list`.
 * Catalog is live (built-ins and/or `workflows.json`); runner is still future work.
 */
export const WorkflowsListResult = z.object({
  workflows: z.array(WorkflowDefinition),
  implemented: z.literal(true),
});
export type WorkflowsListResult = z.infer<typeof WorkflowsListResult>;

/**
 * Result of `dictation.status`.
 * Honest status only — never fakes listening without a speech bridge.
 */
export const DictationStatusResult = z.object({
  state: DictationState,
  implemented: z.literal(true),
});
export type DictationStatusResult = z.infer<typeof DictationStatusResult>;
