import "./excalidraw-env";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./styles.css";
import "./features.css";
import "./extensions.css";
import "./omarkie.css";
import "./scrollbars.css";
import { installScrollbars } from "./scrollbars";
import { installTooltips } from "./tooltip";
performance.mark("omarkie:renderer-bundle-evaluated");
installScrollbars(document);
ReactDOM.createRoot(document.getElementById("root")!).render(<ErrorBoundary><App /></ErrorBoundary>);
installTooltips();
// Browser builds work offline after the first visit; desktop hosts load from disk and never register it.
if (!window.desktop && import.meta.env.PROD && "serviceWorker" in navigator && window.isSecureContext)
  void navigator.serviceWorker.register("./sw.js").catch(error => console.warn("Offline cache unavailable:", error));
