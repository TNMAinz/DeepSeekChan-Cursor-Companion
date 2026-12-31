import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applySettingsTheme, readStoredSettingsTheme } from "./theme";

applySettingsTheme(readStoredSettingsTheme());

const container = document.getElementById("root");
if (!container) {
  throw new Error("Settings root element was not found.");
}

createRoot(container).render(<App />);
