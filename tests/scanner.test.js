import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanPortfolioProjects } from '../src/scanner.js';
import { exportProjectDump } from '../src/exporter.js';
import { verifyZeroSecretsAndPII } from '../src/sanitizer.js';

test('portfolio scanner discovers workspace projects read-only with 4-pillar scores', () => {
  const tempWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-ws-'));
  const sampleProj = path.join(tempWorkspace, 'sample-monorepo');
  fs.mkdirSync(path.join(sampleProj, 'backend', 'app'), { recursive: true });
  fs.mkdirSync(path.join(sampleProj, 'frontend'), { recursive: true });
  fs.mkdirSync(path.join(sampleProj, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(sampleProj, '.gitignore'), 'node_modules/\n.env\n', 'utf8');
  fs.writeFileSync(path.join(sampleProj, '.env.example'), 'PORT=3000\n', 'utf8');
  fs.writeFileSync(path.join(sampleProj, 'GEMINI.md'), '# Rules\n', 'utf8');
  fs.writeFileSync(path.join(sampleProj, 'README.md'), '# Sample\n', 'utf8');
  fs.writeFileSync(path.join(sampleProj, 'backend', 'app', 'main.py'), 'BUILD_VERSION = "v2.4.1"\n', 'utf8');
  fs.writeFileSync(path.join(sampleProj, 'frontend', 'package.json'), '{"name":"sample","version":"2.4.1"}', 'utf8');
  fs.writeFileSync(path.join(sampleProj, 'tests', 'test_security_gate.py'), '', 'utf8');
  fs.writeFileSync(path.join(sampleProj, 'tests', 'test_rtl_layout.py'), '', 'utf8');

  try {
    const projects = scanPortfolioProjects({ customRoots: [tempWorkspace] });
    assert.ok(projects.length >= 1, 'Expected discovered project in workspace');

    const sample = projects.find((p) => p.name === 'sample-monorepo');
    assert.ok(sample, 'Expected sample-monorepo to be discovered');
    assert.equal(sample.revisionTag, 'v2.4.1');
    assert.ok(sample.compositeScore >= 90, `Expected high score, got ${sample.compositeScore}`);
    assert.ok(['פיתוח', 'פרודקשן'].includes(sample.status));
    assert.ok(sample.pillars.uiux >= 0 && sample.pillars.uiux <= 100);
    assert.ok(sample.pillars.security >= 0 && sample.pillars.security <= 100);
    assert.ok(sample.pillars.codeQuality >= 0 && sample.pillars.codeQuality <= 100);
    assert.ok(sample.pillars.logic >= 0 && sample.pillars.logic <= 100);
    assert.ok(Array.isArray(sample.opinions) && sample.opinions.length > 0);
  } finally {
    fs.rmSync(tempWorkspace, { recursive: true, force: true });
  }
});

test('exporter writes sanitized .md dump with 0 secrets and 0 PII', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-export-'));
  process.env.SKILLS_FACTORY_DOWNLOADS_DIR = tempDir;

  const projects = scanPortfolioProjects({ customRoots: [path.dirname(process.cwd())] });
  const dump = exportProjectDump(projects[0], []);
  assert.ok(fs.existsSync(dump.filePath));
  assert.ok(dump.filename.startsWith('SkillsFactory_') && dump.filename.endsWith('_dump.md'));

  const content = fs.readFileSync(dump.filePath, 'utf8');
  const check = verifyZeroSecretsAndPII(content);
  assert.equal(check.clean, true);

  delete process.env.SKILLS_FACTORY_DOWNLOADS_DIR;
  fs.rmSync(tempDir, { recursive: true, force: true });
});
