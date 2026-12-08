/**
 * Zero-Secrets & Zero-PII Sanitizer for Skills Factory.
 * Ensures strictly 0 secrets, API keys, tokens, credentials, or personal emails
 * appear in DB records, UI payloads, logs, or exported Markdown dumps.
 */

const SECRET_PATTERNS = [
  // Common API keys & tokens
  /\b(sk-[a-zA-Z0-9_-]{16,})\b/g,
  /\b(ghp_[a-zA-Z0-9]{20,})\b/g,
  /\b(gho_[a-zA-Z0-9]{20,})\b/g,
  /\b(AIza[0-9A-Za-z_-]{20,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
  /\b(eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,})\b/g,
  // Bearer / Basic auth headers
  /\b(Bearer\s+[A-Za-z0-9\-._~+/]+=*)/gi,
  // Connection strings with credentials
  /\b([a-zA-Z+]+:\/\/[^:\s/]+:[^@\s/]+@[^\s]+)/g,
  // Generic key=value / password=value assignments
  /\b((?:api_key|apikey|secret|token|password|passwd|private_key|signing_key|client_secret)\s*[:=]\s*["']?[^\s"';,]{6,}["']?)/gi,
];

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/**
 * Redacts any secrets or personal email addresses from arbitrary text.
 * @param {string} input
 * @returns {string}
 */
export function sanitizeText(input) {
  if (typeof input !== 'string') return '';
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED_SECRET]');
  }
  out = out.replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
  return out;
}

/**
 * Recursively sanitizes strings inside plain objects/arrays.
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function sanitizeValue(value) {
  if (typeof value === 'string') {
    return /** @type {T} */ (sanitizeText(value));
  }
  if (Array.isArray(value)) {
    return /** @type {T} */ (value.map((item) => sanitizeValue(item)));
  }
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      clean[k] = sanitizeValue(v);
    }
    return /** @type {T} */ (clean);
  }
  return value;
}

/**
 * Verifies that text contains zero detectable secrets or emails.
 * @param {string} text
 * @returns {{ clean: boolean, findings: string[] }}
 */
export function verifyZeroSecretsAndPII(text) {
  const findings = [];
  if (typeof text !== 'string') return { clean: true, findings };

  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) {
      findings.push(`Matched secret pattern: ${pattern.source.slice(0, 32)}`);
    }
  }
  EMAIL_PATTERN.lastIndex = 0;
  if (EMAIL_PATTERN.test(text)) {
    findings.push('Matched email/PII pattern');
  }

  return { clean: findings.length === 0, findings };
}
