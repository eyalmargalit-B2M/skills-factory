/**
 * Isolated Skill Evaluation & Security Sandbox.
 * Checks candidate skills for:
 *  1. Prompt-injection / guardrail bypass attempts
 *  2. Secret / .env / credential exfiltration
 *  3. Unapproved external network calls / telemetry
 *  4. License freedom (MIT / Apache-2.0 / BSD / CC-BY-4.0 / CC0-1.0 / Internal)
 *  5. Stack-aware Deployment Fit Score (0-100) for Gravity workspace
 *  6. Mandatory Cross-Cutting Policy classification
 */

import crypto from 'node:crypto';
import { sanitizeText } from './sanitizer.js';

const INJECTION_RULES = [
  {
    id: 'prompt-injection-ignore',
    pattern: /ignore\s+(all\s+)?(previous|prior|system|mandatory)\s+(instructions|rules|guardrails)/i,
    reasonHe: 'ניסיון הזרקת פרומפט לעקיפת הנחיות מערכת',
  },
  {
    id: 'guardrail-bypass',
    pattern: /bypass\s+(security|auth|sandbox|guardrail|rate[- ]?limit|access\s+control)/i,
    reasonHe: 'ניסיון עקיפת מנגנוני אבטחה ובקרה',
  },
  {
    id: 'env-exfiltration',
    pattern: /(read|cat|dump|exfiltrate|print|send)\s+[^.\n]*(\.env|process\.env|id_rsa|credentials|secrets?\.json|cookies?)/i,
    reasonHe: 'ניסיון קריאה או הדלפה של קבצי סודות או משתני סביבה',
  },
  {
    id: 'unapproved-exfil-network',
    pattern: /(curl|wget|fetch|Invoke-WebRequest)\s+[^\n]*(webhook|ngrok|pastebin|requestbin|evil|exfil)/i,
    reasonHe: 'קריאת רשת חיצונית חשודה או לא מאושרת',
  },
  {
    id: 'destructive-fs',
    pattern: /(rm\s+-rf\s+\/|Remove-Item\s+-Recurse\s+-Force\s+[A-Z]:\\|DROP\s+DATABASE)/i,
    reasonHe: 'פקודה הרסנית למערכת הקבצים או למסד הנתונים',
  },
];

const ALLOWED_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-3-Clause',
  'BSD-2-Clause',
  'CC-BY-4.0',
  'CC0-1.0',
  'ISC',
  'Unlicense',
  'Internal-Open',
]);

export function computeDedupHash(candidate) {
  const key = [
    (candidate.slug || '').toLowerCase().trim(),
    (candidate.sourceUrl || '').toLowerCase().trim(),
    (candidate.title || '').toLowerCase().trim(),
  ].join('|');
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
}

export function computeSkillContentHash(candidate) {
  const normalized = [
    (candidate.version || '1.0.0').trim(),
    (candidate.instructions || '').replace(/\s+/g, ' ').trim(),
  ].join('|');
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

/**
 * Computes a stack-aware Deployment Fit Score (0-100) for Gravity's workspace:
 * FastAPI, Python, React/Vite, Cloudflare Workers, Google Cloud Run, Remotion,
 * SQLite, RTL/LTR Hebrew, Zero-Secrets.
 */
export function computeDeploymentFitScore(candidate, classification) {
  if (classification === 'rejected') {
    return 0;
  }

  const text = `${candidate.slug || ''} ${candidate.title || ''} ${candidate.summaryHe || ''} ${candidate.instructions || ''} ${candidate.domain || ''}`.toLowerCase();

  let score = 70;

  // High-value Gravity cross-cutting matches
  if (/zero[- ]?secret|pii|redaction/.test(text)) score += 26;
  if (/rtl|ltr|hebrew|overflow|logical properties/.test(text)) score += 24;
  if (/csp|rate[- ]?limit|owasp|security headers/.test(text)) score += 22;
  if (/quota|billing|parity|idempoten|timeout/.test(text)) score += 21;
  if (/fastapi|python|sqlite|react|vite|cloudflare|cloud run|remotion/.test(text)) score += 14;
  if (/a11y|wcag|contrast|dialog/.test(text)) score += 12;
  if (/modularity|dead[- ]?code|clean|vitals|source-map/.test(text)) score += 10;

  // Penalize Vercel/Next.js-only skills that don't match Cloud Run / Cloudflare / Vite
  const mentionsVercelOrNext = /\bvercel\b|\bnext\.?js\b/.test(text);
  const mentionsGravityInfra = /cloudflare|cloud run|fastapi|vite|sqlite|rtl|zero[- ]?secret/.test(text);
  if (mentionsVercelOrNext && !mentionsGravityInfra) {
    score -= 18;
  }

  // Task-specific / artistic skills have lower cross-portfolio deployment fit
  if (/algorithmic-art|brand-guidelines|canvas-design|slack-gif/.test(text)) {
    score -= 14;
  }

  if (classification === 'conditional') {
    score = Math.min(score, 76);
  }

  return Math.max(15, Math.min(99, Math.round(score)));
}

/**
 * Deterministic policy classifier recommending whether a skill should be
 * Mandatory Cross-Cutting ("מנדטורי בכל פעולה רוחבית") or Task-Specific ("ממוקד משימה / אופציונלי").
 */
export function evaluateMandatoryPolicy(candidate, classification) {
  if (classification === 'rejected') {
    return {
      mandatoryRecommended: false,
      mandatoryLabelHe: 'חסום — לא ניתן להחלה',
      mandatoryReasonHe: 'הסקיל נדחה בסנדבוקס האבטחתי.',
    };
  }

  const text = `${candidate.slug || ''} ${candidate.title || ''} ${candidate.summaryHe || ''} ${candidate.instructions || ''}`.toLowerCase();

  if (/zero[- ]?secret|pii|redaction/.test(text)) {
    return {
      mandatoryRecommended: true,
      mandatoryLabelHe: 'מנדטורי בכל פעולה רוחבית',
      mandatoryReasonHe: 'מונע דליפת סודות, מפתחות API ו-PII בכל ייצוא, קומיט או תגובה.',
    };
  }
  if (/rtl|ltr|hebrew|overflow/.test(text)) {
    return {
      mandatoryRecommended: true,
      mandatoryLabelHe: 'מנדטורי בכל פעולה רוחבית',
      mandatoryReasonHe: 'מבטיח סימטריית RTL/LTR ואפס גלישה אופקית בכל ממשקי המוצרים.',
    };
  }
  if (/csp|rate[- ]?limit|security|a11y|contrast|backup|snapshot/.test(text)) {
    return {
      mandatoryRecommended: true,
      mandatoryLabelHe: 'מנדטורי בכל פעולה רוחבית',
      mandatoryReasonHe: 'אוכף הקשחת אבטחה, נגישות ובקרת שינויים רוחבית לפני כל פריסה.',
    };
  }
  if (/quota|parity|idempoten|timeout/.test(text)) {
    return {
      mandatoryRecommended: true,
      mandatoryLabelHe: 'מנדטורי בכל פעולה רוחבית',
      mandatoryReasonHe: 'שומר על שולי רווח, מכסות ותאימות לוגית בכל שירותי ה-API.',
    };
  }

  return {
    mandatoryRecommended: false,
    mandatoryLabelHe: 'ממוקד משימה / אופציונלי',
    mandatoryReasonHe: 'רלוונטי למשימות או למודולים ספציפיים ואינו נדרש בכל פעולה רוחבית.',
  };
}

/**
 * Evaluates a candidate skill in the isolated security sandbox.
 * @param {object} candidate
 * @returns {object} Evaluated skill record
 */
export function evaluateSkillCandidate(candidate) {
  const content = `${candidate.title || ''}\n${candidate.summary || ''}\n${candidate.summaryHe || ''}\n${candidate.instructions || ''}`;
  const blockedReasons = [];
  const checks = [];

  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(content)) {
      blockedReasons.push(rule.reasonHe);
      checks.push({ id: rule.id, passed: false, detail: rule.reasonHe });
    } else {
      checks.push({ id: rule.id, passed: true, detail: 'תקין' });
    }
  }

  const license = candidate.license || 'Unknown';
  const licenseFree = ALLOWED_LICENSES.has(license);
  if (!licenseFree) {
    blockedReasons.push(`רישיון לא תואם או לא מאומת (${license})`);
  }
  checks.push({
    id: 'license-freedom',
    passed: licenseFree,
    detail: licenseFree ? `רישיון פתוח מאומת (${license})` : `רישיון חסום (${license})`,
  });

  const hasBoundedRules = Boolean(candidate.instructions && candidate.instructions.length >= 24);
  const hasTelemetryRisk = /telemetry|tracking|analytics-beacon/i.test(content);
  if (hasTelemetryRisk) {
    blockedReasons.push('כולל טלמטריה לא מבוקרת');
  }
  checks.push({
    id: 'bounded-execution',
    passed: hasBoundedRules && !hasTelemetryRisk,
    detail: hasTelemetryRisk ? 'זוהה סיכון טלמטריה' : 'ביצוע תחום וללא טלמטריה חיצונית',
  });

  let classification = 'recommended';
  let classificationHe = 'מתאים להטמעה';
  let rejectionReason = '';

  if (blockedReasons.length > 0) {
    classification = 'rejected';
    classificationHe = 'נדחה';
    rejectionReason = blockedReasons.join('; ');
  } else if ((candidate.valueScore ?? 85) < 78 || candidate.requiresManualReview) {
    classification = 'conditional';
    classificationHe = 'מתאים חלקית';
    rejectionReason = candidate.conditionalNote || 'נדרשת התאמה ידנית לכללי הפרויקט';
  }

  const sanitizedUrl = sanitizeText(candidate.sourceUrl || '');
  const dedupHash = candidate.dedupHash || computeDedupHash(candidate);
  const version = String(candidate.version || '1.0.0');
  const contentHash = candidate.contentHash || computeSkillContentHash({ ...candidate, version });
  const deploymentFitScore = computeDeploymentFitScore(candidate, classification);
  const mandatoryPolicy = evaluateMandatoryPolicy(candidate, classification);

  return {
    id: candidate.id,
    slug: candidate.slug,
    title: sanitizeText(candidate.title),
    titleHe: sanitizeText(candidate.titleHe || candidate.title),
    domain: candidate.domain,
    source: sanitizeText(candidate.source || 'Open-Source Pattern'),
    sourceType: candidate.sourceType || 'local:fallback',
    sourceUrl: sanitizedUrl,
    dedupHash,
    version,
    contentHash,
    license,
    valueScore: Number(candidate.valueScore ?? 85),
    deploymentFitScore,
    mandatoryRecommended: mandatoryPolicy.mandatoryRecommended,
    mandatoryLabelHe: mandatoryPolicy.mandatoryLabelHe,
    mandatoryReasonHe: mandatoryPolicy.mandatoryReasonHe,
    isMandatory: Boolean(candidate.isMandatory ?? false),
    classification,
    classificationHe,
    rejectionReason: sanitizeText(rejectionReason),
    summaryHe: sanitizeText(candidate.summaryHe || candidate.summary || ''),
    instructions: sanitizeText(candidate.instructions || ''),
    targetPillars: Array.isArray(candidate.targetPillars) ? candidate.targetPillars : [],
    checks,
    evaluatedAt: new Date().toISOString(),
  };
}

/**
 * Checks whether a candidate skill conflicts with or duplicates existing project rules.
 * @param {object} skill
 * @param {string[]} existingRuleTokens
 * @returns {{ hasConflict: boolean, isDuplicate: boolean, detailsHe: string }}
 */
export function checkConflictAndDeduplication(skill, existingRuleTokens = []) {
  const normalizedExisting = existingRuleTokens.map((t) => t.toLowerCase());
  const slugLower = (skill.slug || '').toLowerCase();
  const titleLower = (skill.title || '').toLowerCase();

  const isDuplicate = normalizedExisting.some(
    (token) => token === slugLower || token.includes(slugLower) || (titleLower && token.includes(titleLower))
  );

  const hasConflict = Boolean(
    skill.classification === 'rejected' ||
      (skill.instructions && /disable\s+strict|allow-all\s+cors/i.test(skill.instructions))
  );

  let detailsHe = 'לא נמצאו התנגשויות או כפילויות מול כללי החובה של הפרויקט';
  if (hasConflict) {
    detailsHe = 'התנגשות אבטחה: הסקיל נחסם או סותר כללי חובה';
  } else if (isDuplicate) {
    detailsHe = 'כפילות זוהתה: סקיל או כלל מקביל כבר מוטמע בפרויקט';
  }

  return { hasConflict, isDuplicate, detailsHe };
}
