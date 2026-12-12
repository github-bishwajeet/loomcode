import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { connect } from "./lib/connection";
import { desktop } from "./lib/desktop";
import "./lib/settings"; // applies the theme before the first paint
import { installShortcuts } from "./lib/shortcuts";
import "./index.css";

if (desktop) document.documentElement.classList.add("desktop", `desktop-${desktop.platform}`);
connect();
installShortcuts();
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
