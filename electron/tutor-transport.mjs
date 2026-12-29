import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createConnection, createServer } from "node:net";
import os from "node:os";
import path from "node:path";

const uid = process.getuid?.(), win = uid === undefined;
const missing = error => { if (error.code !== "ENOENT") throw error; return null; };
const info = file => lstat(file).catch(missing);
const ownerOnly = (stat, mask) => win || stat.uid === uid && (stat.mode & 0o777) === mask;
const frameLimit = 2 * 1024 * 1024, pollTimeout = 90_000;
const closingCodes = new Set(["ENOENT", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ECONNABORTED", "EOF"]);
const symlinkCodes = new Set(["ELOOP", "EMLINK", "EFTYPE"]);
const unavailable = () => new Error("Local Tutor bridge is unavailable in this vault.");
let flock;

export function endpoint(root, kind = "bridge") {
  const key = createHash("sha256").update(root).digest("hex");
  const under = base => path.join(base, `omarkie-${uid ?? "user"}`, key.slice(0, 32));
  // A long TMPDIR overflows the Unix socket path limit; /tmp is the same short place for the app and every CLI.
  let directory = under(os.tmpdir());
  if (!win && Buffer.byteLength(path.join(directory, `${kind}.sock`)) >= 104) directory = under("/tmp");
  return { directory, discovery: path.join(directory, `${kind}.json`), lock: path.join(directory, `${kind}.lock`),
    socket: win ? `\\\\.\\pipe\\omarkie-${key}${kind === "bridge" ? "" : `-${kind}`}` : path.join(directory, `${kind}.sock`) };
}

async function privateDirectory(directory, create) {
  for (const target of [path.dirname(directory), directory]) {
    if (create) await mkdir(target, { mode: 0o700 }).catch(error => { if (error.code !== "EEXIST") throw error; });
    const stat = await info(target);
    if (!stat) return false;
    if (!stat.isDirectory() || !ownerOnly(stat, 0o700)) throw unavailable();
  }
  return true;
}

async function configuration(root, place) {
  if (!await privateDirectory(place.directory, false)) return null;
  if (win) {
    const entry = await info(place.discovery);
    if (!entry) return null;
    if (!entry.isFile()) throw unavailable();
  }
  const handle = await open(place.discovery, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)).catch(error => {
    if (error.code === "ENOENT") return null;
    if (symlinkCodes.has(error.code)) throw unavailable();
    throw error;
  });
  if (!handle) return null;
  try {
    const meta = await handle.stat();
    // Check type, hard-link count and owner/mode before allowing nlink 0 from a concurrent unlink on close.
    if (!meta.isFile() || meta.nlink > 1 || !ownerOnly(meta, 0o600) || meta.size > 16_384) throw unavailable();
    if (meta.nlink === 0) return null;
    let value;
    try { value = JSON.parse(await handle.readFile("utf8")); } catch { throw unavailable(); }
    if (value.version !== 1 || value.vault !== root || !/^[a-f0-9]{64}$/.test(value.token)) throw unavailable();
    return value;
  } finally { await handle.close(); }
}

export async function endpointExists(root, kind = "bridge") {
  const place = endpoint(root, kind);
  return await privateDirectory(place.directory, false) && !!(await info(place.discovery));
}

function frame(socket, accept, invalid) {
  let buffer = [], size = 0;
  function receive(chunk) {
    const end = chunk.indexOf(10);
    size += end < 0 ? chunk.length : end;
    if (size > frameLimit || end >= 0 && end !== chunk.length - 1) { socket.off("data", receive); return invalid(); }
    buffer.push(end < 0 ? chunk : chunk.subarray(0, end));
    if (end < 0) return;
    socket.off("data", receive);
    let data;
    try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(buffer, size))); }
    catch { return invalid(); }
    buffer = [];
    accept(data);
  }
  socket.on("data", receive);
}

export async function requestBridge(root, input, timeout, kind = "bridge", signal) {
  if (signal?.aborted) throw Object.assign(new Error("Bridge request aborted."), { name: "AbortError" });
  const place = endpoint(root, kind), config = await configuration(root, place);
  if (!config) return null;
  if (!win) {
    const stat = await info(place.socket);
    if (!stat) return null;
    if (!stat.isSocket() || !ownerOnly(stat, 0o600)) throw unavailable();
  }
  if (signal?.aborted) throw Object.assign(new Error("Bridge request aborted."), { name: "AbortError" });
  const outcome = await new Promise((resolve, reject) => {
    const socket = createConnection(place.socket);
    let received = false, settled = false;
    function onAbort() { finish(Object.assign(new Error("Bridge request aborted."), { name: "AbortError" }), null); }
    function finish(error, result) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      socket.destroy();
      error ? reject(error) : resolve(result);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    socket.once("data", () => { received = true; });
    socket.once("connect", () => { socket.write(`${JSON.stringify({ ...input, token: config.token })}\n`); });
    socket.on("error", error => finish(!received && closingCodes.has(error.code) ? null : unavailable(), null));
    socket.once("close", () => finish(received ? unavailable() : null, null));
    socket.setTimeout(timeout, () => finish(new Error("Local Tutor bridge did not respond.")));
    frame(socket, response => finish(null, { response }), () => finish(unavailable()));
  });
  if (!outcome) return null;
  const { response } = outcome;
  if (typeof response?.error === "string") {
    if (response.error === "Unauthorized Tutor bridge request." && (await configuration(root, place))?.token !== config.token) return null;
    // The broker's answer rides on the error, so a caller can read the code the broker named.
    throw Object.assign(new Error(response.error), { response });
  }
  return response;
}

export async function listenBridge(root, broker, kind = "bridge") {
  const place = endpoint(root, kind), label = kind === "bridge" ? "Tutor" : "Glass";
  if (!win && Buffer.byteLength(place.socket) >= 104) throw new Error(`The temporary directory path is too long for the ${label} socket.`);
  await privateDirectory(place.directory, true);
  let lock, owned = false, discovery = false;
  const sockets = new Set(), code = randomBytes(32), encoded = code.toString("hex");
  const server = createServer(socket => {
    if (sockets.size >= 24) { socket.destroy(); return; }
    sockets.add(socket);
    const waitId = randomBytes(16).toString("hex");
    socket.on("error", () => socket.destroy());
    socket.once("close", () => { sockets.delete(socket); broker.stopWait(waitId, false); });
    const drop = () => socket.destroy();
    socket.setTimeout(3_000, drop);
    // A frame past the limit would read as "bridge unavailable" on the client; name the real cause.
    const result = packet => {
      if (socket.destroyed) return;
      const frame = `${JSON.stringify(packet)}\n`;
      socket.end(Buffer.byteLength(frame) > frameLimit
        ? `${JSON.stringify({ error: `That Glass answer is larger than ${Math.round(frameLimit / 1024)} KB and cannot cross the local bridge.` })}\n`
        : frame);
    };
    frame(socket, request => {
      if (!request || typeof request.token !== "string" || !/^[a-f0-9]{64}$/.test(request.token) || !timingSafeEqual(code, Buffer.from(request.token, "hex"))) {
        result({ error: "Unauthorized Tutor bridge request." }); return;
      }
      // The pre-auth limit must not fire first: it would close the socket before the broker's empty answer is sent.
      socket.off("timeout", drop);
      socket.setTimeout(pollTimeout, () => { broker.stopWait(waitId, true); if (!socket.writableEnded) socket.destroy(); });
      broker.client(request, result, waitId);
    }, () => result({ error: "Invalid Tutor bridge frame." }));
  });
  async function close() {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (discovery) await unlink(place.discovery).catch(missing);
    if (owned && !win) await unlink(place.socket).catch(missing);
    await lock?.close();
  }
  try {
    if (!win) {
      lock = await open(place.lock, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
      const meta = await lock.stat();
      if (!meta.isFile() || meta.nlink !== 1 || !ownerOnly(meta, 0o600)) throw unavailable();
      flock ??= import("koffi").then(({ default: koffi }) => koffi.load(null).func("int flock(int fd, int operation)"));
      if ((await flock)(lock.fd, 2 | 4) !== 0) throw new Error(`Another Omarkie process owns the ${label} bridge for this vault.`);
      owned = true;
      const previous = await info(place.socket);
      if (previous && (!previous.isSocket() || previous.uid !== uid)) throw unavailable();
      if (previous) await unlink(place.socket);
    }
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      // bind(2) runs synchronously inside server.listen; 0o177 avoids a brief 0o755 socket during same-vault reopen.
      let mask;
      if (!win) try { mask = process.umask(0o177); } catch { /* worker threads cannot change process umask */ }
      try { server.listen(place.socket, () => { server.off("error", reject); resolve(); }); }
      finally { if (mask !== undefined) process.umask(mask); }
    });
    server.on("error", () => void close().catch(() => {}));
    if (!win) await chmod(place.socket, 0o600);
    const stale = await info(place.discovery);
    if (stale && (!stale.isFile() || stale.nlink !== 1 || !ownerOnly(stale, 0o600))) throw unavailable();
    const staging = `${place.discovery}.${randomBytes(8).toString("hex")}.tmp`;
    const handle = await open(staging, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify({ version: 1, pid: process.pid, vault: root, token: encoded }));
    } catch (error) {
      await handle.close().catch(() => {});
      await unlink(staging).catch(missing);
      throw error;
    }
    await handle.close();
    try {
      await rename(staging, place.discovery);
      discovery = true;
    } catch (error) {
      await unlink(staging).catch(missing);
      throw error;
    }
    return close;
  } catch (error) { await close(); throw error; }
}
