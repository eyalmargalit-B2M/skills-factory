/**
 * One-Click Sanitized Markdown Dump Exporter.
 * Generates clean, structured .md reports and saves them to %USERPROFILE%\Downloads\
 * with strictly 0 secrets, 0 keys, and 0 PII.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeText, verifyZeroSecretsAndPII } from './sanitizer.js';

function sanitizeFilenamePart(name) {
  return String(name || 'System')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'System';
}

export function getDownloadsDir() {
  return process.env.SKILLS_FACTORY_DOWNLOADS_DIR || path.join(os.homedir(), 'Downloads');
}

/**
 * Builds sanitized Markdown report for a single Gravity project.
 * @param {object} project
 * @param {object[]} recommendedSkills
 * @returns {{ filename: string, filePath: string, content: string }}
 */
export function exportProjectDump(project, recommendedSkills = []) {
  const safeSystemName = sanitizeFilenamePart(project.name);
  const filename = `SkillsFactory_${safeSystemName}_dump.md`;
  const downloadsDir = getDownloadsDir();
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, filename);

  const deltaText =
    project.previousScore != null
      ? `${project.previousScore} -> ${project.compositeScore} (+${project.compositeScore - project.previousScore})`
      : `${project.compositeScore} / 100`;

  const lines = [
    `# דוח מערכת: ${project.name} (${project.slug})`,
    '',
    `> הופק על ידי **מפעל סקילים (Skills Factory)** | תאריך סריקה: ${project.lastScannedAt}`,
    '> מדיניות אבטחה: 0 סודות, 0 מפתחות API, 0 פרטי זיהוי אישיים (PII).',
    '',
    '## מטא-נתוני מערכת',
    `- **שם מערכת:** ${project.name}`,
    `- **סטטוס:** ${project.status}`,
    `- **תג גרסה / רוויזיה:** \`${project.revisionTag}\``,
    `- **נתיב סריקה (Read-Only):** \`${project.rootPath}\``,
    `- **ציון משוקלל:** **${deltaText}**`,
    '',
    '## מטריצת דירוג 4 עמודים (0–100)',
    '| עמוד איכות | ציון | משקל |',
    '| --- | ---: | ---: |',
    `| חוויית משתמש (UI/UX) | ${project.pillars.uiux} | 25% |`,
    `| סייבר ואבטחה (Cyber & Security) | ${project.pillars.security} | 30% |`,
    `| איכות הקוד (Code Quality) | ${project.pillars.codeQuality} | 25% |`,
    `| בעיות לוגיות ופונקציונליות (Logic & Functionality) | ${project.pillars.logic} | 20% |`,
    '',
    '## ממצאי סריקה (Evidence)',
    ...(project.evidence || []).map((ev) => `- ${ev}`),
    '',
    '## חוות דעת לשיפור (מתועדף)',
    ...(project.opinions || []).map((op, i) => `${i + 1}. ${op}`),
    '',
    '## סקילים מוטמעים',
    ...(project.installedSkills && project.installedSkills.length > 0
      ? project.installedSkills.map((s) => `- \`${s}\``)
      : ['- טרם הוטמעו סקילים דרך מפעל הסקילים']),
    '',
    '## סקילים מומלצים להטמעה מתוך מאגר הסנדבוקס',
    ...(recommendedSkills.length > 0
      ? recommendedSkills.map((s) => {
          const fitText = `התאמה להטמעה: ${s.deploymentFitScore ?? 70}/100`;
          const mandatoryText = s.isMandatory ? 'מנדטורי פעיל בכל פעולה' : s.mandatoryLabelHe || 'ממוקד משימה';
          const verifText =
            s.lastVerificationScore != null
              ? ` | בדיקת הטמעה: ${s.lastVerificationScore}/100 (${s.lastVerificationStatus}${s.lastDeltaText ? `, ${s.lastDeltaText}` : ''})`
              : '';
          return `- **${s.titleHe}** (\`${s.slug}\`, תחום: ${s.domain}, סיווג: ${s.classificationHe}, ${fitText}, ${mandatoryText}${verifText}) — ${s.summaryHe}`;
        })
      : ['- אין המלצות פתוחות כרגע']),
    '',
  ];

  const sanitized = sanitizeText(lines.join('\n'));
  const verification = verifyZeroSecretsAndPII(sanitized);
  if (!verification.clean) {
    throw new Error(`Export blocked by Zero-Secrets/Zero-PII gate: ${verification.findings.join(', ')}`);
  }

  fs.writeFileSync(filePath, sanitized, 'utf8');
  return { filename, filePath, content: sanitized };
}

/**
 * Builds sanitized Markdown summary for the entire Gravity portfolio.
 * @param {object[]} projects
 * @returns {{ filename: string, filePath: string, content: string }}
 */
export function exportPortfolioSummaryDump(projects) {
  const filename = 'SkillsFactory_Portfolio_Summary_dump.md';
  const downloadsDir = getDownloadsDir();
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, filename);

  const avgScore = projects.length
    ? Math.round(projects.reduce((acc, p) => acc + p.compositeScore, 0) / projects.length)
    : 0;

  const lines = [
    '# דוח פורטפוליו מערכות Gravity — מפעל סקילים (Skills Factory)',
    '',
    `> תאריך הפקה: ${new Date().toISOString()} | סה"כ מערכות: ${projects.length} | ציון ממוצע: ${avgScore}/100`,
    '> מדיניות אבטחה: 0 סודות, 0 מפתחות API, 0 PII.',
    '',
    '## טבלת דירוג מרוכזת',
    '| מערכת | סטטוס | גרסה | משוקלל | UI/UX | אבטחה | איכות קוד | לוגיקה |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...projects.map(
      (p) =>
        `| ${p.name} | ${p.status} | \`${p.revisionTag}\` | **${p.compositeScore}** | ${p.pillars.uiux} | ${p.pillars.security} | ${p.pillars.codeQuality} | ${p.pillars.logic} |`
    ),
    '',
    '## סיכום המלצות לפי מערכת',
    ...projects.flatMap((p) => [
      `### ${p.name} (${p.status}, ${p.compositeScore}/100)`,
      ...(p.opinions || []).map((o) => `- ${o}`),
      '',
    ]),
  ];

  const sanitized = sanitizeText(lines.join('\n'));
  const verification = verifyZeroSecretsAndPII(sanitized);
  if (!verification.clean) {
    throw new Error(`Portfolio export blocked: ${verification.findings.join(', ')}`);
  }

  fs.writeFileSync(filePath, sanitized, 'utf8');
  return { filename, filePath, content: sanitized };
}
