// Masks secret-looking values (keys, tokens, private keys, passwords in URLs) in code that goes into a page.
// Shared by the atlas build (source.json, diffs.json) and the flow build (function bodies).
const SECRET_RES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, /\bsk-[A-Za-z0-9_-]{20,}/g, /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@\/"'`]+:[^\s@\/"'`]+@/gi,
];
const SECRET_KV = /((?<![a-z])(?:api[_-]?key|secret|token|passw(?:or)?d|private[_-]?key|client[_-]?secret|auth)[\w-]*["'`]?\s*[:=]\s*)(["'`])([^"'`\s]{8,})\2/gi;

// redact(text) -> text with secrets replaced; redact.count is how many were masked so far.
export function makeRedactor() {
  const redact = (t) => {
    for (const re of SECRET_RES) t = t.replace(re, () => (redact.count++, "[secret removed]"));
    return t.replace(SECRET_KV, (m, k, q, v) => (/^(process\.env|import\.meta|\$\{)/.test(v) ? m : (redact.count++, `${k}${q}[secret removed]${q}`)));
  };
  redact.count = 0;
  return redact;
}
