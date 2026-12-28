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
import { keepOffline, keepToThisSite, takeWaitingUpdate } from "./webPage";
performance.mark("omarkie:renderer-bundle-evaluated");
installScrollbars(document);
function start() {
  ReactDOM.createRoot(document.getElementById("root")!).render(<ErrorBoundary><App /></ErrorBoundary>);
  installTooltips();
}
// Browser builds work offline after the first visit; desktop hosts load from disk and never register a worker.
if (window.desktop || !import.meta.env.PROD) start();
else {
  keepToThisSite();
  if (!("serviceWorker" in navigator) || !window.isSecureContext) start();
  else void takeWaitingUpdate().catch(() => false).then(updated => {
    if (updated) { location.reload(); return; }
    start();
    void keepOffline(import.meta.url).catch(error => console.warn("Offline cache unavailable:", error));
  });
}
