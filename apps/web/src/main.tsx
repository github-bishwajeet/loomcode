import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { connect } from "./lib/connection";
import { desktop } from "./lib/desktop";
import "./index.css";

if (desktop) document.documentElement.classList.add("desktop", `desktop-${desktop.platform}`);
connect();
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
