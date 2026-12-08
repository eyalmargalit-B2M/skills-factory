/**
 * Skills Factory ("מפעל סקילים") HTTP Server on http://localhost:3090
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  deleteProjectTombstone,
  deleteSkillTombstone,
  getDb,
  listDeletedProjects,
  listDeletedSkills,
  listDiscoveryRuns,
  listEvaluatedSkills,
  listProjects,
  restoreDeletedProjects,
  restoreDeletedSkills,
  saveDiscoveryRun,
  saveEvaluatedSkills,
  saveProjects,
} from './db.js';
import { discoverAndEvaluateSkills } from './discovery.js';
import { exportPortfolioSummaryDump, exportProjectDump } from './exporter.js';
import {
  applySkillInjection,
  listSnapshots,
  previewSkillInjection,
  rollbackSnapshot,
  setSkillMandatoryStatus,
} from './injector.js';
import { sanitizeValue } from './sanitizer.js';
import { scanPortfolioProjects } from './scanner.js';
import { startProjectStaging, stopProjectStaging } from './stagingManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3090);

export function createApp(customDbPath) {
  const app = express();
  const db = getDb(customDbPath);
  app.locals.db = db;

  // Seed initial portfolio scan if empty
  if (listProjects(db).length === 0) {
    const initialProjects = scanPortfolioProjects();
    saveProjects(db, initialProjects);
  }

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Strict security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; base-uri 'self';"
    );
    next();
  });

  app.use(express.static(PUBLIC_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'skills-factory', port: PORT, timestamp: new Date().toISOString() });
  });

  app.get('/api/portfolio', (_req, res) => {
    const projects = listProjects(db);
    const deletedProjects = listDeletedProjects(db);
    res.json(sanitizeValue({ projects, deletedProjects }));
  });

  app.post('/api/portfolio/scan', (_req, res) => {
    const scanned = scanPortfolioProjects();
    saveProjects(db, scanned);
    const projects = listProjects(db);
    const deletedProjects = listDeletedProjects(db);
    res.json(sanitizeValue({ projects, deletedProjects, scannedAt: new Date().toISOString() }));
  });

  app.get('/api/portfolio/check-existing', (_req, res) => {
    const scanned = scanPortfolioProjects();
    const deleted = listDeletedProjects(db);
    const deletedIds = new Set(deleted.map((d) => d.projectId));
    const active = listProjects(db);
    res.json(
      sanitizeValue({
        existingCount: scanned.length,
        activeCount: active.length,
        deletedCount: deleted.length,
        activeProjects: active.map((p) => ({ id: p.id, name: p.name, status: p.status, rootPath: p.rootPath })),
        deletedProjects: deleted,
        detectedNonDeleted: scanned
          .filter((p) => !deletedIds.has(p.id))
          .map((p) => ({ id: p.id, name: p.name, rootPath: p.rootPath })),
      })
    );
  });

  app.post('/api/portfolio/resync', (req, res) => {
    const restoreProjects = Boolean(req.body?.restoreProjects);
    const restoreSkills = Boolean(req.body?.restoreSkills);
    const projectIds = Array.isArray(req.body?.projectIds) ? req.body.projectIds : null;
    const skillIds = Array.isArray(req.body?.skillIds) ? req.body.skillIds : null;

    let restoredProjectsCount = 0;
    let restoredSkillsCount = 0;

    if (restoreProjects) {
      restoredProjectsCount = restoreDeletedProjects(db, projectIds).restoredCount;
    }
    if (restoreSkills) {
      restoredSkillsCount = restoreDeletedSkills(db, skillIds).restoredCount;
    }

    const scanned = scanPortfolioProjects();
    saveProjects(db, scanned, { ignoreTombstones: false });

    res.json(
      sanitizeValue({
        projects: listProjects(db),
        deletedProjects: listDeletedProjects(db),
        skills: listEvaluatedSkills(db, 'all'),
        deletedSkills: listDeletedSkills(db),
        restoredProjectsCount,
        restoredSkillsCount,
      })
    );
  });

  app.delete('/api/portfolio/:id', async (req, res) => {
    try {
      const id = String(req.params.id);
      await stopProjectStaging(db, id);
      const result = deleteProjectTombstone(db, id);
      return res.json(
        sanitizeValue({
          ...result,
          projects: listProjects(db),
          deletedProjects: listDeletedProjects(db),
        })
      );
    } catch (err) {
      return res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/portfolio/:id/staging/start', async (req, res) => {
    try {
      const id = String(req.params.id);
      const project = listProjects(db).find((p) => p.id === id);
      if (!project) return res.status(404).json({ error: 'Project not found' });
      const staging = await startProjectStaging(db, project);
      return res.json(sanitizeValue({ staging, projects: listProjects(db) }));
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/portfolio/:id/staging/stop', async (req, res) => {
    try {
      const id = String(req.params.id);
      const project = listProjects(db).find((p) => p.id === id);
      const staging = await stopProjectStaging(db, id, project?.slug || id);
      return res.json(sanitizeValue({ staging, projects: listProjects(db) }));
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/skills', (req, res) => {
    const domain = typeof req.query.domain === 'string' ? req.query.domain : 'all';
    const skills = listEvaluatedSkills(db, domain);
    const deletedSkills = listDeletedSkills(db);
    const runs = listDiscoveryRuns(db, 5);
    res.json(sanitizeValue({ skills, deletedSkills, runs }));
  });

  app.delete('/api/skills/:id', (req, res) => {
    try {
      const result = deleteSkillTombstone(db, String(req.params.id));
      return res.json(
        sanitizeValue({
          ...result,
          skills: listEvaluatedSkills(db, 'all'),
          deletedSkills: listDeletedSkills(db),
        })
      );
    } catch (err) {
      return res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/skills/restore', (req, res) => {
    const skillIds = Array.isArray(req.body?.skillIds) ? req.body.skillIds : null;
    const { restoredCount } = restoreDeletedSkills(db, skillIds);
    res.json(
      sanitizeValue({
        restoredCount,
        skills: listEvaluatedSkills(db, 'all'),
        deletedSkills: listDeletedSkills(db),
      })
    );
  });

  app.post('/api/skills/discover', async (req, res) => {
    try {
      const domain = typeof req.body?.domain === 'string' ? req.body.domain : 'all';
      const result = await discoverAndEvaluateSkills(domain);
      const { newlyFoundCount, previouslySeenCount } = saveEvaluatedSkills(db, result.skills);
      const runRecord = {
        id: `run-${Date.now()}`,
        domain,
        totalFetched: result.skills.length,
        newCount: newlyFoundCount,
        seenCount: previouslySeenCount,
        sources: result.telemetry.sources,
        fallbackUsed: result.telemetry.fallbackUsed,
        createdAt: new Date().toISOString(),
      };
      saveDiscoveryRun(db, runRecord);
      const allSkills = listEvaluatedSkills(db, domain);
      const runs = listDiscoveryRuns(db, 5);
      res.json(
        sanitizeValue({
          skills: allSkills,
          evaluatedCount: result.skills.length,
          newlyFoundCount,
          previouslySeenCount,
          telemetry: result.telemetry,
          runs,
          domain,
        })
      );
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/skills/:id/mandatory', (req, res) => {
    try {
      const mandatory = Boolean(req.body?.mandatory);
      const result = setSkillMandatoryStatus(db, String(req.params.id), mandatory);
      const skills = listEvaluatedSkills(db, 'all');
      return res.json(sanitizeValue({ ...result, skills }));
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/export/project/:id/download', (req, res) => {
    const projects = listProjects(db);
    const project = projects.find((p) => p.id === req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const recommended = listEvaluatedSkills(db).filter((s) => s.classification === 'recommended');
    const dump = exportProjectDump(project, recommended);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${dump.filename}"`);
    res.setHeader('X-Export-Path', encodeURIComponent(dump.filePath));
    return res.send(dump.content);
  });

  app.get('/api/export/portfolio/download', (_req, res) => {
    const projects = listProjects(db);
    const dump = exportPortfolioSummaryDump(projects);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${dump.filename}"`);
    res.setHeader('X-Export-Path', encodeURIComponent(dump.filePath));
    return res.send(dump.content);
  });

  app.post('/api/inject/preview', (req, res) => {
    try {
      const { projectId, skillId } = req.body || {};
      if (!projectId || !skillId) {
        return res.status(400).json({ error: 'projectId and skillId are required' });
      }
      const preview = previewSkillInjection(db, String(projectId), String(skillId));
      return res.json(sanitizeValue(preview));
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/inject/apply', (req, res) => {
    try {
      const { projectId, skillId } = req.body || {};
      if (!projectId || !skillId) {
        return res.status(400).json({ error: 'projectId and skillId are required' });
      }
      const result = applySkillInjection(db, String(projectId), String(skillId));
      return res.json(sanitizeValue(result));
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/inject/rollback', (req, res) => {
    try {
      const { snapshotId } = req.body || {};
      if (!snapshotId) {
        return res.status(400).json({ error: 'snapshotId is required' });
      }
      const result = rollbackSnapshot(db, String(snapshotId));
      return res.json(sanitizeValue(result));
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/snapshots', (_req, res) => {
    res.json(sanitizeValue({ snapshots: listSnapshots(db) }));
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`Skills Factory staging server running at http://localhost:${PORT}`);
  });
}
