import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { stopAllProjectStaging } from '../src/stagingManager.js';

test('API lifecycle: health, discover, preview, apply with delta, and rollback', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-api-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = createApp(dbPath);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const discover = await fetch(`${base}/api/skills/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'all' }),
    }).then((r) => r.json());
    assert.ok(discover.skills.length >= 8);
    assert.ok(discover.skills.some((s) => s.classification === 'rejected'));
    assert.ok(discover.skills.some((s) => s.classification === 'recommended'));

    const portfolio = await fetch(`${base}/api/portfolio`).then((r) => r.json());
    const targetProject = portfolio.projects[0];
    const targetSkill = discover.skills.find((s) => s.classification === 'recommended');

    const preview = await fetch(`${base}/api/inject/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: targetProject.id, skillId: targetSkill.id }),
    }).then((r) => r.json());
    assert.equal(preview.canApply, true);
    assert.ok(preview.diffPreview.includes('+++'));

    const applied = await fetch(`${base}/api/inject/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: targetProject.id, skillId: targetSkill.id }),
    }).then((r) => r.json());
    assert.ok(applied.scoreAfter >= applied.scoreBefore);
    assert.ok(applied.verificationScore >= 85);
    assert.equal(applied.verificationStatus, 'אומת בהצלחה');
    assert.ok(fs.existsSync(applied.backupPath));

    // Re-previewing same version must block duplicate injection (isUpToDate === true)
    const dupPreview = await fetch(`${base}/api/inject/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: targetProject.id, skillId: targetSkill.id }),
    }).then((r) => r.json());
    assert.equal(dupPreview.canApply, false);
    assert.equal(dupPreview.isUpToDate, true);

    // Simulate a newer skill version (1.1.0) in DB -> preview & apply update
    app.locals.db
      .prepare("UPDATE evaluated_skills SET version = '1.1.0', content_hash = 'newhash110' WHERE id = ?")
      .run(targetSkill.id);

    const updatePreview = await fetch(`${base}/api/inject/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: targetProject.id, skillId: targetSkill.id }),
    }).then((r) => r.json());
    assert.equal(updatePreview.canApply, true);
    assert.equal(updatePreview.actionMode, 'update');
    assert.equal(updatePreview.hasUpdate, true);

    const updated = await fetch(`${base}/api/inject/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: targetProject.id, skillId: targetSkill.id }),
    }).then((r) => r.json());
    assert.equal(updated.actionMode, 'update');
    assert.ok(updated.verificationScore >= 85);

    // Rollback update restores v1.0.0
    const rollbackUpdate = await fetch(`${base}/api/inject/rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshotId: updated.snapshotId }),
    }).then((r) => r.json());
    assert.equal(rollbackUpdate.status, 'rolled_back');

    const installedAfterRollback = app.locals.db
      .prepare('SELECT installed_version FROM installed_skills WHERE project_id = ? AND skill_id = ?')
      .get(targetProject.id, targetSkill.id);
    assert.equal(installedAfterRollback.installed_version, '1.0.0');

    const secondSkill = discover.skills.find((s) => s.classification === 'recommended' && s.id !== targetSkill.id);
    const mandatoryRes = await fetch(`${base}/api/skills/${encodeURIComponent(secondSkill.id)}/mandatory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mandatory: true }),
    }).then((r) => r.json());
    assert.equal(mandatoryRes.isMandatory, true);
    assert.ok(fs.existsSync(mandatoryRes.registryPath));

    const updatedSkillAfterMandatory = mandatoryRes.skills.find((s) => s.id === secondSkill.id);
    assert.equal(updatedSkillAfterMandatory.isInstalled, true);
    assert.equal(updatedSkillAfterMandatory.isUpToDate, true);

    // Tombstone delete skill -> re-discover must NOT bring it back
    const delSkill = await fetch(`${base}/api/skills/${encodeURIComponent(secondSkill.id)}`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(delSkill.deleted, true);
    assert.equal(delSkill.skills.some((s) => s.id === secondSkill.id), false);

    const rediscover = await fetch(`${base}/api/skills/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'all' }),
    }).then((r) => r.json());
    assert.equal(rediscover.skills.some((s) => s.id === secondSkill.id), false);

    // Per-project isolated staging start & stop
    const stagingStart = await fetch(`${base}/api/portfolio/${encodeURIComponent(targetProject.id)}/staging/start`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(stagingStart.staging.status, 'running');
    assert.ok(stagingStart.staging.port > 0);
    const stagingPing = await fetch(`http://127.0.0.1:${stagingStart.staging.port}`).then((r) => r.json());
    assert.equal(stagingPing.ok, true);
    assert.equal(stagingPing.isolatedMode, true);

    const stagingStop = await fetch(`${base}/api/portfolio/${encodeURIComponent(targetProject.id)}/staging/stop`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(stagingStop.staging.status, 'idle');

    // Delete project -> scan & check-existing must NOT re-add it
    const delProj = await fetch(`${base}/api/portfolio/${encodeURIComponent(targetProject.id)}`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(delProj.deleted, true);
    assert.equal(delProj.projects.some((p) => p.id === targetProject.id), false);

    await fetch(`${base}/api/portfolio/scan`, { method: 'POST' });
    const checkExisting = await fetch(`${base}/api/portfolio/check-existing`).then((r) => r.json());
    assert.ok(checkExisting.deletedCount >= 1);
    assert.equal(checkExisting.activeProjects.some((p) => p.id === targetProject.id), false);

    // Explicit full resync / restore brings back deleted project & skill
    const resynced = await fetch(`${base}/api/portfolio/resync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restoreProjects: true, restoreSkills: true }),
    }).then((r) => r.json());
    assert.ok(resynced.projects.some((p) => p.id === targetProject.id));
    assert.ok(resynced.skills.some((s) => s.id === secondSkill.id));

    const rolledBack = await fetch(`${base}/api/inject/rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshotId: applied.snapshotId }),
    }).then((r) => r.json());
    assert.equal(rolledBack.status, 'rolled_back');
    assert.equal(rolledBack.restoredScore, applied.scoreBefore);
  } finally {
    await stopAllProjectStaging();
    await new Promise((resolve) => server.close(resolve));
    try {
      app.locals.db.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
