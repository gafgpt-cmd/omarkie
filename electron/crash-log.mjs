// Crashes and unhandled errors the app cannot show in place leave a trace in the main-process log (the same console.error
// sink as the renderer error boundary's "Omarkie renderer error" lines); nothing is uploaded anywhere.
// An uncaught exception is logged and the app keeps running, as Electron does without a handler but without its error dialog,
// which blocks a headless run.
export function installCrashLogging({ app, crashReporter, processEvents = process, log = console.error }) {
  // Crash dumps stay in the crashpad directory under the app's data; uploadToServer false is what keeps them local.
  crashReporter.start({ uploadToServer: false, compress: true });
  const describe = value => value instanceof Error ? value.stack || value.message : String(value);
  processEvents.on("unhandledRejection", reason => log(`Omarkie unhandled rejection: ${describe(reason)}`));
  processEvents.on("uncaughtException", error => log(`Omarkie uncaught exception: ${describe(error)}`));
  app.on("render-process-gone", (_event, contents, details) => { if (details.reason !== "clean-exit") log(`Omarkie render process gone (${details.reason}, exit ${details.exitCode}): ${contents.getURL()}`); });
  app.on("child-process-gone", (_event, details) => { if (details.reason !== "clean-exit") log(`Omarkie ${details.type} process gone (${details.reason}, exit ${details.exitCode})`); });
}
