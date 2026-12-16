/**
 * Wave 3 mobile push — local device registry only.
 * Persists tokens in SQLite; never calls APNs, FCM, or any Apple/Google API.
 */
import type {
  PushPlatform,
  PushRegisterResult,
  PushStatusResult,
  PushTestResult,
  PushUnregisterResult,
} from "@rigcode/contracts";
import type { Store } from "./store.js";

const LOCAL_DETAIL =
  "Local push device registry only — notifications are not sent to Apple (APNs) or Google (FCM) yet.";

/** List registered devices. Delivery backends remain unimplemented. */
export function pushStatus(store: Store, _opts?: { refresh?: boolean }): PushStatusResult {
  void _opts?.refresh;
  return {
    devices: store.listPushDevices(),
    implemented: true,
    delivery: "local_registry",
    detail: LOCAL_DETAIL,
  };
}

/** Register or upsert a device token. Never contacts Apple/Google. */
export function pushRegister(
  store: Store,
  opts: { platform: PushPlatform; token: string },
): PushRegisterResult {
  const { device, created } = store.registerPushDevice(opts.platform, opts.token);
  return { device, created, implemented: true };
}

/** Remove a device by id. Throws if missing (caller maps to UserError). */
export function pushUnregister(store: Store, opts: { deviceId: string }): PushUnregisterResult {
  const deleted = store.deletePushDevice(opts.deviceId);
  if (!deleted) {
    throw new Error(`Push device ${opts.deviceId} not found`);
  }
  return { deviceId: opts.deviceId, deleted: true, implemented: true };
}

/**
 * Local would-send simulation — builds a payload preview per registered device.
 * `sent` is always false; no network calls.
 */
export function pushTest(
  store: Store,
  opts?: { title?: string; body?: string },
): PushTestResult {
  const title = (opts?.title?.trim() || "Rig").slice(0, 200);
  const body = (opts?.body?.trim() || "Test notification (local only — not delivered).").slice(
    0,
    2000,
  );
  const devices = store.listPushDevices();
  return {
    wouldSend: devices.map((d) => ({
      deviceId: d.id,
      platform: d.platform,
      title,
      body,
    })),
    sent: false,
    implemented: true,
    detail:
      devices.length === 0
        ? "No registered devices — register with push.register first. Still no APNs/FCM."
        : LOCAL_DETAIL,
  };
}
