import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { checkGrammar } from "../electron/grammar.mjs";
import { grammarDefault, grammarEndpoint, grammarLanguage, grammarMatches } from "../shared/grammar.mjs";

test("only loopback may use HTTP; remote approval is exact scheme, host and port", async () => {
  assert.equal(grammarEndpoint(grammarDefault)?.local, true);
  assert.equal(grammarEndpoint("http://[::1]:8081/v2/check")?.local, true);
  for (const url of ["http://language.invalid/v2/check", "file:///v2/check", "https://user@language.invalid/v2/check", "https://language.invalid/v2/check?text=x", "https://language.invalid/v2/check#", "https://language.invalid/v2"]) assert.equal(grammarEndpoint(url), null, url);
  const endpoint = "https://language.invalid:8443/v2/check";
  assert.equal(grammarEndpoint(endpoint)?.origin, "https://language.invalid:8443");
  for (const approved of ["", "https://language.invalid", "https://other.invalid:8443"]) await assert.rejects(checkGrammar(endpoint, approved, "Example."), /Invalid LanguageTool request/);
});

test("POST sends text exactly once without following a redirect", async () => {
  const called = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request.setEncoding("utf8")) body += chunk;
    called.push([request.method, request.url, new URLSearchParams(body).get("text"), new URLSearchParams(body).get("language")]);
    response.writeHead(307, { location: "/redirect-target" }).end();
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const endpoint = `http://127.0.0.1:${server.address().port}/v2/check`;
    await assert.rejects(checkGrammar(endpoint, "", "A😀 + &?", "es"));
    assert.deepEqual(called, [["POST", "/v2/check", "A😀 + &?", "es"]]);
  } finally { server.close(); }
});

test("out of the box: the default is a private localhost server that needs no approval", async () => {
  assert.equal(grammarDefault, "http://localhost:8081/v2/check");
  assert.deepEqual(grammarEndpoint(grammarDefault), { url: grammarDefault, origin: "http://localhost:8081", local: true });
  const server = createServer((request, response) => response.writeHead(200, { "Content-Type": "application/json" }).end('{"matches":[]}'));
  // Listening by name binds whichever address the resolver lists first; fetch on a host with no global IPv6 address resolves "localhost" to IPv4 only,
  // so a server bound to ::1 is refused. Bind IPv4 loopback; fetch still reaches it through the name.
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    assert.deepEqual(await checkGrammar(`http://localhost:${server.address().port}/v2/check`, "", "Example.", "en"), { matches: [] });
  } finally { server.close(); }
});

test("a local server that is not running says so; a remote failure stays generic", async () => {
  const closed = createServer().listen(0, "127.0.0.1");
  await once(closed, "listening");
  const port = closed.address().port;
  closed.close(); await once(closed, "close");
  for (const host of ["127.0.0.1", "localhost"])
    await assert.rejects(checkGrammar(`http://${host}:${port}/v2/check`, "", "Example.", "en"), error => error.code === "GRAMMAR_UNREACHABLE");
  await assert.rejects(checkGrammar("https://language.invalid/v2/check", "https://language.invalid", "Example.", "en"), error => error.code !== "GRAMMAR_UNREACHABLE");
});

test("the language follows the app language", () => {
  assert.deepEqual(["es", "ca", "en", "ro", "zh"].map(grammarLanguage), ["es", "ca-ES", "en-US", "ro-RO", "zh-CN"]);
  for (const other of ["fr", "", undefined, "constructor", "toString"]) assert.equal(grammarLanguage(other), "auto");
});

test("invalid ranges cannot split UTF-16 pairs or escape the input", () => {
  const match = (offset, length, ...fixes) => ({ offset, length, message: "Test finding", replacements: fixes.map(value => ({ value })) });
  assert.deepEqual(grammarMatches({ matches: [match(1, 2, "x"), match(2, 1, ""), match(-1, 1), match(3, 5), match(3, 2, " ok", " ok", "\n", "")] }, "A😀 no"), [
    { from: 1, to: 3, message: "Test finding", fixes: ["x"] },
    { from: 3, to: 5, message: "Test finding", fixes: [" ok", ""] },
  ]);
});
