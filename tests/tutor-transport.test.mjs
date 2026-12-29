import assert from "node:assert/strict";
import { chmod, link, mkdir, mkdtemp, open, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { decode } from "@toon-format/toon";
import { main as runCli } from "../electron/tutor-cli.mjs";
import { endpoint, listenBridge, requestBridge } from "../electron/tutor-transport.mjs";

const roots = [], endpoints = new Set();
after(async () => {
  for (const dir of endpoints) await rm(dir, { recursive: true, force: true }).catch(() => {});
  for (const root of roots) await rm(root, { recursive: true, force: true }).catch(() => {});
});
async function area() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-bridge-")));
  roots.push(root);
  endpoints.add(endpoint(root, "bridge").directory);
  return root;
}

// Answers the caller's requested size so the frame limit is what is under test, not the Glass store.
const broker = () => ({
  client(request, send) { send({ ok: true, blob: "x".repeat(Number(request.size ?? 0)) }); },
  stopWait() {}, bind() { return {}; }, unbind() { return 0; },
});

async function bridged(root, run) {
  const close = await listenBridge(root, broker());
  try { return await run(); }
  finally { await close(); await rm(endpoint(root).directory, { recursive: true, force: true }).catch(() => {}); }
}

test("a large Glass answer crosses the bridge instead of reading as a dead bridge", async () => {
  const root = await area();
  const state = await bridged(root, () => requestBridge(root, { size: 1_500_000 }, 10_000));
  assert.equal(state.ok, true);
  assert.equal(state.blob.length, 1_500_000);
});

test("a long TMPDIR still binds a reachable bridge", { skip: process.platform === "win32" }, async () => {
  const root = await area(), previous = process.env.TMPDIR;
  // sun_path holds 108 bytes on Linux, 104 on macOS: this TMPDIR alone leaves no room for the socket name.
  process.env.TMPDIR = path.join(root, "t".repeat(100));
  try {
    const place = endpoint(root, "glass");
    assert.ok(Buffer.byteLength(place.socket) < 104, place.socket);
    const close = await listenBridge(root, broker(), "glass");
    try { assert.equal((await requestBridge(root, { size: 2 }, 10_000, "glass")).blob, "xx"); }
    finally { await close(); await rm(place.directory, { recursive: true, force: true }).catch(() => {}); }
  } finally {
    if (previous === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previous;
  }
});

test("an answer past the frame limit names the size, never the bridge", async () => {
  const root = await area();
  await assert.rejects(bridged(root, () => requestBridge(root, { size: 3_000_000 }, 10_000)), error => {
    assert.doesNotMatch(error.message, /unavailable/);
    assert.match(error.message, /larger than 2048 KB/);
    return true;
  });
});

async function withStatHook(hook, run) {
  const sampleFile = path.join(await area(), "stat-hook");
  await writeFile(sampleFile, "x");
  const sample = await open(sampleFile, "r");
  const proto = Object.getPrototypeOf(sample);
  await sample.close();
  const original = proto.stat;
  proto.stat = async function (...args) {
    await hook();
    return original.apply(this, args);
  };
  try { return await run(); }
  finally { proto.stat = original; }
}

async function rawEndpoint(root, kind, token, onSocket) {
  const place = endpoint(root, kind);
  await mkdir(path.dirname(place.directory), { recursive: true, mode: 0o700 });
  await chmod(path.dirname(place.directory), 0o700);
  await mkdir(place.directory, { recursive: true, mode: 0o700 });
  await chmod(place.directory, 0o700);
  await unlink(place.socket).catch(() => {});
  await unlink(place.discovery).catch(() => {});
  const server = createServer({ pauseOnConnect: true }, onSocket);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(place.socket, () => { server.off("error", reject); resolve(); });
  });
  await chmod(place.socket, 0o600);
  await writeFile(place.discovery, JSON.stringify({ version: 1, pid: process.pid, vault: root, token }), { mode: 0o600 });
  await chmod(place.discovery, 0o600);
  return async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await unlink(place.discovery).catch(() => {});
    await unlink(place.socket).catch(() => {});
  };
}

async function cliCall(argv) {
  const lines = [], previousLog = console.log, previousCode = process.exitCode;
  console.log = (...args) => { lines.push(args.join(" ")); };
  process.exitCode = 0;
  try {
    await runCli(argv);
    return { status: process.exitCode || 0, output: lines.length ? decode(lines.join("\n")) : null };
  } finally {
    console.log = previousLog;
    process.exitCode = previousCode;
  }
}

test("closing Tutor and Glass bridges under polling clients always reads closed, never unavailable", { skip: process.platform === "win32" }, async () => {
  const sameVault = await area();
  let currentVault = sameVault, running = true, answered = 0, closed = 0;
  const liveBroker = () => ({
    client(request, send) { if (!request.wait) send({ ok: true }); },
    stopWait() {}, bind() { return {}; }, unbind() { return 0; },
  });
  const pollWorker = async (id, kind, wait) => {
    while (running) {
      const target = currentVault;
      const result = await requestBridge(target, { op: "poll", owner: `poller-${id}`, wait }, 5_000, kind);
      if (result === null) closed++;
      else {
        assert.equal(result.ok, true);
        answered++;
      }
    }
  };
  const workers = [
    ...Array.from({ length: 4 }, (_, index) => pollWorker(index, "bridge", false)),
    ...Array.from({ length: 2 }, (_, index) => pollWorker(index + 10, "bridge", true)),
    ...Array.from({ length: 4 }, (_, index) => pollWorker(index + 20, "glass", false)),
    ...Array.from({ length: 2 }, (_, index) => pollWorker(index + 30, "glass", true)),
  ];
  try {
    for (let cycle = 0; cycle < 80; cycle++) {
      const fresh = await area();
      currentVault = fresh;
      const closeTutor = await listenBridge(fresh, liveBroker(), "bridge");
      const closeGlass = await listenBridge(fresh, liveBroker(), "glass");
      await new Promise(resolve => setTimeout(resolve, 1));
      await Promise.all([closeTutor(), closeGlass()]);
    }
    currentVault = sameVault;
    for (let cycle = 0; cycle < 80; cycle++) {
      const closeTutor = await listenBridge(sameVault, liveBroker(), "bridge");
      const closeGlass = await listenBridge(sameVault, liveBroker(), "glass");
      if (cycle % 2 === 0) await new Promise(resolve => setImmediate(resolve));
      await Promise.all([closeTutor(), closeGlass()]);
    }
  } finally {
    running = false;
    await Promise.all(workers);
  }
  assert.ok(closed > 0, "polling hit closed bridges");
  assert.ok(answered > 0, "polling hit live bridges before close");
});

test("every closing stage returns closed (null) and never marks a mutating request delivered", { skip: process.platform === "win32" }, async () => {
  const token = "a".repeat(64);
  const requests = [
    { op: "poll", owner: "Tutor" },
    { op: "reply", id: "ask-1", text: "Answer" },
  ];
  for (const kind of ["bridge", "glass"]) {
    for (const payload of requests) {
      assert.equal(await requestBridge(await area(), payload, 3_000, kind), null);

      const missingDiscovery = await area();
      await (await listenBridge(missingDiscovery, broker(), kind))();
      assert.equal(await requestBridge(missingDiscovery, payload, 3_000, kind), null);

      const unlinkedRoot = await area(), unlinkedPlace = endpoint(unlinkedRoot, kind);
      const closeUnlinked = await listenBridge(unlinkedRoot, broker(), kind);
      let unlinkedOnce = false;
      try {
        const result = await withStatHook(async () => {
          if (unlinkedOnce) return;
          unlinkedOnce = true;
          await unlink(unlinkedPlace.discovery);
        }, () => requestBridge(unlinkedRoot, payload, 3_000, kind));
        assert.equal(result, null);
      } finally { await closeUnlinked(); }
      const probePath = path.join(unlinkedRoot, "nlink-probe");
      await writeFile(probePath, "x", { mode: 0o600 });
      const probeHandle = await open(probePath, "r");
      await unlink(probePath);
      const observedNlink = (await probeHandle.stat()).nlink;
      await probeHandle.close();
      assert.equal(observedNlink, 0);

      const missingSocket = await area(), socketPlace = endpoint(missingSocket, kind);
      const closeSocketTest = await rawEndpoint(missingSocket, kind, token, socket => socket.destroy());
      await unlink(socketPlace.socket);
      try { assert.equal(await requestBridge(missingSocket, payload, 3_000, kind), null); }
      finally { await closeSocketTest(); }

      // libuv unlinks a Unix socket on server.close(); keeping a hard link preserves the dead socket inode (ECONNREFUSED).
      const refusedRoot = await area(), refusedPlace = endpoint(refusedRoot, kind);
      const closeRefused = await rawEndpoint(refusedRoot, kind, token, socket => socket.destroy());
      const keptSocket = `${refusedPlace.socket}.dead`;
      await link(refusedPlace.socket, keptSocket);
      await closeRefused();
      await writeFile(refusedPlace.discovery, JSON.stringify({ version: 1, pid: process.pid, vault: refusedRoot, token }), { mode: 0o600 });
      await link(keptSocket, refusedPlace.socket);
      await unlink(keptSocket);
      try { assert.equal(await requestBridge(refusedRoot, payload, 3_000, kind), null); }
      finally {
        await unlink(refusedPlace.discovery).catch(() => {});
        await unlink(refusedPlace.socket).catch(() => {});
      }

      const staleTokenRoot = await area(), stalePlace = endpoint(staleTokenRoot, kind);
      const closeNewGen = await listenBridge(staleTokenRoot, broker(), kind);
      const newDiscovery = await open(stalePlace.discovery, "r");
      const newJson = await newDiscovery.readFile("utf8");
      await newDiscovery.close();
      let swapped = false;
      try {
        await writeFile(stalePlace.discovery, JSON.stringify({ version: 1, pid: process.pid, vault: staleTokenRoot, token }), { mode: 0o600 });
        const sample = await open(stalePlace.discovery, "r");
        const proto = Object.getPrototypeOf(sample);
        await sample.close();
        const origReadFile = proto.readFile;
        proto.readFile = async function (...args) {
          const content = await origReadFile.apply(this, args);
          if (!swapped) {
            swapped = true;
            await writeFile(stalePlace.discovery, newJson, { mode: 0o600 });
          }
          return content;
        };
        try { assert.equal(await requestBridge(staleTokenRoot, payload, 3_000, kind), null); }
        finally { proto.readFile = origReadFile; }
      } finally { await closeNewGen(); }

      // Unread bytes left in a pauseOnConnect socket's kernel queue force ECONNRESET instead of clean EOF on destroy.
      const resetRoot = await area();
      const closeReset = await rawEndpoint(resetRoot, kind, token, socket => {
        setTimeout(() => socket.destroy(), 15);
      });
      try { assert.equal(await requestBridge(resetRoot, payload, 3_000, kind), null); }
      finally { await closeReset(); }

      const eofRoot = await area();
      const closeEof = await rawEndpoint(eofRoot, kind, token, socket => {
        socket.on("data", () => socket.destroy());
        socket.resume();
      });
      try { assert.equal(await requestBridge(eofRoot, payload, 3_000, kind), null); }
      finally { await closeEof(); }

      for (const endMode of ["reset", "eof"]) {
        const truncRoot = await area();
        const closeTrunc = await rawEndpoint(truncRoot, kind, token, socket => {
          if (endMode === "eof") {
            socket.on("data", () => { socket.write('{"status":"do'); socket.end(); });
            socket.resume();
          } else {
            socket.write('{"status":"do');
            setTimeout(() => socket.destroy(), 15);
          }
        });
        try {
          await assert.rejects(requestBridge(truncRoot, payload, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
        } finally { await closeTrunc(); }
      }
    }

    const okRoot = await area();
    const closeOk = await rawEndpoint(okRoot, kind, token, socket => {
      socket.on("data", () => socket.end('{"status":"done"}\n'));
      socket.resume();
    });
    try { assert.deepEqual(await requestBridge(okRoot, { op: "reply", id: "ask-1", text: "Answer" }, 3_000, kind), { status: "done" }); }
    finally { await closeOk(); }
  }

  const cliRoot = await area();
  const closeCliTutor = await rawEndpoint(cliRoot, "bridge", token, socket => { setTimeout(() => socket.destroy(), 15); });
  const closeCliGlass = await rawEndpoint(cliRoot, "glass", token, socket => { setTimeout(() => socket.destroy(), 15); });
  try {
    assert.deepEqual(await cliCall(["poll", "--vault", cliRoot]), { status: 0, output: { app: "closed", asks: [] } });
    const foldPoll = await cliCall(["fold", "poll", "--vault", cliRoot]);
    assert.equal(foldPoll.status, 1);
    assert.equal(foldPoll.output.code, "FOLD_APP_CLOSED");
    assert.doesNotMatch(foldPoll.output.error, /unavailable/i);

    const directReply = await cliCall(["reply", "ask-1", "--vault", cliRoot, "--text", "Answer"]);
    assert.equal(directReply.status, 1);
    assert.match(directReply.output.error, /not running/);

    const pollWithReply = await cliCall(["poll", "--vault", cliRoot, "--reply-to", "ask-1", "--agent-reply", "Answer"]);
    assert.equal(pollWithReply.status, 1);
    assert.match(pollWithReply.output.error, /not running/);

    const foldReply = await cliCall(["fold", "reply", "0123456789ab", "--vault", cliRoot, "--json", "{}"]);
    assert.equal(foldReply.status, 1);
    assert.equal(foldReply.output.code, "FOLD_APP_CLOSED");
  } finally {
    await closeCliTutor();
    await closeCliGlass();
  }
});

test("unsafe bridge directories, discovery files and sockets are still refused", { skip: process.platform === "win32" }, async () => {
  const token = "b".repeat(64);
  for (const kind of ["bridge", "glass"]) {
    const badDirRoot = await area(), badDirPlace = endpoint(badDirRoot, kind);
    const closeBadDir = await rawEndpoint(badDirRoot, kind, token, socket => socket.destroy());
    await chmod(badDirPlace.directory, 0o755);
    try {
      await assert.rejects(requestBridge(badDirRoot, { op: "poll" }, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
    } finally {
      await chmod(badDirPlace.directory, 0o700).catch(() => {});
      await closeBadDir();
    }

    const badModeRoot = await area(), badModePlace = endpoint(badModeRoot, kind);
    const closeBadMode = await rawEndpoint(badModeRoot, kind, token, socket => socket.destroy());
    await chmod(badModePlace.discovery, 0o644);
    try {
      await assert.rejects(requestBridge(badModeRoot, { op: "poll" }, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
      let unlinked = false;
      await assert.rejects(withStatHook(async () => {
        if (unlinked) return;
        unlinked = true;
        await unlink(badModePlace.discovery);
      }, () => requestBridge(badModeRoot, { op: "poll" }, 3_000, kind)), /Local Tutor bridge is unavailable in this vault\./);
    } finally { await closeBadMode(); }

    const hardLinkRoot = await area(), hardLinkPlace = endpoint(hardLinkRoot, kind);
    const closeHardLink = await rawEndpoint(hardLinkRoot, kind, token, socket => socket.destroy());
    const extraLink = `${hardLinkPlace.discovery}.hard`;
    await link(hardLinkPlace.discovery, extraLink);
    try {
      await assert.rejects(requestBridge(hardLinkRoot, { op: "poll" }, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
    } finally {
      await unlink(extraLink).catch(() => {});
      await closeHardLink();
    }

    const symlinkRoot = await area(), symlinkPlace = endpoint(symlinkRoot, kind);
    const closeSymlink = await rawEndpoint(symlinkRoot, kind, token, socket => socket.destroy());
    const realTarget = path.join(symlinkRoot, "target.json");
    await writeFile(realTarget, JSON.stringify({ version: 1, pid: process.pid, vault: symlinkRoot, token }), { mode: 0o600 });
    await unlink(symlinkPlace.discovery);
    await symlink(realTarget, symlinkPlace.discovery);
    try {
      await assert.rejects(requestBridge(symlinkRoot, { op: "poll" }, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
    } finally { await closeSymlink(); }

    const badSockRoot = await area(), badSockPlace = endpoint(badSockRoot, kind);
    const closeBadSock = await rawEndpoint(badSockRoot, kind, token, socket => socket.destroy());
    await chmod(badSockPlace.socket, 0o666);
    try {
      await assert.rejects(requestBridge(badSockRoot, { op: "poll" }, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
      await closeBadSock();
      await writeFile(badSockPlace.discovery, JSON.stringify({ version: 1, pid: process.pid, vault: badSockRoot, token }), { mode: 0o600 });
      await writeFile(badSockPlace.socket, "not-a-socket", { mode: 0o600 });
      await assert.rejects(requestBridge(badSockRoot, { op: "poll" }, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
    } finally { await closeBadSock(); }

    const unauthRoot = await area();
    const closeUnauth = await listenBridge(unauthRoot, broker(), kind);
    await writeFile(endpoint(unauthRoot, kind).discovery, JSON.stringify({ version: 1, pid: process.pid, vault: unauthRoot, token }), { mode: 0o600 });
    try {
      await assert.rejects(requestBridge(unauthRoot, { op: "poll" }, 3_000, kind), /Unauthorized Tutor bridge request\./);
    } finally { await closeUnauth(); }
  }

  const realGetuid = process.getuid, realUid = realGetuid(), otherUid = realUid + 1;
  const wrongOwnerRoot = await area(), previousTmp = process.env.TMPDIR;
  const shortTmp = await mkdtemp(path.join("/tmp", "omb-"));
  roots.push(shortTmp);
  process.env.TMPDIR = shortTmp;
  process.getuid = () => otherUid;
  let foreignTransport;
  try {
    foreignTransport = await import(`../electron/tutor-transport.mjs?uid=${otherUid}`);
  } finally {
    process.getuid = realGetuid;
  }
  try {
    for (const kind of ["bridge", "glass"]) {
      const foreignPlace = foreignTransport.endpoint(wrongOwnerRoot, kind);
      endpoints.add(foreignPlace.directory);
      await mkdir(foreignPlace.directory, { recursive: true, mode: 0o700 });
      await chmod(path.dirname(foreignPlace.directory), 0o700);
      await chmod(foreignPlace.directory, 0o700);
      await writeFile(foreignPlace.discovery, JSON.stringify({ version: 1, pid: process.pid, vault: wrongOwnerRoot, token }), { mode: 0o600 });
      await assert.rejects(foreignTransport.requestBridge(wrongOwnerRoot, { op: "poll" }, 3_000, kind), /Local Tutor bridge is unavailable in this vault\./);
    }
  } finally {
    if (previousTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTmp;
  }
});
