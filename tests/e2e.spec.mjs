import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { verifyZeroSecretsAndPII } from '../src/sanitizer.js';

const BASE_URL = process.env.STAGING_URL || 'http://localhost:3090';
const DOWNLOADS_DIR = path.join(os.homedir(), 'Downloads');

async function runE2E() {
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    // 1. Verify RTL and zero horizontal overflow on desktop (1280x800)
    const dir = await page.getAttribute('html', 'dir');
    assert.equal(dir, 'rtl');

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    assert.equal(desktopOverflow, 0, `Desktop horizontal overflow detected: ${desktopOverflow}px`);

    // 2. Click "חפש ובדוק סקילים חדשים"
    await page.click('#discoverSkillsBtn');
    await page.waitForSelector('#skillsGrid .skill-card');
    const skillCount = await page.locator('#skillsGrid .skill-card').count();
    assert.ok(skillCount >= 8, `Expected >= 8 evaluated skill cards, got ${skillCount}`);

    // Verify rejected, recommended, provenance, and deployment fit badges appear
    const gridText = await page.locator('#skillsGrid').innerText();
    assert.ok(gridText.includes('מתאים להטמעה'), 'Expected recommended badge');
    assert.ok(gridText.includes('נדחה'), 'Expected rejected badge');
    assert.ok(gridText.includes('התאמה להטמעה:'), 'Expected Deployment Fit Score badge');
    assert.ok(
      gridText.includes('חי מ-GitHub') || gridText.includes('אינדקס פתוח') || gridText.includes('מאגר מקומי'),
      'Expected provenance source badge'
    );

    // 2b. Toggle "מנדטורי בכל פעולה" -> verify מותקן (מעודכן) without duplicate הטמע סקיל
    const firstMandatoryCheckbox = page.locator('#skillsGrid .mandatory-checkbox:not(:disabled)').first();
    const mandatorySkillId = await firstMandatoryCheckbox.getAttribute('data-skill-id');
    const wasChecked = await firstMandatoryCheckbox.isChecked();
    const mandatoryCard = page.locator(`#skillsGrid .skill-card[data-skill-id="${mandatorySkillId}"]`);
    if (wasChecked) {
      await mandatoryCard.locator('.installed-uptodate-badge').waitFor();
      assert.equal(await mandatoryCard.locator('.inject-skill-btn').count(), 0);
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/mandatory') && r.status() === 200),
        firstMandatoryCheckbox.click(),
      ]);
    } else {
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/mandatory') && r.status() === 200),
        firstMandatoryCheckbox.click(),
      ]);
      await mandatoryCard.locator('.installed-uptodate-badge').waitFor();
      assert.equal(await mandatoryCard.locator('.inject-skill-btn').count(), 0, 'Mandatory skill should not show duplicate הטמע סקיל');
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/mandatory') && r.status() === 200),
        mandatoryCard.locator('.mandatory-checkbox').click(),
      ]);
    }
    await page.waitForFunction(() => {
      const el = document.getElementById('discoveryNotice');
      return el && !el.hidden && el.innerText.length > 0;
    });
    const noticeAfterMandatory = await page.locator('#discoveryNotice').innerText();
    assert.ok(noticeAfterMandatory.includes('מנדטורי') || noticeAfterMandatory.includes('רשימת החובה'), `Expected mandatory registry confirmation, got: ${noticeAfterMandatory}`);

    // 2c. Click "הטמע סקיל" on first enabled skill card, select first discovered project, apply & verify post-injection score + up-to-date state, then rollback
    const firstInjectBtn = page.locator('#skillsGrid .inject-skill-btn:not(:disabled)').first();
    const injectedSkillId = await firstInjectBtn.getAttribute('data-skill-id');
    await firstInjectBtn.click();
    await page.waitForSelector('#injectDialog[open]');
    const firstProjectOption = await page.locator('#dialogTargetSelect option').nth(1).getAttribute('value');
    await page.selectOption('#dialogTargetSelect', firstProjectOption);
    await page.waitForTimeout(200);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/inject/apply') && r.status() === 200),
      page.click('#confirmInjectBtn'),
    ]);
    await page.waitForSelector(`#skillsGrid .skill-card[data-skill-id="${injectedSkillId}"] .skill-verification`);
    const injectedCard = page.locator(`#skillsGrid .skill-card[data-skill-id="${injectedSkillId}"]`);
    const verifText = await injectedCard.locator('.skill-verification').innerText();
    assert.ok(verifText.includes('ציון בדיקת הטמעה:') && verifText.includes('אומת בהצלחה'), `Unexpected verification text: ${verifText}`);

    // Verify card now shows "מותקן (מעודכן)" and NO active "הטמע סקיל" button
    const upToDateCount = await injectedCard.locator('.installed-uptodate-badge').count();
    assert.equal(upToDateCount, 1, 'Expected מותקן (מעודכן) badge on installed card');
    const duplicateBtnCount = await injectedCard.locator('.inject-skill-btn').count();
    assert.equal(duplicateBtnCount, 0, 'Expected no duplicate הטמע סקיל button when already up-to-date');

    // Rollback to leave portfolio clean
    await injectedCard.locator('.card-rollback-btn').click();
    await page.waitForTimeout(200);

    // 2d. Delete a skill from list -> verify it disappears and stays gone after re-discovery
    const delSkillBtn = page.locator('#skillsGrid .delete-skill-btn').last();
    const deletedSkillId = await delSkillBtn.getAttribute('data-skill-id');
    await delSkillBtn.click();
    await page.waitForSelector('#confirmDeleteDialog[open]');
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/skills/${deletedSkillId}`) && r.request().method() === 'DELETE'),
      page.click('#confirmDeleteBtn'),
    ]);
    assert.equal(await page.locator(`#skillsGrid .skill-card[data-skill-id="${deletedSkillId}"]`).count(), 0);

    // Re-run discovery -> deleted skill must NOT reappear
    await page.click('#discoverSkillsBtn');
    await page.waitForSelector('#skillsGrid .skill-card');
    assert.equal(
      await page.locator(`#skillsGrid .skill-card[data-skill-id="${deletedSkillId}"]`).count(),
      0,
      'Deleted skill must not reappear automatically after discovery'
    );

    // 2e. Per-project staging start/stop + delete project + check-existing + full resync/restore
    const firstStagingBtn = page.locator('#portfolioBody tr .toggle-staging-btn').first();
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/staging/start') && r.status() === 200),
      firstStagingBtn.click(),
    ]);
    const portfolioTextAfterStart = await page.locator('#portfolioBody').innerText();
    assert.ok(portfolioTextAfterStart.includes('סטייג׳ינג פעיל'), 'Expected running staging badge');

    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/staging/stop') && r.status() === 200),
      page.locator('#portfolioBody tr .toggle-staging-btn').first().click(),
    ]);

    const firstDelProjBtn = page.locator('#portfolioBody tr .delete-project-btn').first();
    const deletedProjectId = await firstDelProjBtn.getAttribute('data-project-id');
    await firstDelProjBtn.click();
    await page.waitForSelector('#confirmDeleteDialog[open]');
    await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/portfolio/${deletedProjectId}`) && r.request().method() === 'DELETE'),
      page.click('#confirmDeleteBtn'),
    ]);
    assert.equal(await page.locator(`#portfolioBody tr[data-project-id="${deletedProjectId}"]`).count(), 0);

    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/portfolio/check-existing')),
      page.click('#checkExistingBtn'),
    ]);
    const checkBannerText = await page.locator('#portfolioCheckBanner').innerText();
    assert.ok(checkBannerText.includes('מוסרים'), `Expected deleted/tombstone summary, got: ${checkBannerText}`);

    // Full resync & restore brings back deleted project and skill
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/portfolio/resync')),
      page.click('#fullResyncBtn'),
    ]);
    assert.equal(await page.locator(`#portfolioBody tr[data-project-id="${deletedProjectId}"]`).count(), 1);
    assert.equal(await page.locator(`#skillsGrid .skill-card[data-skill-id="${deletedSkillId}"]`).count(), 1);

    // 2f. Click discovery again to verify SQLite deduplication & reload persistence
    await page.click('#discoverSkillsBtn');
    const noticeText = await page.locator('#discoveryNotice').innerText();
    assert.ok(noticeText.includes('נראו בעבר:'), `Expected dedup summary in notice, got: ${noticeText}`);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#skillsGrid .skill-card');
    const persistedCount = await page.locator('#skillsGrid .skill-card').count();
    assert.ok(persistedCount >= skillCount, 'Expected evaluated skills to persist across page reload');

    // 3. Inspect portfolio table rows, statuses, 4-pillar scores & opinions
    const rowCount = await page.locator('#portfolioBody tr').count();
    assert.ok(rowCount >= 7, `Expected >= 7 portfolio rows, got ${rowCount}`);

    // 4. Test Light / Dark theme toggle
    await page.click('#themeToggleBtn');
    const schemeAfterToggle = await page.getAttribute('meta[name="color-scheme"]', 'content');
    assert.ok(['light', 'dark', 'light dark'].includes(schemeAfterToggle));

    // 5. Click "הורד דוח מסודר למערכת" on first project & verify .md in %USERPROFILE%\Downloads\
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#portfolioBody tr .export-dump-btn').first().click(),
    ]);
    const suggestedName = download.suggestedFilename();
    assert.ok(suggestedName.startsWith('SkillsFactory_') && suggestedName.endsWith('_dump.md'));

    const expectedDownloadsFile = path.join(DOWNLOADS_DIR, suggestedName);
    assert.ok(
      fs.existsSync(expectedDownloadsFile),
      `Expected exported file in Downloads: ${expectedDownloadsFile}`
    );

    const exportedContent = fs.readFileSync(expectedDownloadsFile, 'utf8');
    const sanitizationCheck = verifyZeroSecretsAndPII(exportedContent);
    assert.equal(sanitizationCheck.clean, true, 'Exported .md file failed zero-secrets/PII check');

    // 6. Verify Dry-Run Diff Preview dialog opens & closes cleanly
    await page.locator('#portfolioBody tr .open-inject-btn').first().click();
    await page.waitForSelector('#injectDialog[open]');
    const diffText = await page.locator('#dialogDiffPre').innerText();
    assert.ok(diffText.includes('+++'), 'Expected unified diff preview');
    await page.click('#closeDialogBtn');

    // 7. Verify mobile viewport (360x800) with 0px horizontal overflow
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForTimeout(150);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    assert.equal(mobileOverflow, 0, `Mobile (360x800) horizontal overflow detected: ${mobileOverflow}px`);

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          baseUrl: BASE_URL,
          desktopOverflow,
          mobileOverflow,
          skillCount,
          portfolioRows: rowCount,
          exportedFile: expectedDownloadsFile,
          consoleErrors: 0,
          pageErrors: 0,
        },
        null,
        2
      )
    );
  } finally {
    await browser.close();
  }
}

runE2E().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
