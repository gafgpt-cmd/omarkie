import { grammarEndpoint, grammarLanguage, grammarTextLimit } from "../shared/grammar.mjs";

const unreachable = new Set(["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "EADDRNOTAVAIL", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);

export async function checkGrammar(url, approvedOrigin, text, appLanguage) {
  const endpoint = grammarEndpoint(url);
  if (!endpoint || (!endpoint.local && endpoint.origin !== approvedOrigin) ||
      typeof text !== "string" || !text.trim() || text.length > grammarTextLimit) throw new Error("Invalid LanguageTool request");
  let response;
  try {
    response = await fetch(endpoint.url, {
      method: "POST",
      body: new URLSearchParams({ text, language: grammarLanguage(appLanguage) }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    // A loopback server that is not listening refuses at once: say so, so the page can tell how to start it.
    if (endpoint.local && unreachable.has(error?.cause?.code ?? error?.cause?.cause?.code))
      throw Object.assign(new Error("LanguageTool is not running locally"), { code: "GRAMMAR_UNREACHABLE" });
    throw error;
  }
  const reader = response.body?.getReader();
  if (!response.ok || !reader) { await reader?.cancel(); throw new Error("LanguageTool request failed"); }
  const decoder = new TextDecoder();
  let size = 0, json = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return JSON.parse(json + decoder.decode());
    size += value.length;
    if (size > 2_000_000) { await reader.cancel(); throw new Error("LanguageTool response too large"); }
    json += decoder.decode(value, { stream: true });
  }
}
