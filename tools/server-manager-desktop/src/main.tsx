import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IntegratedApp } from "./IntegratedApp";
import { ConfirmationProvider } from "./DesktopUI";
import "./integrated.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode><ConfirmationProvider><IntegratedApp /></ConfirmationProvider></StrictMode>,
);
