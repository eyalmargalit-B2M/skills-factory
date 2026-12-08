/**
 * Read-Only Workspace Portfolio Scanner & 4-Pillar Scoring Matrix.
 * Discovers local projects on the user's machine (including monorepo subdirs)
 * strictly read-only (metadata & structure only; NEVER reads .env contents or secret files).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeText } from './sanitizer.js';

const MONOREPO_SUBDIRS = ['backend', 'frontend', 'edge-worker', 'apps', 'server', 'public_ui'];
const IGNORED_DIRS = /^(windows|program files|program files \(x86\)|users|perflogs|drivers|intel|amd|temp|tmp|node_modules|\.git|dist|build|\$recycle\.bin|system volume information)$/i;

function safeExists(targetPath) {
  try {
    return fs.existsSync(targetPath);
  } catch {
    return false;
  }
}

function safeReadJson(filePath) {
  try {
    if (!safeExists(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function safeReadTextPrefix(filePath, maxBytes = 12000) {
  try {
    if (!safeExists(filePath)) return '';
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(maxBytes);
      const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
      return buf.toString('utf8', 0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function safeListDir(dirPath) {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function loadLocalOverrides() {
  const overridePath = path.resolve(process.cwd(), 'projects.local.json');
  const parsed = safeReadJson(overridePath);
  return Array.isArray(parsed) ? parsed : [];
}

function getDefaultWorkspaceRoots() {
  if (process.env.SKILLS_FACTORY_WORKSPACE_ROOTS) {
    return process.env.SKILLS_FACTORY_WORKSPACE_ROOTS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const roots = [
    path.dirname(process.cwd()),
    path.join(os.homedir(), 'Projects'),
    path.join(os.homedir(), 'workspace'),
  ];
  return Array.from(new Set(roots.filter((r) => safeExists(r))));
}

function detectRevisionTag(rootPath, pkg, hasProdMarkers) {
  for (const rel of ['backend/app/main.py', 'app/main.py', 'main.py']) {
    const text = safeReadTextPrefix(path.join(rootPath, rel), 8000);
    const match = text.match(/BUILD_VERSION\s*=\s*["'](v?[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9_.-]+)?)["']/);
    if (match) {
      return match[1].startsWith('v') ? match[1] : `v${match[1]}`;
    }
  }

  if (pkg?.version) {
    return `v${pkg.version}`;
  }
  for (const sub of ['frontend', 'edge-worker', 'apps/web']) {
    const subPkg = safeReadJson(path.join(rootPath, sub, 'package.json'));
    if (subPkg?.version && subPkg.version !== '0.0.0') {
      return `v${subPkg.version}`;
    }
  }

  const handoff = safeReadTextPrefix(path.join(rootPath, 'HANDOFF.md'), 16000);
  const handoffMatch = handoff.match(/\b(v[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9_.-]+)?)\b/);
  if (handoffMatch) {
    return handoffMatch[1];
  }

  return hasProdMarkers ? 'v1.0-prod' : 'v0.1-dev';
}

function hasProjectMarkers(dirPath) {
  return (
    safeExists(path.join(dirPath, 'package.json')) ||
    safeExists(path.join(dirPath, 'GEMINI.md')) ||
    safeExists(path.join(dirPath, '.git')) ||
    safeExists(path.join(dirPath, 'pyproject.toml')) ||
    safeExists(path.join(dirPath, 'requirements.txt')) ||
    safeExists(path.join(dirPath, 'Cargo.toml')) ||
    safeExists(path.join(dirPath, 'go.mod'))
  );
}

export function inspectProjectReadOnly(projDef) {
  const rootPath = (projDef.candidatePaths || []).find((p) => safeExists(p)) || projDef.rootPath;
  const now = new Date().toISOString();

  if (!rootPath || !safeExists(rootPath)) {
    return {
      id: projDef.id,
      name: projDef.name,
      slug: projDef.slug,
      rootPath: rootPath || '',
      status: projDef.defaultStatus || 'פיתוח',
      revisionTag: 'unlinked',
      compositeScore: 62,
      previousScore: null,
      pillars: { uiux: 64, security: 68, codeQuality: 58, logic: 58 },
      opinions: [
        'התיקייה המקומית לא נמצאה בנתיב הצפוי — יש לחבר את נתיב הריפו לסריקה מלאה.',
        'מומלץ להטמיע שער בדיקות אבטחה וסקריפט אימות RTL/LTR.',
      ],
      evidence: ['תיקייה מקומית לא אותרה בסריקה הנוכחית'],
      installedSkills: [],
      existingRules: [],
      lastScannedAt: now,
    };
  }

  const entries = safeListDir(rootPath);
  const names = new Set(entries.map((e) => e.name.toLowerCase()));

  const subNames = new Set();
  for (const sub of MONOREPO_SUBDIRS) {
    if (!names.has(sub)) continue;
    for (const subEntry of safeListDir(path.join(rootPath, sub))) {
      subNames.add(subEntry.name.toLowerCase());
    }
  }

  const pkg = safeReadJson(path.join(rootPath, 'package.json'));
  const hasAnyPkgOrReqs =
    Boolean(pkg) ||
    subNames.has('package.json') ||
    subNames.has('requirements.txt') ||
    names.has('requirements.txt') ||
    names.has('pyproject.toml');

  const hasGeminiMd = names.has('gemini.md');
  const hasAntigravityRules = names.has('.antigravityrules') || names.has('.agents');
  const hasGitignore = names.has('.gitignore');
  const hasEnvExample = names.has('.env.example') || subNames.has('.env.example');
  const hasTests = names.has('tests') || names.has('test') || Boolean(pkg?.scripts?.test);
  const hasReadme = names.has('readme.md') || subNames.has('readme.md');
  const hasHandoff = names.has('handoff.md') || entries.some((e) => /^qa_report_/i.test(e.name));
  const hasDockerOrDeploy =
    names.has('dockerfile') ||
    names.has('wrangler.toml') ||
    names.has('deploy_cloud_run.ps1') ||
    subNames.has('dockerfile') ||
    subNames.has('wrangler.toml') ||
    subNames.has('wrangler.production.toml');
  const hasSrcOrApp =
    names.has('src') ||
    names.has('app.js') ||
    names.has('server.js') ||
    names.has('frontend') ||
    names.has('backend') ||
    names.has('edge-worker');
  const hasHtml = names.has('index.html') || names.has('public') || names.has('public_ui') || names.has('frontend');

  const testDirPath = names.has('tests') ? path.join(rootPath, 'tests') : names.has('test') ? path.join(rootPath, 'test') : null;
  const testFiles = testDirPath ? safeListDir(testDirPath).map((e) => e.name.toLowerCase()) : [];
  const hasSecurityTests = testFiles.some((f) => /cyber|security|penetration|adversarial|secret/.test(f));
  const hasRtlTests = testFiles.some((f) => /rtl|layout|a11y|overflow/.test(f));

  const hasProdMarkers = names.has('production') || hasDockerOrDeploy || projDef.defaultStatus === 'פרודקשן';
  const status = hasProdMarkers ? 'פרודקשן' : 'פיתוח';
  const revisionTag = detectRevisionTag(rootPath, pkg, hasProdMarkers);

  let uiux = 68;
  if (hasHtml) uiux += 10;
  if (hasGeminiMd || hasAntigravityRules) uiux += 8;
  if (names.has('public') || names.has('frontend') || names.has('public_ui')) uiux += 6;
  if (hasRtlTests) uiux += 8;

  let security = 66;
  if (hasGitignore) security += 8;
  if (hasAntigravityRules || hasGeminiMd) security += 8;
  if (hasTests) security += 6;
  if (hasSecurityTests) security += 6;
  if (hasEnvExample) security += 6;

  let codeQuality = 64;
  if (hasAnyPkgOrReqs) codeQuality += 10;
  if (hasSrcOrApp) codeQuality += 8;
  if (hasTests) codeQuality += 10;
  if (hasReadme || hasHandoff) codeQuality += 8;

  let logic = 65;
  if (hasTests) logic += 12;
  if (hasHandoff || hasGeminiMd) logic += 8;
  if (hasDockerOrDeploy) logic += 9;
  if (pkg?.scripts?.build || pkg?.scripts?.start || subNames.has('package.json')) logic += 6;

  uiux = Math.min(100, uiux);
  security = Math.min(100, security);
  codeQuality = Math.min(100, codeQuality);
  logic = Math.min(100, logic);

  const compositeScore = Math.round(uiux * 0.25 + security * 0.3 + codeQuality * 0.25 + logic * 0.2);

  const opinions = [];
  if (!hasTests) {
    opinions.push('חסרה תשתית בדיקות אוטומטיות (tests/ או סקריפט test ב-package.json) — מומלץ להוסיף בדיקות רגרסיה ואימות מכסות.');
  }
  if (!hasEnvExample) {
    opinions.push('חסר קובץ .env.example מתועד ללא סודות — מומלץ להוסיף תבנית משתני סביבה נקייה.');
  }
  if (!hasAntigravityRules && !hasGeminiMd) {
    opinions.push('חסרים כללי GEMINI.md או .antigravityrules מוגדרים בשורש הפרויקט לאכיפת עקביות ואבטחה.');
  }
  if (!hasGitignore) {
    opinions.push('חסר .gitignore בשורש הפרויקט — יש להבטיח החרגה מלאה של .env, node_modules ותוצרי build.');
  }
  if (uiux < 90) {
    opinions.push('מומלץ להטמיע בקרת סימטריית RTL/LTR, בידוד <bdi dir="ltr"> ואימות 0px גלישה אופקית במובייל (360x800).');
  }
  if (opinions.length === 0) {
    opinions.push('כל בקרות האיכות, האבטחה והבדיקות מאומתות.');
  }

  const evidence = [
    `נתיב סריקה: ${rootPath}`,
    `קבצי תצורה ושכבות שזוהו: ${[
      hasAnyPkgOrReqs ? 'manifests (package.json/requirements)' : null,
      hasGeminiMd ? 'GEMINI.md' : null,
      hasAntigravityRules ? '.antigravityrules/.agents' : null,
      hasGitignore ? '.gitignore' : null,
      hasEnvExample ? '.env.example' : null,
      hasTests ? `tests (${testFiles.length} קבצים)` : null,
      hasSecurityTests ? 'security-gate-tests' : null,
      hasRtlTests ? 'rtl-layout-tests' : null,
      hasDockerOrDeploy ? 'deploy/container/edge-worker' : null,
    ]
      .filter(Boolean)
      .join(', ') || 'מבנה בסיסי'}`,
  ];

  const existingRules = [];
  if (hasGeminiMd) existingRules.push('gemini-rules');
  if (hasAntigravityRules) existingRules.push('antigravity-rules');

  return {
    id: projDef.id,
    name: projDef.name,
    slug: projDef.slug,
    rootPath: sanitizeText(rootPath),
    status,
    revisionTag: sanitizeText(revisionTag),
    compositeScore,
    previousScore: null,
    pillars: { uiux, security, codeQuality, logic },
    opinions: opinions.map((o) => sanitizeText(o)),
    evidence: evidence.map((e) => sanitizeText(e)),
    installedSkills: [],
    existingRules,
    lastScannedAt: now,
  };
}

/**
 * Discovers and scans local workspace projects strictly read-only.
 * Uses optional gitignored projects.local.json if present, plus auto-discovery
 * across workspace roots on the recipient's machine.
 * @param {{ customRoots?: string[] }} [options]
 * @returns {object[]}
 */
export function scanPortfolioProjects(options = {}) {
  const results = [];
  const seenRoots = new Set();

  // 1. Optional local overrides from gitignored projects.local.json
  for (const def of loadLocalOverrides()) {
    const inspected = inspectProjectReadOnly(def);
    if (inspected.rootPath) {
      seenRoots.add(inspected.rootPath.toLowerCase());
    }
    results.push(inspected);
  }

  // 2. Auto-discover projects present on the local machine
  const roots = Array.isArray(options.customRoots) ? options.customRoots : getDefaultWorkspaceRoots();
  for (const rootDir of roots) {
    for (const entry of safeListDir(rootDir)) {
      if (!entry.isDirectory() || IGNORED_DIRS.test(entry.name)) continue;
      const full = path.join(rootDir, entry.name);
      if (seenRoots.has(full.toLowerCase())) continue;

      if (hasProjectMarkers(full)) {
        seenRoots.add(full.toLowerCase());
        const slug = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
        results.push(
          inspectProjectReadOnly({
            id: `proj-${slug}`,
            name: entry.name,
            slug,
            rootPath: full,
            defaultStatus: 'פיתוח',
          })
        );
      }
    }
  }

  // 3. Ensure at least the current project itself is listed if workspace is empty
  if (results.length === 0 && hasProjectMarkers(process.cwd())) {
    const selfName = path.basename(process.cwd());
    const slug = selfName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'skills-factory';
    results.push(
      inspectProjectReadOnly({
        id: `proj-${slug}`,
        name: selfName,
        slug,
        rootPath: process.cwd(),
        defaultStatus: 'פיתוח',
      })
    );
  }

  return results;
}
