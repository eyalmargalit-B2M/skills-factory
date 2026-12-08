/**
 * Persistent SQLite storage for Skills Factory using Node's built-in node:sqlite.
 * Stored at C:\SkillsFactory\data\skills_factory.db.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeSkillContentHash } from './sandbox.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'skills_factory.db');

let dbInstance = null;

function ensureColumn(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function getDb(customPath = DB_PATH) {
  if (dbInstance && customPath === DB_PATH) {
    return dbInstance;
  }

  const dir = path.dirname(customPath);
  fs.mkdirSync(dir, { recursive: true });

  const db = new DatabaseSync(customPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      root_path TEXT NOT NULL,
      status TEXT NOT NULL,
      revision_tag TEXT NOT NULL,
      composite_score INTEGER NOT NULL,
      previous_score INTEGER,
      uiux_score INTEGER NOT NULL,
      security_score INTEGER NOT NULL,
      code_quality_score INTEGER NOT NULL,
      logic_score INTEGER NOT NULL,
      opinions_json TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      installed_skills_json TEXT NOT NULL,
      existing_rules_json TEXT NOT NULL,
      last_scanned_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS evaluated_skills (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      title_he TEXT NOT NULL,
      domain TEXT NOT NULL,
      source TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'local:fallback',
      source_url TEXT NOT NULL DEFAULT '',
      dedup_hash TEXT NOT NULL DEFAULT '',
      seen_count INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL DEFAULT '',
      license TEXT NOT NULL,
      value_score INTEGER NOT NULL,
      classification TEXT NOT NULL,
      classification_he TEXT NOT NULL,
      rejection_reason TEXT NOT NULL,
      summary_he TEXT NOT NULL,
      instructions TEXT NOT NULL,
      target_pillars_json TEXT NOT NULL,
      checks_json TEXT NOT NULL,
      evaluated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS discovery_runs (
      id TEXT PRIMARY KEY,
      domain TEXT NOT NULL,
      total_fetched INTEGER NOT NULL,
      new_count INTEGER NOT NULL,
      seen_count INTEGER NOT NULL,
      sources_json TEXT NOT NULL,
      fallback_used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS injection_snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      skill_id TEXT NOT NULL,
      backup_path TEXT NOT NULL,
      target_path TEXT NOT NULL,
      score_before INTEGER NOT NULL,
      score_after INTEGER NOT NULL,
      diff_preview TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      rolled_back_at TEXT
    );

    CREATE TABLE IF NOT EXISTS installed_skills (
      project_id TEXT NOT NULL,
      skill_id TEXT NOT NULL,
      skill_slug TEXT NOT NULL,
      installed_version TEXT NOT NULL,
      installed_hash TEXT NOT NULL,
      snapshot_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, skill_id)
    );

    CREATE TABLE IF NOT EXISTS deleted_skills (
      skill_id TEXT PRIMARY KEY,
      skill_slug TEXT NOT NULL DEFAULT '',
      title_he TEXT NOT NULL DEFAULT '',
      deleted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deleted_projects (
      project_id TEXT PRIMARY KEY,
      project_name TEXT NOT NULL DEFAULT '',
      root_path TEXT NOT NULL DEFAULT '',
      deleted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_staging (
      project_id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      port INTEGER,
      staging_path TEXT NOT NULL,
      pid INTEGER,
      last_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `);

  // Safe migrations for pre-existing DBs
  ensureColumn(db, 'evaluated_skills', 'source_type', "TEXT NOT NULL DEFAULT 'local:fallback'");
  ensureColumn(db, 'evaluated_skills', 'source_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'evaluated_skills', 'dedup_hash', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'evaluated_skills', 'seen_count', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'evaluated_skills', 'first_seen_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'evaluated_skills', 'deployment_fit_score', 'INTEGER NOT NULL DEFAULT 70');
  ensureColumn(db, 'evaluated_skills', 'mandatory_recommended', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'evaluated_skills', 'mandatory_label_he', "TEXT NOT NULL DEFAULT 'ממוקד משימה / אופציונלי'");
  ensureColumn(db, 'evaluated_skills', 'mandatory_reason_he', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'evaluated_skills', 'is_mandatory', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'evaluated_skills', 'last_verification_score', 'INTEGER');
  ensureColumn(db, 'evaluated_skills', 'last_verification_status', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'evaluated_skills', 'last_delta_text', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'evaluated_skills', 'last_snapshot_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'evaluated_skills', 'version', "TEXT NOT NULL DEFAULT '1.0.0'");
  ensureColumn(db, 'evaluated_skills', 'content_hash', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'injection_snapshots', 'verification_score', 'INTEGER NOT NULL DEFAULT 100');
  ensureColumn(db, 'injection_snapshots', 'verification_status', "TEXT NOT NULL DEFAULT 'אומת בהצלחה'");

  if (customPath === DB_PATH) {
    dbInstance = db;
  }
  return db;
}

export function saveProjects(db, projects, options = {}) {
  const ignoreTombstones = Boolean(options.ignoreTombstones);
  const deletedIds = ignoreTombstones
    ? new Set()
    : new Set(db.prepare('SELECT project_id FROM deleted_projects').all().map((r) => r.project_id));

  const upsert = db.prepare(`
    INSERT INTO projects (
      id, name, slug, root_path, status, revision_tag,
      composite_score, previous_score,
      uiux_score, security_score, code_quality_score, logic_score,
      opinions_json, evidence_json, installed_skills_json, existing_rules_json, last_scanned_at
    ) VALUES (
      @id, @name, @slug, @root_path, @status, @revision_tag,
      @composite_score, @previous_score,
      @uiux_score, @security_score, @code_quality_score, @logic_score,
      @opinions_json, @evidence_json, @installed_skills_json, @existing_rules_json, @last_scanned_at
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      root_path = excluded.root_path,
      status = excluded.status,
      revision_tag = excluded.revision_tag,
      composite_score = excluded.composite_score,
      previous_score = COALESCE(projects.previous_score, excluded.previous_score),
      uiux_score = excluded.uiux_score,
      security_score = excluded.security_score,
      code_quality_score = excluded.code_quality_score,
      logic_score = excluded.logic_score,
      opinions_json = excluded.opinions_json,
      evidence_json = excluded.evidence_json,
      existing_rules_json = excluded.existing_rules_json,
      last_scanned_at = excluded.last_scanned_at
  `);

  const tx = db.prepare('SELECT id, previous_score, installed_skills_json FROM projects WHERE id = ?');
  const installedRows = db
    .prepare(
      `SELECT ins.project_id, ins.skill_slug, es.target_pillars_json
       FROM installed_skills ins
       LEFT JOIN evaluated_skills es ON es.id = ins.skill_id`
    )
    .all();

  for (const p of projects) {
    if (deletedIds.has(p.id)) {
      continue;
    }
    const existing = tx.get(p.id);
    const existingInstalled = existing ? JSON.parse(existing.installed_skills_json || '[]') : [];
    const activeInstalls = installedRows.filter((r) => r.project_id === p.id || r.project_id === '__GLOBAL__');

    const pillars = { ...p.pillars };
    const mergedSlugs = new Set(existingInstalled);
    for (const inst of activeInstalls) {
      mergedSlugs.add(inst.skill_slug);
      try {
        for (const key of JSON.parse(inst.target_pillars_json || '[]')) {
          if (key in pillars) {
            pillars[key] = Math.min(100, pillars[key] + 7);
          }
        }
      } catch {}
    }

    const compositeScore = Math.round(
      pillars.uiux * 0.25 + pillars.security * 0.3 + pillars.codeQuality * 0.25 + pillars.logic * 0.2
    );

    upsert.run({
      id: p.id,
      name: p.name,
      slug: p.slug,
      root_path: p.rootPath,
      status: p.status,
      revision_tag: p.revisionTag,
      composite_score: compositeScore,
      previous_score: existing?.previous_score ?? p.previousScore ?? null,
      uiux_score: pillars.uiux,
      security_score: pillars.security,
      code_quality_score: pillars.codeQuality,
      logic_score: pillars.logic,
      opinions_json: JSON.stringify(p.opinions),
      evidence_json: JSON.stringify(p.evidence),
      installed_skills_json: JSON.stringify(Array.from(mergedSlugs)),
      existing_rules_json: JSON.stringify(p.existingRules || []),
      last_scanned_at: p.lastScannedAt,
    });
  }
}

export function listProjects(db) {
  const rows = db
    .prepare(
      `SELECT p.*, ps.status AS staging_status, ps.port AS staging_port, ps.staging_path AS staging_path, ps.last_error AS staging_error
       FROM projects p
       LEFT JOIN project_staging ps ON ps.project_id = p.id
       WHERE p.id NOT IN (SELECT project_id FROM deleted_projects)
       ORDER BY p.composite_score ASC, p.name ASC`
    )
    .all();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    rootPath: r.root_path,
    status: r.status,
    revisionTag: r.revision_tag,
    compositeScore: r.composite_score,
    previousScore: r.previous_score,
    pillars: {
      uiux: r.uiux_score,
      security: r.security_score,
      codeQuality: r.code_quality_score,
      logic: r.logic_score,
    },
    opinions: JSON.parse(r.opinions_json),
    evidence: JSON.parse(r.evidence_json),
    installedSkills: JSON.parse(r.installed_skills_json),
    existingRules: JSON.parse(r.existing_rules_json),
    lastScannedAt: r.last_scanned_at,
    staging: {
      status: r.staging_status || 'idle',
      port: r.staging_port ?? null,
      stagingPath: r.staging_path || `data/staging-targets/${r.slug}`,
      lastError: r.staging_error || '',
    },
  }));
}

export function saveEvaluatedSkills(db, skills) {
  const findExisting = db.prepare(
    "SELECT id, seen_count, first_seen_at FROM evaluated_skills WHERE id = ? OR (dedup_hash != '' AND dedup_hash = ?)"
  );
  const upsert = db.prepare(`
    INSERT INTO evaluated_skills (
      id, slug, title, title_he, domain, source, source_type, source_url, dedup_hash,
      version, content_hash,
      seen_count, first_seen_at, license, value_score, deployment_fit_score,
      mandatory_recommended, mandatory_label_he, mandatory_reason_he, is_mandatory,
      classification, classification_he, rejection_reason, summary_he,
      instructions, target_pillars_json, checks_json, evaluated_at
    ) VALUES (
      @id, @slug, @title, @title_he, @domain, @source, @source_type, @source_url, @dedup_hash,
      @version, @content_hash,
      @seen_count, @first_seen_at, @license, @value_score, @deployment_fit_score,
      @mandatory_recommended, @mandatory_label_he, @mandatory_reason_he, @is_mandatory,
      @classification, @classification_he, @rejection_reason, @summary_he,
      @instructions, @target_pillars_json, @checks_json, @evaluated_at
    )
    ON CONFLICT(id) DO UPDATE SET
      source = excluded.source,
      source_type = excluded.source_type,
      source_url = excluded.source_url,
      dedup_hash = excluded.dedup_hash,
      version = excluded.version,
      content_hash = excluded.content_hash,
      seen_count = excluded.seen_count,
      license = excluded.license,
      value_score = excluded.value_score,
      deployment_fit_score = excluded.deployment_fit_score,
      mandatory_recommended = excluded.mandatory_recommended,
      mandatory_label_he = excluded.mandatory_label_he,
      mandatory_reason_he = excluded.mandatory_reason_he,
      classification = excluded.classification,
      classification_he = excluded.classification_he,
      rejection_reason = excluded.rejection_reason,
      summary_he = excluded.summary_he,
      instructions = excluded.instructions,
      checks_json = excluded.checks_json,
      evaluated_at = excluded.evaluated_at
  `);

  let newlyFoundCount = 0;
  let previouslySeenCount = 0;
  let skippedDeletedCount = 0;
  const seenHashesInBatch = new Set();
  const deletedSkillRows = db.prepare('SELECT skill_id, skill_slug FROM deleted_skills').all();
  const deletedIds = new Set(deletedSkillRows.map((d) => d.skill_id));
  const deletedSlugs = new Set(deletedSkillRows.map((d) => d.skill_slug).filter(Boolean));

  for (const s of skills) {
    if (deletedIds.has(s.id) || (s.slug && deletedSlugs.has(s.slug))) {
      skippedDeletedCount += 1;
      continue;
    }
    const hash = s.dedupHash || s.id;
    if (seenHashesInBatch.has(hash)) {
      continue;
    }
    seenHashesInBatch.add(hash);

    const existing = findExisting.get(s.id, hash);
    const isNew = !existing;
    if (isNew) {
      newlyFoundCount += 1;
    } else {
      previouslySeenCount += 1;
    }

    const targetId = existing?.id || s.id;
    const seenCount = existing ? existing.seen_count + 1 : 1;
    const firstSeenAt = existing?.first_seen_at || s.evaluatedAt;

    upsert.run({
      id: targetId,
      slug: s.slug,
      title: s.title,
      title_he: s.titleHe,
      domain: s.domain,
      source: s.source,
      source_type: s.sourceType || 'local:fallback',
      source_url: s.sourceUrl || '',
      dedup_hash: hash,
      version: s.version || '1.0.0',
      content_hash: s.contentHash || '',
      seen_count: seenCount,
      first_seen_at: firstSeenAt,
      license: s.license,
      value_score: s.valueScore,
      deployment_fit_score: s.deploymentFitScore ?? 70,
      mandatory_recommended: s.mandatoryRecommended ? 1 : 0,
      mandatory_label_he: s.mandatoryLabelHe || 'ממוקד משימה / אופציונלי',
      mandatory_reason_he: s.mandatoryReasonHe || '',
      is_mandatory: s.isMandatory ? 1 : 0,
      classification: s.classification,
      classification_he: s.classificationHe,
      rejection_reason: s.rejectionReason,
      summary_he: s.summaryHe,
      instructions: s.instructions,
      target_pillars_json: JSON.stringify(s.targetPillars || []),
      checks_json: JSON.stringify(s.checks || []),
      evaluated_at: s.evaluatedAt,
    });
  }

  return { newlyFoundCount, previouslySeenCount, skippedDeletedCount };
}

export function listEvaluatedSkills(db, domain = 'all') {
  const rows =
    domain && domain !== 'all'
      ? db
          .prepare(
            'SELECT * FROM evaluated_skills WHERE domain = ? AND id NOT IN (SELECT skill_id FROM deleted_skills) ORDER BY value_score DESC, evaluated_at DESC'
          )
          .all(domain)
      : db
          .prepare(
            'SELECT * FROM evaluated_skills WHERE id NOT IN (SELECT skill_id FROM deleted_skills) ORDER BY value_score DESC, evaluated_at DESC'
          )
          .all();

  const installedRows = db.prepare('SELECT * FROM installed_skills ORDER BY updated_at DESC').all();
  const installedBySkill = new Map();
  for (const ir of installedRows) {
    if (!installedBySkill.has(ir.skill_id)) {
      installedBySkill.set(ir.skill_id, []);
    }
    installedBySkill.get(ir.skill_id).push(ir);
  }

  // Also index slugs present in projects.installed_skills_json for backward compatibility
  const projectRows = db.prepare('SELECT id, installed_skills_json FROM projects').all();
  const projectInstalledSlugs = new Set();
  for (const pr of projectRows) {
    try {
      for (const slug of JSON.parse(pr.installed_skills_json || '[]')) {
        projectInstalledSlugs.add(slug);
      }
    } catch {}
  }

  return rows.map((r) => {
    const candidateVersion = r.version || '1.0.0';
    const candidateHash =
      r.content_hash || computeSkillContentHash({ version: candidateVersion, instructions: r.instructions });
    const targets = installedBySkill.get(r.id) || [];
    const isMandatoryActive = Boolean(r.is_mandatory);
    const hasLegacyProjectInstall = projectInstalledSlugs.has(r.slug);

    const isInstalled = targets.length > 0 || isMandatoryActive || hasLegacyProjectInstall;
    const latestInstall = targets[0] || null;
    const installedVersion = latestInstall?.installed_version || (isInstalled ? candidateVersion : '');
    const installedHash = latestInstall?.installed_hash || (isInstalled ? candidateHash : '');

    const isUpToDate =
      isInstalled &&
      (targets.length > 0
        ? targets.every((t) => t.installed_version === candidateVersion && t.installed_hash === candidateHash)
        : true);
    const hasUpdate =
      isInstalled &&
      targets.length > 0 &&
      targets.some((t) => t.installed_version !== candidateVersion || t.installed_hash !== candidateHash);

    return {
      id: r.id,
      slug: r.slug,
      title: r.title,
      titleHe: r.title_he,
      domain: r.domain,
      source: r.source,
      sourceType: r.source_type || 'local:fallback',
      sourceUrl: r.source_url || '',
      dedupHash: r.dedup_hash || '',
      version: candidateVersion,
      contentHash: candidateHash,
      isInstalled,
      installedVersion,
      installedHash,
      installedTargetsCount: targets.length,
      isUpToDate,
      hasUpdate,
      seenCount: r.seen_count ?? 1,
      firstSeenAt: r.first_seen_at || r.evaluated_at,
      license: r.license,
      valueScore: r.value_score,
      deploymentFitScore: r.deployment_fit_score ?? 70,
      mandatoryRecommended: Boolean(r.mandatory_recommended),
      mandatoryLabelHe: r.mandatory_label_he || 'ממוקד משימה / אופציונלי',
      mandatoryReasonHe: r.mandatory_reason_he || '',
      isMandatory: Boolean(r.is_mandatory),
      lastVerificationScore: r.last_verification_score ?? null,
      lastVerificationStatus: r.last_verification_status || '',
      lastDeltaText: r.last_delta_text || '',
      lastSnapshotId: r.last_snapshot_id || '',
      classification: r.classification,
      classificationHe: r.classification_he,
      rejectionReason: r.rejection_reason,
      summaryHe: r.summary_he,
      instructions: r.instructions,
      targetPillars: JSON.parse(r.target_pillars_json),
      checks: JSON.parse(r.checks_json),
      evaluatedAt: r.evaluated_at,
    };
  });
}

export function saveDiscoveryRun(db, run) {
  db.prepare(`
    INSERT INTO discovery_runs (
      id, domain, total_fetched, new_count, seen_count, sources_json, fallback_used, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    run.id,
    run.domain,
    run.totalFetched,
    run.newCount,
    run.seenCount,
    JSON.stringify(run.sources || []),
    run.fallbackUsed ? 1 : 0,
    run.createdAt
  );
}

export function listDiscoveryRuns(db, limit = 10) {
  return db
    .prepare('SELECT * FROM discovery_runs ORDER BY created_at DESC LIMIT ?')
    .all(limit)
    .map((r) => ({
      id: r.id,
      domain: r.domain,
      totalFetched: r.total_fetched,
      newCount: r.new_count,
      seenCount: r.seen_count,
      sources: JSON.parse(r.sources_json),
      fallbackUsed: Boolean(r.fallback_used),
      createdAt: r.created_at,
    }));
}

export function deleteSkillTombstone(db, skillId) {
  const row = db.prepare('SELECT id, slug, title_he FROM evaluated_skills WHERE id = ?').get(skillId);
  if (!row) throw new Error(`Skill not found: ${skillId}`);

  db.prepare(
    `INSERT INTO deleted_skills (skill_id, skill_slug, title_he, deleted_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(skill_id) DO UPDATE SET deleted_at = excluded.deleted_at`
  ).run(row.id, row.slug || '', row.title_he || '', new Date().toISOString());

  db.prepare('UPDATE evaluated_skills SET is_mandatory = 0 WHERE id = ?').run(row.id);
  db.prepare("DELETE FROM installed_skills WHERE project_id = '__GLOBAL__' AND skill_id = ?").run(row.id);

  return { skillId: row.id, slug: row.slug, deleted: true };
}

export function listDeletedSkills(db) {
  return db
    .prepare('SELECT skill_id, skill_slug, title_he, deleted_at FROM deleted_skills ORDER BY deleted_at DESC')
    .all()
    .map((r) => ({
      skillId: r.skill_id,
      slug: r.skill_slug,
      titleHe: r.title_he,
      deletedAt: r.deleted_at,
    }));
}

export function restoreDeletedSkills(db, skillIds = null) {
  if (Array.isArray(skillIds) && skillIds.length > 0) {
    const del = db.prepare('DELETE FROM deleted_skills WHERE skill_id = ?');
    for (const id of skillIds) del.run(id);
    return { restoredCount: skillIds.length };
  }
  const info = db.prepare('DELETE FROM deleted_skills').run();
  return { restoredCount: Number(info.changes || 0) };
}

export function deleteProjectTombstone(db, projectId) {
  const row = db.prepare('SELECT id, name, root_path FROM projects WHERE id = ?').get(projectId);
  if (!row) throw new Error(`Project not found: ${projectId}`);

  db.prepare(
    `INSERT INTO deleted_projects (project_id, project_name, root_path, deleted_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET deleted_at = excluded.deleted_at`
  ).run(row.id, row.name || '', row.root_path || '', new Date().toISOString());

  return { projectId: row.id, name: row.name, deleted: true };
}

export function listDeletedProjects(db) {
  return db
    .prepare('SELECT project_id, project_name, root_path, deleted_at FROM deleted_projects ORDER BY deleted_at DESC')
    .all()
    .map((r) => ({
      projectId: r.project_id,
      name: r.project_name,
      rootPath: r.root_path,
      deletedAt: r.deleted_at,
    }));
}

export function restoreDeletedProjects(db, projectIds = null) {
  if (Array.isArray(projectIds) && projectIds.length > 0) {
    const del = db.prepare('DELETE FROM deleted_projects WHERE project_id = ?');
    for (const id of projectIds) del.run(id);
    return { restoredCount: projectIds.length };
  }
  const info = db.prepare('DELETE FROM deleted_projects').run();
  return { restoredCount: Number(info.changes || 0) };
}
