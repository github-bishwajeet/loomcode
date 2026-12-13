import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { connect, request } from "./lib/connection";
import { desktop } from "./lib/desktop";
import { RigClerkProvider } from "./lib/clerk";
import "./lib/settings"; // applies the theme before the first paint
import { installShortcuts } from "./lib/shortcuts";
import { get } from "./store";
import "./index.css";

if (desktop) document.documentElement.classList.add("desktop", `desktop-${desktop.platform}`);
connect();
installShortcuts();

/** When Rig comes back to the foreground, re-check agent sign-in without waiting for the poll. */
let focusRefresh: ReturnType<typeof setTimeout> | undefined;
window.addEventListener("focus", () => {
  clearTimeout(focusRefresh);
  focusRefresh = setTimeout(() => {
    if (get().status !== "connected") return;
    void request({ type: "providers.list", refresh: true }).catch(() => {});
  }, 400);
});

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <RigClerkProvider>
      <App />
    </RigClerkProvider>
  </StrictMode>,
);
