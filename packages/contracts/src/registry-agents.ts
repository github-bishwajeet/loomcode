import { z } from "zod";

/**
 * Wave 2 — ACP registry agents (Pi, Kiro, fx, …).
 *
 * `ProviderId` stays a closed enum while first-party adapters own thread storage and the UI.
 * Extension plan (do not widen `Thread.provider` until a migration is deliberate):
 * 1. Ship each registry agent as `createAcpProvider(spec)` in apps/server (see providers/REGISTRY.md).
 * 2. Add its slug to `ProviderId` only when threads may select it like Claude/Codex.
 * 3. Until then, surface registry-only agents via future `registryAgents.list` using `AcpAgentId`
 *    (not `provider: ProviderId | z.string()`, which would weaken validation on existing commands).
 */
export const AcpAgentId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/, "Lowercase slug (e.g. pi, kiro, fx)");
export type AcpAgentId = z.infer<typeof AcpAgentId>;

/**
 * Slugs reserved for Wave 2 parallel tracks that are not yet `ProviderId` members.
 * `pi` / `kiro` / `fx` / `grok` / `muse` / `agy` shipped as first-party providers —
 * none remain planned.
 */
export type PlannedAcpAgentId = never;
/** Runtime schema: no planned ACP agents remain. Reintroduce with `z.enum([...])` when needed. */
export const PlannedAcpAgentId = z.never();

/** How Rig will register an external ACP binary before it becomes a `ProviderId`. */
export const RegistryAgentDescriptor = z.object({
  id: AcpAgentId,
  displayName: z.string().min(1).max(120),
  /** CLI name or absolute path (resolved via PATH at detect time). */
  command: z.string().min(1).max(512),
  /** Arguments that put the process into ACP mode (appended before session routing). */
  acpArgs: z.array(z.string().max(200)).max(32).default([]),
});
export type RegistryAgentDescriptor = z.infer<typeof RegistryAgentDescriptor>;
