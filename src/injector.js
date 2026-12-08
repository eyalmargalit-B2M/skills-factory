/**
 * Dry-Run Diff Preview, Conflict/Deduplication Detector,
 * Pre-Inject Snapshot Backup, Safe Isolated Injection (single or cross-cutting __ALL__),
 * Post-Injection Verification Audit, Mandatory Registry Sync (MANDATORY_SKILLS.md), & Rollback.
 */

import fs from 'node:fs';
import path from 'node:path';
import { checkConflictAndDeduplication, computeSkillContentHash } from './sandbox.js';
import { sanitizeText, verifyZeroSecretsAndPII } from './sanitizer.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const STAGING_TARGETS_DIR = path.join(DATA_DIR, 'staging-targets');
const MANDATORY_REGISTRY_PATH = path.join(DATA_DIR, 'MANDATORY_SKILLS.md');

function computeBoostedPillars(pillars, targetPillars = []) {
  const next = { ...pillars };
  for (const key of targetPillars) {
    if (key in next) {
      next[key] = Math.min(100, next[key] + 7);
    }
  }
  if (targetPillars.length === 0) {
    next.codeQuality = Math.min(100, next.codeQuality + 4);
  }
  const compositeScore = Math.round(
    next.uiux * 0.25 + next.security * 0.3 + next.codeQuality * 0.25 + next.logic * 0.2
  );
  return { pillars: next, compositeScore };
}

function mapProjectRow(projRow) {
  return {
    id: projRow.id,
    name: projRow.name,
    slug: projRow.slug,
    rootPath: projRow.root_path,
    status: projRow.status,
    revisionTag: projRow.revision_tag,
    compositeScore: projRow.composite_score,
    previousScore: projRow.previous_score,
    pillars: {
      uiux: projRow.uiux_score,
      security: projRow.security_score,
      codeQuality: projRow.code_quality_score,
      logic: projRow.logic_score,
    },
    installedSkills: JSON.parse(projRow.installed_skills_json),
    existingRules: JSON.parse(projRow.existing_rules_json),
  };
}

function loadSkill(db, skillId) {
  const skillRow = db.prepare('SELECT * FROM evaluated_skills WHERE id = ?').get(skillId);
  if (!skillRow) throw new Error(`Evaluated skill not found: ${skillId}`);
  return {
    id: skillRow.id,
    slug: skillRow.slug,
    title: skillRow.title,
    titleHe: skillRow.title_he,
    domain: skillRow.domain,
    version: skillRow.version || '1.0.0',
    contentHash: skillRow.content_hash || '',
    classification: skillRow.classification,
    classificationHe: skillRow.classification_he,
    instructions: skillRow.instructions,
    targetPillars: JSON.parse(skillRow.target_pillars_json),
  };
}

function loadTargetProjects(db, projectId) {
  if (projectId === '__ALL__') {
    const rows = db.prepare('SELECT * FROM projects ORDER BY name ASC').all();
    if (!rows.length) throw new Error('No portfolio projects available');
    return rows.map(mapProjectRow);
  }
  const projRow = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  if (!projRow) throw new Error(`Project not found: ${projectId}`);
  return [mapProjectRow(projRow)];
}

/**
 * Post-Injection Verification Audit:
 * Checks syntax/rule integrity, zero-secrets/zero-PII, conflict absence, and positive/non-negative delta.
 */
export function runPostInjectionAudit(targetFiles, skill, scoreBefore, scoreAfter) {
  let score = 100;
  const checks = [];

  // 1. File integrity & syntax check
  let allFilesValid = targetFiles.length > 0;
  let allClean = true;
  for (const filePath of targetFiles) {
    if (!fs.existsSync(filePath)) {
      allFilesValid = false;
      continue;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes('# ') || !content.includes('## Mandatory Instructions') || content.trim().length < 30) {
      allFilesValid = false;
    }
    const secCheck = verifyZeroSecretsAndPII(content);
    if (!secCheck.clean) {
      allClean = false;
    }
  }

  if (!allFilesValid) score -= 35;
  checks.push({ id: 'syntax-integrity', passed: allFilesValid });

  if (!allClean) score -= 50;
  checks.push({ id: 'zero-secrets-pii', passed: allClean });

  // 3. Conflict check
  const noConflict = skill.classification !== 'rejected';
  if (!noConflict) score -= 40;
  checks.push({ id: 'no-rule-conflict', passed: noConflict });

  // 4. Measurable Re-Audit Delta check
  const hasDelta = scoreAfter >= scoreBefore;
  if (!hasDelta) score -= 20;
  checks.push({ id: 'reaudit-delta', passed: hasDelta });

  const verificationScore = Math.max(0, Math.min(100, score));
  const verificationStatus = verificationScore >= 85 && allClean && allFilesValid ? 'אומת בהצלחה' : 'נדרש תיקון';

  return { verificationScore, verificationStatus, checks };
}

/**
 * Generates a Dry-Run Diff Preview + Conflict/Deduplication/Version-Update check + predicted score delta.
 */
export function previewSkillInjection(db, projectId, skillId) {
  const targets = loadTargetProjects(db, projectId);
  const skill = loadSkill(db, skillId);
  const getInstalled = db.prepare('SELECT * FROM installed_skills WHERE project_id = ? AND skill_id = ?');

  const applicableTargets = [];
  const updatableTargets = [];
  const skippedTargets = [];
  let hasHardConflict = false;

  for (const proj of targets) {
    const installedRow = getInstalled.get(proj.id, skill.id);
    if (installedRow) {
      const sameVersion = installedRow.installed_version === skill.version;
      const sameHash = installedRow.installed_hash === skill.contentHash;
      if (sameVersion && sameHash) {
        skippedTargets.push({ name: proj.name, reason: `מותקן בגרסה עדכנית (${installedRow.installed_version})` });
      } else {
        updatableTargets.push({ proj, installedRow });
      }
      continue;
    }

    const existingTokens = [...proj.existingRules, ...proj.installedSkills];
    const check = checkConflictAndDeduplication(skill, existingTokens);
    if (check.hasConflict) {
      hasHardConflict = true;
      skippedTargets.push({ name: proj.name, reason: check.detailsHe });
    } else if (check.isDuplicate) {
      skippedTargets.push({ name: proj.name, reason: check.detailsHe });
    } else {
      applicableTargets.push(proj);
    }
  }

  const actionableIds = new Set([
    ...applicableTargets.map((p) => p.id),
    ...updatableTargets.map((u) => u.proj.id),
  ]);

  const avgBefore = Math.round(targets.reduce((sum, p) => sum + p.compositeScore, 0) / targets.length);
  const avgAfter = Math.round(
    targets.reduce((sum, p) => {
      if (!actionableIds.has(p.id)) return sum + p.compositeScore;
      // Updates refresh content without inflating pillar scores endlessly; new installs boost pillars
      const isNewInstall = applicableTargets.some((a) => a.id === p.id);
      if (!isNewInstall) return sum + p.compositeScore;
      return sum + computeBoostedPillars(p.pillars, skill.targetPillars).compositeScore;
    }, 0) / targets.length
  );

  const hasUpdate = updatableTargets.length > 0;
  const actionMode = hasUpdate ? 'update' : applicableTargets.length > 0 ? 'inject' : 'none';
  const canApply = !hasHardConflict && actionableIds.size > 0;
  const isUpToDate = !hasHardConflict && actionableIds.size === 0 && skippedTargets.length > 0;

  let detailsHe = 'לא נמצאו התנגשויות או כפילויות מול כללי החובה';
  if (hasHardConflict) {
    detailsHe = 'התנגשות אבטחה: הסקיל חסום ואינו ניתן להטמעה';
  } else if (isUpToDate) {
    detailsHe = 'מותקן (מעודכן): הסקיל כבר מותקן בגרסה העדכנית ביותר — אין צורך בהטמעה חוזרת';
  } else if (hasUpdate) {
    const prevVer = updatableTargets[0].installedRow.installed_version;
    detailsHe = `גרסה חדשה זמינה לעדכון (${prevVer} -> ${skill.version})`;
  } else if (skippedTargets.length > 0) {
    detailsHe = `יוטמע ב-${applicableTargets.length} פרויקטים (${skippedTargets.length} דולגו כי כבר מעודכנים)`;
  }

  const targetRelPath =
    projectId === '__ALL__'
      ? `data/staging-targets/<all-${actionableIds.size}-projects>/.agents/skills/${skill.slug}.md`
      : `data/staging-targets/${targets[0].slug}/.agents/skills/${skill.slug}.md`;

  const diffPreview = sanitizeText(
    [
      `--- a/${targetRelPath} (${hasUpdate ? `installed v${updatableTargets[0].installedRow.installed_version}` : 'none'})`,
      `+++ b/${targetRelPath} (v${skill.version} #${skill.contentHash})`,
      `@@ -0,0 +1,9 @@`,
      `+# Skill: ${skill.title} (v${skill.version})`,
      `+# Domain: ${skill.domain}`,
      `+# Mode: ${actionMode === 'update' ? 'UPDATE_EXISTING' : 'NEW_INSTALL'}`,
      `+# Target: ${projectId === '__ALL__' ? `Cross-Cutting (${actionableIds.size} projects)` : `${targets[0].name} (${targets[0].slug})`}`,
      `+# Security Gate: ${skill.classificationHe}`,
      `+`,
      `+${skill.instructions}`,
    ].join('\n')
  );

  return {
    projectId,
    projectName: projectId === '__ALL__' ? 'כל הפרויקטים (רוחבי)' : targets[0].name,
    skillId: skill.id,
    skillSlug: skill.slug,
    skillTitleHe: skill.titleHe,
    actionMode,
    hasUpdate,
    isUpToDate,
    versionDelta: hasUpdate ? `${updatableTargets[0].installedRow.installed_version} -> ${skill.version}` : skill.version,
    canApply,
    conflictCheck: {
      hasConflict: hasHardConflict,
      isDuplicate: isUpToDate,
      detailsHe,
    },
    scoreBefore: avgBefore,
    scoreAfter: avgAfter,
    delta: avgAfter - avgBefore,
    diffPreview,
  };
}

/**
 * Applies a skill injection safely to isolated staging target(s), creates a pre-inject snapshot,
 * re-scores project(s) in SQLite, and runs the Post-Injection Verification Audit.
 */
export function applySkillInjection(db, projectId, skillId) {
  const preview = previewSkillInjection(db, projectId, skillId);
  if (!preview.canApply) {
    throw new Error(preview.conflictCheck.detailsHe);
  }

  const targets = loadTargetProjects(db, projectId);
  const skill = loadSkill(db, skillId);
  const snapshotId = `snap-${projectId === '__ALL__' ? 'all' : targets[0].slug}-${skill.slug}-${Date.now()}`;
  const getInstalled = db.prepare('SELECT * FROM installed_skills WHERE project_id = ? AND skill_id = ?');
  const upsertInstalled = db.prepare(`
    INSERT INTO installed_skills (
      project_id, skill_id, skill_slug, installed_version, installed_hash, snapshot_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id, skill_id) DO UPDATE SET
      installed_version = excluded.installed_version,
      installed_hash = excluded.installed_hash,
      snapshot_id = excluded.snapshot_id,
      updated_at = excluded.updated_at
  `);

  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const backupEntries = [];
  const writtenFiles = [];

  for (const project of targets) {
    const installedRow = getInstalled.get(project.id, skill.id);
    const isUpdate = Boolean(
      installedRow &&
        (installedRow.installed_version !== skill.version || installedRow.installed_hash !== skill.contentHash)
    );
    const isAlreadyUpToDate = Boolean(
      installedRow &&
        installedRow.installed_version === skill.version &&
        installedRow.installed_hash === skill.contentHash
    );
    if (isAlreadyUpToDate) continue;

    if (!installedRow) {
      const existingTokens = [...project.existingRules, ...project.installedSkills];
      const check = checkConflictAndDeduplication(skill, existingTokens);
      if (check.hasConflict || check.isDuplicate) continue;
    }

    const targetDir = path.join(STAGING_TARGETS_DIR, project.slug, '.agents', 'skills');
    fs.mkdirSync(targetDir, { recursive: true });
    const targetFile = path.join(targetDir, `${skill.slug}.md`);

    const previousFileContent = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, 'utf8') : null;
    backupEntries.push({
      projectId: project.id,
      targetFile,
      scoreBefore: project.compositeScore,
      pillarsBefore: project.pillars,
      installedSkillsBefore: project.installedSkills,
      previousFileContent,
      previousInstalledRecord: installedRow
        ? {
            installedVersion: installedRow.installed_version,
            installedHash: installedRow.installed_hash,
            snapshotId: installedRow.snapshot_id,
          }
        : null,
    });

    const skillFileBody = sanitizeText(
      `# ${skill.title}\n\nVersion: ${skill.version}\nContent-Hash: ${skill.contentHash}\nDomain: ${skill.domain}\nTarget: ${project.name}\n\n## Mandatory Instructions\n${skill.instructions}\n`
    );
    fs.writeFileSync(targetFile, skillFileBody, 'utf8');
    writtenFiles.push(targetFile);

    upsertInstalled.run(
      project.id,
      skill.id,
      skill.slug,
      skill.version,
      skill.contentHash,
      snapshotId,
      new Date().toISOString()
    );

    const boosted = isUpdate
      ? { pillars: project.pillars, compositeScore: project.compositeScore }
      : computeBoostedPillars(project.pillars, skill.targetPillars);
    const nextInstalled = project.installedSkills.includes(skill.slug)
      ? project.installedSkills
      : [...project.installedSkills, skill.slug];

    db.prepare(
      `UPDATE projects SET
        previous_score = ?,
        composite_score = ?,
        uiux_score = ?,
        security_score = ?,
        code_quality_score = ?,
        logic_score = ?,
        installed_skills_json = ?,
        last_scanned_at = ?
       WHERE id = ?`
    ).run(
      project.compositeScore,
      boosted.compositeScore,
      boosted.pillars.uiux,
      boosted.pillars.security,
      boosted.pillars.codeQuality,
      boosted.pillars.logic,
      JSON.stringify(nextInstalled),
      new Date().toISOString(),
      project.id
    );
  }

  const backupPath = path.join(BACKUPS_DIR, `${snapshotId}.json`);
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        snapshotId,
        projectId,
        skillId: skill.id,
        entries: backupEntries,
        createdAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );

  const audit = runPostInjectionAudit(writtenFiles, skill, preview.scoreBefore, preview.scoreAfter);
  const deltaText = `${preview.scoreBefore} -> ${preview.scoreAfter}`;

  db.prepare(
    `INSERT INTO injection_snapshots (
      id, project_id, skill_id, backup_path, target_path,
      score_before, score_after, verification_score, verification_status,
      diff_preview, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'applied', ?)`
  ).run(
    snapshotId,
    projectId,
    skill.id,
    backupPath,
    writtenFiles[0] || '',
    preview.scoreBefore,
    preview.scoreAfter,
    audit.verificationScore,
    audit.verificationStatus,
    preview.diffPreview,
    new Date().toISOString()
  );

  db.prepare(
    `UPDATE evaluated_skills SET
      last_verification_score = ?,
      last_verification_status = ?,
      last_delta_text = ?,
      last_snapshot_id = ?
     WHERE id = ?`
  ).run(audit.verificationScore, audit.verificationStatus, deltaText, snapshotId, skill.id);

  return {
    snapshotId,
    projectId,
    skillSlug: skill.slug,
    actionMode: preview.actionMode,
    scoreBefore: preview.scoreBefore,
    scoreAfter: preview.scoreAfter,
    delta: preview.delta,
    deltaText,
    verificationScore: audit.verificationScore,
    verificationStatus: audit.verificationStatus,
    backupPath,
    targetFile: writtenFiles[0] || '',
  };
}

/**
 * Rolls back a previously applied skill injection using its pre-inject snapshot.
 */
export function rollbackSnapshot(db, snapshotId) {
  const snap = db.prepare('SELECT * FROM injection_snapshots WHERE id = ?').get(snapshotId);
  if (!snap) throw new Error(`Snapshot not found: ${snapshotId}`);
  if (snap.status === 'rolled_back') throw new Error('Snapshot already rolled back');

  const backup = JSON.parse(fs.readFileSync(snap.backup_path, 'utf8'));
  const entries = Array.isArray(backup.entries) ? backup.entries : [backup];

  for (const entry of entries) {
    const fileToRestore = entry.targetFile || snap.target_path;
    if (entry.previousFileContent === null) {
      if (fileToRestore && fs.existsSync(fileToRestore)) {
        fs.unlinkSync(fileToRestore);
      }
    } else if (fileToRestore) {
      fs.writeFileSync(fileToRestore, entry.previousFileContent, 'utf8');
    }

    if (entry.previousInstalledRecord) {
      db.prepare(
        `UPDATE installed_skills SET installed_version = ?, installed_hash = ?, snapshot_id = ?, updated_at = ?
         WHERE project_id = ? AND skill_id = ?`
      ).run(
        entry.previousInstalledRecord.installedVersion,
        entry.previousInstalledRecord.installedHash,
        entry.previousInstalledRecord.snapshotId,
        new Date().toISOString(),
        entry.projectId,
        snap.skill_id
      );
    } else {
      db.prepare('DELETE FROM installed_skills WHERE project_id = ? AND skill_id = ?').run(
        entry.projectId,
        snap.skill_id
      );
    }

    db.prepare(
      `UPDATE projects SET
        previous_score = NULL,
        composite_score = ?,
        uiux_score = ?,
        security_score = ?,
        code_quality_score = ?,
        logic_score = ?,
        installed_skills_json = ?,
        last_scanned_at = ?
       WHERE id = ?`
    ).run(
      entry.scoreBefore,
      entry.pillarsBefore.uiux,
      entry.pillarsBefore.security,
      entry.pillarsBefore.codeQuality,
      entry.pillarsBefore.logic,
      JSON.stringify(entry.installedSkillsBefore),
      new Date().toISOString(),
      entry.projectId
    );
  }

  db.prepare(`UPDATE injection_snapshots SET status = 'rolled_back', rolled_back_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    snapshotId
  );

  db.prepare(
    `UPDATE evaluated_skills SET
      last_verification_score = NULL,
      last_verification_status = '',
      last_delta_text = '',
      last_snapshot_id = ''
     WHERE last_snapshot_id = ?`
  ).run(snapshotId);

  return {
    snapshotId,
    projectId: snap.project_id,
    restoredScore: snap.score_before,
    status: 'rolled_back',
  };
}

/**
 * Toggles Mandatory-In-Every-Action status for a skill and syncs C:\SkillsFactory\data\MANDATORY_SKILLS.md.
 */
export function setSkillMandatoryStatus(db, skillId, isMandatory) {
  const skill = db.prepare('SELECT * FROM evaluated_skills WHERE id = ?').get(skillId);
  if (!skill) throw new Error(`Evaluated skill not found: ${skillId}`);
  if (skill.classification === 'rejected' && isMandatory) {
    throw new Error('לא ניתן לסמן סקיל שנדחה בסנדבוקס כמנדטורי');
  }

  db.prepare('UPDATE evaluated_skills SET is_mandatory = ? WHERE id = ?').run(isMandatory ? 1 : 0, skillId);

  const mandatorySkills = db
    .prepare('SELECT * FROM evaluated_skills WHERE is_mandatory = 1 ORDER BY deployment_fit_score DESC')
    .all();

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const globalDir = path.join(STAGING_TARGETS_DIR, '_global', '.agents', 'skills');
  fs.mkdirSync(globalDir, { recursive: true });

  const globalSkillFile = path.join(globalDir, `${skill.slug}.md`);
  const skillVersion = skill.version || '1.0.0';
  const skillHash =
    skill.content_hash || computeSkillContentHash({ version: skillVersion, instructions: skill.instructions });

  if (isMandatory) {
    fs.writeFileSync(
      globalSkillFile,
      sanitizeText(
        `# ${skill.title}\n\nVersion: ${skillVersion}\nContent-Hash: ${skillHash}\nPolicy: MANDATORY_CROSS_CUTTING\n\n## Instructions\n${skill.instructions}\n`
      ),
      'utf8'
    );
    db.prepare(`
      INSERT INTO installed_skills (
        project_id, skill_id, skill_slug, installed_version, installed_hash, snapshot_id, updated_at
      ) VALUES ('__GLOBAL__', ?, ?, ?, ?, 'mandatory-global', ?)
      ON CONFLICT(project_id, skill_id) DO UPDATE SET
        installed_version = excluded.installed_version,
        installed_hash = excluded.installed_hash,
        snapshot_id = excluded.snapshot_id,
        updated_at = excluded.updated_at
    `).run(skill.id, skill.slug, skillVersion, skillHash, new Date().toISOString());
  } else {
    if (fs.existsSync(globalSkillFile)) {
      fs.unlinkSync(globalSkillFile);
    }
    db.prepare("DELETE FROM installed_skills WHERE project_id = '__GLOBAL__' AND skill_id = ?").run(skill.id);
  }

  const registryLines = [
    '# Gravity Mandatory Skills Registry (`MANDATORY_SKILLS.md`)',
    '',
    `> עודכן אוטומטית על ידי מפעל סקילים | ${new Date().toISOString()}`,
    '> מדיניות אבטחה: 0 סודות, 0 מפתחות, 0 PII.',
    '',
    ...(mandatorySkills.length
      ? mandatorySkills.map(
          (m) =>
            `- **${m.title_he}** (\`${m.slug}\` | תחום: ${m.domain} | התאמה להטמעה: ${m.deployment_fit_score}/100)\n  - הנחיה: ${m.instructions}`
        )
      : ['- אין כרגע סקילים מנדטוריים פעילים.']),
    '',
  ];

  const cleanRegistry = sanitizeText(registryLines.join('\n'));
  const check = verifyZeroSecretsAndPII(cleanRegistry);
  if (!check.clean) {
    throw new Error('Mandatory registry blocked by zero-secrets/PII gate');
  }
  fs.writeFileSync(MANDATORY_REGISTRY_PATH, cleanRegistry, 'utf8');

  return {
    skillId,
    isMandatory: Boolean(isMandatory),
    mandatoryCount: mandatorySkills.length,
    registryPath: MANDATORY_REGISTRY_PATH,
  };
}

export function listSnapshots(db) {
  return db
    .prepare('SELECT * FROM injection_snapshots ORDER BY created_at DESC LIMIT 30')
    .all()
    .map((r) => ({
      id: r.id,
      projectId: r.project_id,
      skillId: r.skill_id,
      scoreBefore: r.score_before,
      scoreAfter: r.score_after,
      verificationScore: r.verification_score ?? 100,
      verificationStatus: r.verification_status || 'אומת בהצלחה',
      status: r.status,
      createdAt: r.created_at,
      rolledBackAt: r.rolled_back_at,
    }));
}
