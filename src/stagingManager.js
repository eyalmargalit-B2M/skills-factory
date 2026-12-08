/**
 * Isolated Per-Project Staging Manager.
 * Launches lightweight local HTTP status servers strictly scoped to
 * C:\SkillsFactory\data\staging-targets\<slug> (never touching external repos).
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { sanitizeText } from './sanitizer.js';

const STAGING_TARGETS_DIR = path.resolve(process.cwd(), 'data', 'staging-targets');
const activeServers = new Map();

function upsertStagingState(db, { projectId, slug, status, port, stagingPath, lastError = '' }) {
  db.prepare(
    `INSERT INTO project_staging (project_id, slug, status, port, staging_path, pid, last_error, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       status = excluded.status,
       port = excluded.port,
       staging_path = excluded.staging_path,
       pid = excluded.pid,
       last_error = excluded.last_error,
       updated_at = excluded.updated_at`
  ).run(projectId, slug, status, port ?? null, stagingPath, process.pid, lastError, new Date().toISOString());
}

export async function startProjectStaging(db, project) {
  if (!project) throw new Error('Project not found');
  const existing = activeServers.get(project.id);
  const stagingPath = path.join(STAGING_TARGETS_DIR, project.slug);
  fs.mkdirSync(path.join(stagingPath, '.agents', 'skills'), { recursive: true });

  if (existing && existing.server.listening) {
    const addr = existing.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : existing.port;
    upsertStagingState(db, {
      projectId: project.id,
      slug: project.slug,
      status: 'running',
      port,
      stagingPath,
    });
    return { projectId: project.id, slug: project.slug, status: 'running', port, stagingPath };
  }

  const server = http.createServer((req, res) => {
    const skillsDir = path.join(stagingPath, '.agents', 'skills');
    const files = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir) : [];
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(
      JSON.stringify({
        ok: true,
        projectId: project.id,
        projectName: sanitizeText(project.name),
        stagingPath,
        isolatedMode: true,
        installedSkillFiles: files,
      })
    );
  });

  await new Promise((resolve, reject) => {
    server.once('error', (err) => {
      upsertStagingState(db, {
        projectId: project.id,
        slug: project.slug,
        status: 'error',
        port: null,
        stagingPath,
        lastError: err.message,
      });
      reject(err);
    });
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : null;
  activeServers.set(project.id, { server, port });

  upsertStagingState(db, {
    projectId: project.id,
    slug: project.slug,
    status: 'running',
    port,
    stagingPath,
  });

  return { projectId: project.id, slug: project.slug, status: 'running', port, stagingPath };
}

export async function stopProjectStaging(db, projectId, slug = '') {
  const existing = activeServers.get(projectId);
  if (existing) {
    await new Promise((resolve) => existing.server.close(() => resolve()));
    activeServers.delete(projectId);
  }
  const stagingPath = path.join(STAGING_TARGETS_DIR, slug || projectId);
  upsertStagingState(db, {
    projectId,
    slug: slug || projectId,
    status: 'idle',
    port: null,
    stagingPath,
  });
  return { projectId, status: 'idle', port: null, stagingPath };
}

export async function stopAllProjectStaging() {
  for (const [id, entry] of activeServers.entries()) {
    await new Promise((resolve) => entry.server.close(() => resolve()));
    activeServers.delete(id);
  }
}
