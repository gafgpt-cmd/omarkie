import { Component, type ErrorInfo, type ReactNode } from "react";
import { t } from "../i18n";

// An error React cannot render past would otherwise unmount the whole app and leave a blank window.
// This shows what failed with a way back, and hands the stack to the main-process log.
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    const report = `${error instanceof Error ? error.stack || error.message : String(error)}\n${info.componentStack ?? ""}`;
    console.error("Omarkie renderer error", report);
    try { window.desktop?.reportError?.(report); } catch { /* the log is best effort */ }
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <main className="renderer-error" role="alert" data-renderer-error>
      <h1>{t("Omarkie stopped drawing this window")}</h1>
      <p>{t("An error interrupted the view. Saved notes are untouched; reload the window to continue.")}</p>
      <pre>{error.message}</pre>
      <div className="renderer-error-actions">
        <button type="button" onClick={() => window.desktop?.reloadWindow ? window.desktop.reloadWindow() : location.reload()}>{t("重新载入")}</button>
      </div>
    </main>;
  }
}
