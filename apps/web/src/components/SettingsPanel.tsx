import type { ApprovalMode, ProviderId } from "@rigcode/contracts";
import { FolderOpen, Monitor, Moon, RotateCw, Sun } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { desktop } from "../lib/desktop";
import { displayName } from "../lib/providers";
import {
  notificationsAllowed,
  setSetting,
  type Theme,
  type UserMessageSide,
  useSettings,
} from "../lib/settings";
import { listSpeechVoices, speakText } from "../lib/speech";
import { SHORTCUTS } from "../lib/shortcuts";
import { useRig } from "../store";
import { MobilePairingSettings } from "./MobilePairing";
import { ProviderIcon } from "./ProviderIcon";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {title}
      </h2>
      <div className="divide-y rounded-xl border bg-card/60">{children}</div>
    </section>
  );
}

function Row(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 px-4 py-3">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{props.label}</div>
        {props.hint && <div className="mt-0.5 text-xs text-muted-foreground">{props.hint}</div>}
      </div>
      <div className="shrink-0">{props.children}</div>
    </div>
  );
}

function ReadAloudSettings() {
  const s = useSettings();
  const [voices, setVoices] = useState(() => listSpeechVoices());

  useEffect(() => {
    if (typeof speechSynthesis === "undefined") return;
    const refresh = () => setVoices(listSpeechVoices());
    refresh();
    speechSynthesis.addEventListener("voiceschanged", refresh);
    return () => speechSynthesis.removeEventListener("voiceschanged", refresh);
  }, []);

  const preview = () => {
    speakText("Hi — this is how Rig will read replies aloud.", {
      voiceURI: s.readAloudVoice,
      rate: s.readAloudRate,
    });
  };

  if (typeof speechSynthesis === "undefined") {
    return (
      <Row label="Voice" hint="Read aloud isn't available in this browser.">
        <span className="text-xs text-muted-foreground">Unavailable</span>
      </Row>
    );
  }

  return (
    <>
      <Row
        label="Voice"
        hint="Prefers natural system voices. Pick Enhanced/Premium ones in macOS if you hear a robotic tone."
      >
        <Select
          value={s.readAloudVoice ?? "auto"}
          onValueChange={(v) => setSetting("readAloudVoice", v === "auto" ? null : v)}
        >
          <SelectTrigger size="sm" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">Most natural (auto)</SelectItem>
            {voices.map((v) => (
              <SelectItem key={v.voiceURI} value={v.voiceURI}>
                {v.name}
                {v.lang ? ` · ${v.lang}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      <Row label="Speed" hint="A touch slower usually sounds more human.">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={String(s.readAloudRate)}
          onValueChange={(v) => v && setSetting("readAloudRate", Number(v))}
        >
          <ToggleGroupItem value="0.9" className="px-3">
            Slow
          </ToggleGroupItem>
          <ToggleGroupItem value="0.96" className="px-3">
            Natural
          </ToggleGroupItem>
          <ToggleGroupItem value="1.05" className="px-3">
            Fast
          </ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Row label="Preview">
        <Button variant="outline" size="sm" onClick={preview}>
          Play sample
        </Button>
      </Row>
    </>
  );
}

/** Rig's preferences. Stored on this Mac (in the app's local storage). */
export function SettingsPanel() {
  const s = useSettings();
  const providers = useRig((st) => st.providers);
  const server = useRig((st) => st.server);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-2xl px-6 py-8">
        <h1 className="text-lg font-semibold">Settings</h1>
        <p className="mt-1 mb-6 text-[13px] text-muted-foreground">
          These apply to new threads and to this Mac. Each thread can still change its own agent,
          model and approval mode.
        </p>

        <Section title="New threads">
          <Row label="Agent" hint="Who new threads start with.">
            <Select
              value={s.defaultProvider ?? "last"}
              onValueChange={(v) =>
                setSetting("defaultProvider", v === "last" ? null : (v as ProviderId))
              }
            >
              <SelectTrigger size="sm" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="last">The last one used</SelectItem>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id} disabled={!p.ready}>
                    <ProviderIcon id={p.id} size={14} />
                    {displayName(p, p.id)}
                    {!p.ready && " (not set up)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row
            label="Approvals"
            hint="Ask first: the agent asks before edits and commands. Auto-approve: it just does them."
          >
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={s.defaultMode}
              onValueChange={(v) => v && setSetting("defaultMode", v as ApprovalMode)}
            >
              <ToggleGroupItem value="ask" className="px-3">
                Ask first
              </ToggleGroupItem>
              <ToggleGroupItem value="auto" className="px-3">
                Auto-approve
              </ToggleGroupItem>
            </ToggleGroup>
          </Row>
        </Section>

        <Section title="Appearance">
          <Row label="Theme">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={s.theme}
              onValueChange={(v) => v && setSetting("theme", v as Theme)}
            >
              <ToggleGroupItem value="dark" className="px-3">
                <Moon /> Dark
              </ToggleGroupItem>
              <ToggleGroupItem value="light" className="px-3">
                <Sun /> Light
              </ToggleGroupItem>
              <ToggleGroupItem value="system" className="px-3">
                <Monitor /> System
              </ToggleGroupItem>
            </ToggleGroup>
          </Row>
          <Row label="Your messages" hint="Where your chat bubbles sit in a thread.">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={s.userMessageSide}
              onValueChange={(v) => v && setSetting("userMessageSide", v as UserMessageSide)}
            >
              <ToggleGroupItem value="left" className="px-3">
                Left
              </ToggleGroupItem>
              <ToggleGroupItem value="right" className="px-3">
                Right
              </ToggleGroupItem>
            </ToggleGroup>
          </Row>
        </Section>

        <Section title="Read aloud">
          <ReadAloudSettings />
        </Section>

        <Section title="Notifications">
          <Row
            label="Notify me"
            hint="When an agent finishes or needs your approval while Rig isn't the app in front."
          >
            <Switch
              checked={s.notify}
              onCheckedChange={async (on) => {
                if (on && !(await notificationsAllowed()))
                  toast.error("Notifications are turned off for Rig in System Settings.");
                setSetting("notify", on);
              }}
            />
          </Row>
          <Row label="Play a sound" hint="A short chime with each notification.">
            <Switch
              checked={s.sound}
              disabled={!s.notify}
              onCheckedChange={(on) => setSetting("sound", on)}
            />
          </Row>
        </Section>

        <Section title="Mobile">
          <MobilePairingSettings />
        </Section>

        <Section title="Keyboard shortcuts">
          {SHORTCUTS.map((k) => (
            <Row key={k.label} label={k.label}>
              <span className="flex gap-1">
                {k.keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </span>
            </Row>
          ))}
        </Section>

        <Section title="About">
          <Row
            label={`Rig Beta${server?.version ? ` ${server.version}` : ""}`}
            hint="Beta build — updates download on their own."
          >
            {desktop?.updates && (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const st = await desktop?.updates?.check();
                  if (st?.status === "current") toast("Rig is up to date.");
                  else if (st?.status === "error") toast.error(st.message);
                  else if (st?.status === "downloading" || st?.status === "ready")
                    toast(`Rig ${st.version} is on its way.`);
                }}
              >
                <RotateCw /> Check for updates
              </Button>
            )}
          </Row>
          {server?.dataDir && (
            <Row label="Data folder" hint={server.dataDir}>
              {desktop?.revealData && (
                <Button variant="outline" size="sm" onClick={() => void desktop?.revealData?.()}>
                  <FolderOpen /> Show in Finder
                </Button>
              )}
            </Row>
          )}
        </Section>
      </div>
    </div>
  );
}
