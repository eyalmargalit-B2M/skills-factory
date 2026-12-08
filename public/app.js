/**
 * Skills Factory Client Controller (Vanilla ES6, Hebrew RTL, Zero External Deps)
 */

const state = {
  projects: [],
  deletedProjects: [],
  skills: [],
  deletedSkills: [],
  snapshots: [],
  activeProjectId: null,
  pendingDelete: null,
};

const els = {
  kpiTotalProjects: document.getElementById('kpiTotalProjects'),
  kpiAvgScore: document.getElementById('kpiAvgScore'),
  kpiStatusSplit: document.getElementById('kpiStatusSplit'),
  kpiEvaluatedSkills: document.getElementById('kpiEvaluatedSkills'),
  domainFilter: document.getElementById('domainFilter'),
  discoverSkillsBtn: document.getElementById('discoverSkillsBtn'),
  discoveryNotice: document.getElementById('discoveryNotice'),
  skillsGrid: document.getElementById('skillsGrid'),
  statusFilter: document.getElementById('statusFilter'),
  checkExistingBtn: document.getElementById('checkExistingBtn'),
  fullResyncBtn: document.getElementById('fullResyncBtn'),
  rescanPortfolioBtn: document.getElementById('rescanPortfolioBtn'),
  portfolioCheckBanner: document.getElementById('portfolioCheckBanner'),
  portfolioBody: document.getElementById('portfolioBody'),
  snapshotsList: document.getElementById('snapshotsList'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeLabel: document.getElementById('themeLabel'),
  injectDialog: document.getElementById('injectDialog'),
  injectDialogTitle: document.getElementById('injectDialogTitle'),
  closeDialogBtn: document.getElementById('closeDialogBtn'),
  cancelDialogBtn: document.getElementById('cancelDialogBtn'),
  dialogTargetSelect: document.getElementById('dialogTargetSelect'),
  dialogSkillSelect: document.getElementById('dialogSkillSelect'),
  dialogConflictBox: document.getElementById('dialogConflictBox'),
  dialogDeltaBox: document.getElementById('dialogDeltaBox'),
  dialogDeltaValue: document.getElementById('dialogDeltaValue'),
  dialogDiffPre: document.getElementById('dialogDiffPre'),
  confirmInjectBtn: document.getElementById('confirmInjectBtn'),
  confirmDeleteDialog: document.getElementById('confirmDeleteDialog'),
  confirmDeleteMessage: document.getElementById('confirmDeleteMessage'),
  confirmDeleteBtn: document.getElementById('confirmDeleteBtn'),
  cancelDeleteBtn: document.getElementById('cancelDeleteBtn'),
  closeDeleteDialogBtn: document.getElementById('closeDeleteDialogBtn'),
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getEffectiveScheme() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const content = meta?.content || 'light dark';
  if (content === 'dark' || content === 'light') return content;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function updateThemeButtonLabel() {
  const effective = getEffectiveScheme();
  els.themeLabel.textContent = effective === 'dark' ? 'מצב בהיר' : 'מצב כהה';
}

function toggleTheme() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const currentRendered = getEffectiveScheme();
  const target = currentRendered === 'dark' ? 'light' : 'dark';
  const systemScheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

  try {
    if (target === systemScheme) {
      localStorage.removeItem('color-scheme');
      meta.content = 'light dark';
    } else {
      localStorage.setItem('color-scheme', target);
      meta.content = target;
    }
  } catch {
    meta.content = target;
  }
  updateThemeButtonLabel();
}

function renderKpis() {
  const total = state.projects.length;
  const avg = total
    ? Math.round(state.projects.reduce((sum, p) => sum + p.compositeScore, 0) / total)
    : 0;
  const prod = state.projects.filter((p) => p.status === 'פרודקשן').length;
  const dev = total - prod;

  els.kpiTotalProjects.textContent = String(total);
  els.kpiAvgScore.textContent = `${avg}/100`;
  els.kpiStatusSplit.textContent = `${prod} / ${dev}`;
  els.kpiEvaluatedSkills.textContent = String(state.skills.length);
}

function formatSourceBadge(sourceType) {
  if (sourceType === 'live:github') {
    return { label: 'חי מ-GitHub', cls: 'badge-ok' };
  }
  if (sourceType === 'live:open-index') {
    return { label: 'אינדקס פתוח', cls: 'badge-ok' };
  }
  return { label: 'מאגר מקומי', cls: 'badge-neutral' };
}

function renderSkills() {
  if (!state.skills.length) {
    els.skillsGrid.innerHTML =
      '<div class="empty-state">יש ללחוץ על <strong>חפש ובדוק סקילים חדשים</strong> כדי להריץ את מנוע הגילוי והסנדבוקס האבטחתי.</div>';
    return;
  }

  els.skillsGrid.innerHTML = state.skills
    .map((skill) => {
      const badgeClass =
        skill.classification === 'recommended'
          ? 'badge-ok'
          : skill.classification === 'conditional'
            ? 'badge-warn'
            : 'badge-bad';

      const srcBadge = formatSourceBadge(skill.sourceType);
      const seenLabel = skill.seenCount > 1 ? `נראה ${skill.seenCount} פעמים` : 'חדש בסבב';
      const safeHref =
        skill.sourceUrl && skill.sourceUrl.startsWith('https://')
          ? `<a class="skill-link" href="${escapeHtml(skill.sourceUrl)}" target="_blank" rel="noopener noreferrer"><bdi dir="ltr">${escapeHtml(skill.sourceUrl)}</bdi></a>`
          : '';
      const isRejected = skill.classification === 'rejected';
      const fitScore = skill.deploymentFitScore ?? 70;
      const policyBadgeClass = skill.mandatoryRecommended ? 'badge-ok' : 'badge-neutral';
      const hasVerification = skill.lastVerificationScore != null;
      const isUpToDate = Boolean(skill.isUpToDate);
      const hasUpdate = Boolean(skill.hasUpdate);

      let actionControlHtml = '';
      if (isUpToDate) {
        actionControlHtml = `<span class="badge badge-ok installed-uptodate-badge">מותקן (מעודכן) <bdi dir="ltr">v${escapeHtml(skill.installedVersion || skill.version || '1.0.0')}</bdi></span>`;
      } else if (hasUpdate) {
        actionControlHtml = `
          <div class="update-action-group">
            <span class="badge badge-warn">גרסה חדשה זמינה <bdi dir="ltr">${escapeHtml(skill.installedVersion)} -> ${escapeHtml(skill.version)}</bdi></span>
            <button
              type="button"
              class="btn btn-primary btn-sm inject-skill-btn update-skill-btn"
              data-skill-id="${escapeHtml(skill.id)}"
            >עדכן סקיל</button>
          </div>
        `;
      } else {
        actionControlHtml = `
          <button
            type="button"
            class="btn btn-primary btn-sm inject-skill-btn"
            data-skill-id="${escapeHtml(skill.id)}"
            ${isRejected ? 'disabled title="נדחה בסנדבוקס — לא ניתן להטמיע"' : ''}
          >הטמע סקיל</button>
        `;
      }

      return `
        <article class="skill-card" data-skill-id="${escapeHtml(skill.id)}" data-source-type="${escapeHtml(skill.sourceType || 'local:fallback')}">
          <div class="skill-top">
            <h3 class="skill-title">${escapeHtml(skill.titleHe)}</h3>
            <span class="badge ${badgeClass}">${escapeHtml(skill.classificationHe)}</span>
          </div>
          <div class="skill-meta">
            <span class="badge ${srcBadge.cls}">${escapeHtml(srcBadge.label)}</span>
            <span class="badge badge-neutral"><bdi dir="ltr">${escapeHtml(skill.domain)}</bdi></span>
            <span class="badge badge-neutral"><bdi dir="ltr">${escapeHtml(skill.license)}</bdi></span>
            <span class="badge badge-neutral tabular">${escapeHtml(seenLabel)}</span>
            <span class="badge badge-neutral tabular">ציון ערך: <bdi dir="ltr">${skill.valueScore}</bdi></span>
            <span class="badge badge-ok tabular">התאמה להטמעה: <bdi dir="ltr">${fitScore}</bdi></span>
          </div>
          <p class="skill-summary">${escapeHtml(skill.summaryHe)}</p>
          ${safeHref}
          <div class="skill-policy">
            <span class="badge ${policyBadgeClass}">${escapeHtml(skill.mandatoryLabelHe || 'ממוקד משימה / אופציונלי')}</span>
            <span> — ${escapeHtml(skill.mandatoryReasonHe || '')}</span>
          </div>
          ${
            hasVerification
              ? `<div class="skill-verification">
                  <span class="tabular">ציון בדיקת הטמעה: <strong><bdi dir="ltr">${skill.lastVerificationScore}/100</bdi></strong> (${escapeHtml(skill.lastVerificationStatus || 'אומת בהצלחה')}${skill.lastDeltaText ? ` | <bdi dir="ltr">${escapeHtml(skill.lastDeltaText)}</bdi>` : ''})</span>
                  ${
                    skill.lastSnapshotId
                      ? `<button type="button" class="btn btn-secondary btn-sm card-rollback-btn" data-snapshot-id="${escapeHtml(skill.lastSnapshotId)}">שחזור</button>`
                      : ''
                  }
                </div>`
              : ''
          }
          ${
            skill.rejectionReason
              ? `<p class="skill-reason">נימוק סנדבוקס: ${escapeHtml(skill.rejectionReason)}</p>`
              : ''
          }
          <div class="skill-actions">
            ${actionControlHtml}
            <label class="mandatory-toggle">
              <input
                type="checkbox"
                class="mandatory-checkbox"
                data-skill-id="${escapeHtml(skill.id)}"
                ${skill.isMandatory ? 'checked' : ''}
                ${isRejected ? 'disabled' : ''}
              >
              <span>מנדטורי בכל פעולה</span>
            </label>
            <button
              type="button"
              class="btn btn-danger btn-sm delete-skill-btn"
              data-skill-id="${escapeHtml(skill.id)}"
              data-skill-title="${escapeHtml(skill.titleHe)}"
            >מחק סקיל</button>
          </div>
        </article>
      `;
    })
    .join('');

  for (const btn of els.skillsGrid.querySelectorAll('.inject-skill-btn')) {
    btn.addEventListener('click', () => openInjectModal('__ALL__', btn.dataset.skillId));
  }
  for (const btn of els.skillsGrid.querySelectorAll('.card-rollback-btn')) {
    btn.addEventListener('click', () => handleRollback(btn.dataset.snapshotId));
  }
  for (const chk of els.skillsGrid.querySelectorAll('.mandatory-checkbox')) {
    chk.addEventListener('change', () => handleMandatoryToggle(chk.dataset.skillId, chk.checked));
  }
  for (const btn of els.skillsGrid.querySelectorAll('.delete-skill-btn')) {
    btn.addEventListener('click', () =>
      openDeleteConfirm('skill', btn.dataset.skillId, `האם להסיר את הסקיל "${btn.dataset.skillTitle}" מהרשימה? הוא לא יחזור אוטומטית בסריקות הבאות עד לשחזור יזום.`)
    );
  }
}

function renderPortfolio() {
  const filter = els.statusFilter.value;
  const list =
    filter === 'all' ? state.projects : state.projects.filter((p) => p.status === filter);

  els.portfolioBody.innerHTML = list
    .map((proj) => {
      const statusBadge = proj.status === 'פרודקשן' ? 'badge-ok' : 'badge-warn';
      const deltaMarkup =
        proj.previousScore != null && proj.compositeScore !== proj.previousScore
          ? `<span class="score-delta tabular"><bdi dir="ltr">${proj.previousScore} -> ${proj.compositeScore}</bdi></span>`
          : '';

      const opinionsHtml = (proj.opinions || [])
        .map((op) => `<li>${escapeHtml(op)}</li>`)
        .join('');

      const stagingRunning = proj.staging?.status === 'running';
      const stagingBadge = stagingRunning
        ? `<span class="badge badge-ok tabular">סטייג׳ינג פעיל <bdi dir="ltr">:${proj.staging.port}</bdi></span>`
        : '<span class="badge badge-neutral">סטייג׳ינג כבוי</span>';

      return `
        <tr data-project-id="${escapeHtml(proj.id)}">
          <td>
            <div class="project-name"><bdi dir="auto">${escapeHtml(proj.name)}</bdi></div>
            <span class="project-path mono"><bdi dir="ltr">${escapeHtml(proj.rootPath)}</bdi></span>
            <div class="staging-status-box">
              ${stagingBadge}
              <span class="project-path mono"><bdi dir="ltr">${escapeHtml(proj.staging?.stagingPath || `data/staging-targets/${proj.slug}`)}</bdi></span>
            </div>
          </td>
          <td>
            <span class="badge ${statusBadge}">${escapeHtml(proj.status)}</span>
            <div class="project-path mono"><bdi dir="ltr">${escapeHtml(proj.revisionTag)}</bdi></div>
          </td>
          <td>
            <span class="score-main tabular">${proj.compositeScore}</span>
            ${deltaMarkup}
          </td>
          <td>
            <div class="pillars-list tabular">
              <div class="pillar-item"><span>חוויית משתמש</span><strong>${proj.pillars.uiux}</strong></div>
              <div class="pillar-item"><span>סייבר ואבטחה</span><strong>${proj.pillars.security}</strong></div>
              <div class="pillar-item"><span>איכות הקוד</span><strong>${proj.pillars.codeQuality}</strong></div>
              <div class="pillar-item"><span>לוגיקה ופונק׳</span><strong>${proj.pillars.logic}</strong></div>
            </div>
          </td>
          <td>
            <ul class="opinions-list">${opinionsHtml}</ul>
          </td>
          <td>
            <div class="row-actions">
              <a
                class="btn btn-secondary btn-sm export-dump-btn"
                href="/api/export/project/${encodeURIComponent(proj.id)}/download"
                download="SkillsFactory_${encodeURIComponent(proj.name.replace(/[^a-zA-Z0-9_-]+/g, '_'))}_dump.md"
              >הורד דוח מסודר למערכת</a>
              <button
                type="button"
                class="btn btn-primary btn-sm open-inject-btn"
                data-project-id="${escapeHtml(proj.id)}"
              >תצוגה מקדימה והטמעה</button>
              <button
                type="button"
                class="btn btn-secondary btn-sm toggle-staging-btn"
                data-project-id="${escapeHtml(proj.id)}"
                data-staging-running="${stagingRunning ? '1' : '0'}"
              >${stagingRunning ? 'עצור סטייגינג' : 'הרם סטייגינג'}</button>
              <button
                type="button"
                class="btn btn-danger btn-sm delete-project-btn"
                data-project-id="${escapeHtml(proj.id)}"
                data-project-name="${escapeHtml(proj.name)}"
              >מחק פרויקט</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  for (const btn of els.portfolioBody.querySelectorAll('.open-inject-btn')) {
    btn.addEventListener('click', () => openInjectModal(btn.dataset.projectId));
  }
  for (const btn of els.portfolioBody.querySelectorAll('.toggle-staging-btn')) {
    btn.addEventListener('click', () =>
      handleToggleProjectStaging(btn.dataset.projectId, btn.dataset.stagingRunning === '1', btn)
    );
  }
  for (const btn of els.portfolioBody.querySelectorAll('.delete-project-btn')) {
    btn.addEventListener('click', () =>
      openDeleteConfirm('project', btn.dataset.projectId, `האם להסיר את הפרויקט "${btn.dataset.projectName}" מהרשימה? הוא לא יחזור אוטומטית בסריקות רגילות עד לסנכרון מלא / שחזור.`)
    );
  }
}

function renderSnapshots() {
  if (!state.snapshots.length) {
    els.snapshotsList.innerHTML = '<div class="empty-state">טרם בוצעו הטמעות סקילים בסבב הנוכחי.</div>';
    return;
  }

  els.snapshotsList.innerHTML = state.snapshots
    .map((snap) => {
      const isApplied = snap.status === 'applied';
      return `
        <div class="snapshot-row">
          <div>
            <strong><bdi dir="ltr">${escapeHtml(snap.projectId)}</bdi></strong>
            <span> — סקיל: <bdi dir="ltr">${escapeHtml(snap.skillId)}</bdi></span>
            <span class="tabular"> | ציון: <bdi dir="ltr">${snap.scoreBefore} -> ${snap.scoreAfter}</bdi></span>
          </div>
          <div>
            ${
              isApplied
                ? `<button type="button" class="btn btn-secondary btn-sm rollback-btn" data-snapshot-id="${escapeHtml(snap.id)}">שחזור לגרסה קודמת</button>`
                : '<span class="badge badge-neutral">שוחזר</span>'
            }
          </div>
        </div>
      `;
    })
    .join('');

  for (const btn of els.snapshotsList.querySelectorAll('.rollback-btn')) {
    btn.addEventListener('click', () => handleRollback(btn.dataset.snapshotId));
  }
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function loadInitialState() {
  const [portfolioData, skillsData, snapshotsData] = await Promise.all([
    fetchJson('/api/portfolio'),
    fetchJson('/api/skills'),
    fetchJson('/api/snapshots'),
  ]);
  state.projects = portfolioData.projects || [];
  state.deletedProjects = portfolioData.deletedProjects || [];
  state.skills = skillsData.skills || [];
  state.deletedSkills = skillsData.deletedSkills || [];
  state.snapshots = snapshotsData.snapshots || [];
  renderKpis();
  renderSkills();
  renderPortfolio();
  renderSnapshots();
}

function openDeleteConfirm(kind, id, message) {
  state.pendingDelete = { kind, id };
  els.confirmDeleteMessage.textContent = message;
  els.confirmDeleteDialog.showModal();
}

async function handleConfirmDelete() {
  if (!state.pendingDelete) return;
  const { kind, id } = state.pendingDelete;
  els.confirmDeleteBtn.disabled = true;
  try {
    if (kind === 'skill') {
      const data = await fetchJson(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.skills = data.skills || [];
      state.deletedSkills = data.deletedSkills || [];
      renderKpis();
      renderSkills();
    } else if (kind === 'project') {
      const data = await fetchJson(`/api/portfolio/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.projects = data.projects || [];
      state.deletedProjects = data.deletedProjects || [];
      renderKpis();
      renderPortfolio();
    }
    els.confirmDeleteDialog.close();
    state.pendingDelete = null;
  } finally {
    els.confirmDeleteBtn.disabled = false;
  }
}

async function handleToggleProjectStaging(projectId, isRunning, btn) {
  btn.disabled = true;
  try {
    const endpoint = isRunning
      ? `/api/portfolio/${encodeURIComponent(projectId)}/staging/stop`
      : `/api/portfolio/${encodeURIComponent(projectId)}/staging/start`;
    const data = await fetchJson(endpoint, { method: 'POST' });
    state.projects = data.projects || [];
    renderPortfolio();
    els.portfolioCheckBanner.hidden = false;
    els.portfolioCheckBanner.className = 'status-banner is-ok';
    els.portfolioCheckBanner.textContent = isRunning
      ? `סטייג׳ינג מבודד נעצר עבור ${projectId}.`
      : `סטייג׳ינג מבודד פעיל עבור ${projectId} בפורט ${data.staging.port} (${data.staging.stagingPath}).`;
  } catch (err) {
    els.portfolioCheckBanner.hidden = false;
    els.portfolioCheckBanner.className = 'status-banner is-bad';
    els.portfolioCheckBanner.textContent = `שגיאה בהפעלת סטייג׳ינג: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

async function handleCheckExistingProjects() {
  els.checkExistingBtn.disabled = true;
  try {
    const data = await fetchJson('/api/portfolio/check-existing');
    els.portfolioCheckBanner.hidden = false;
    els.portfolioCheckBanner.className = 'status-banner is-ok';
    const deletedNames = (data.deletedProjects || []).map((d) => d.projectName).join(', ');
    els.portfolioCheckBanner.textContent =
      data.deletedCount > 0
        ? `בדיקת פרויקטים קיימים: ${data.activeCount} פעילים, ${data.deletedCount} מוסרים/ב-Tombstone (${deletedNames}). פרויקטים מוסרים לא מוחזרים אוטומטית.`
        : `בדיקת פרויקטים קיימים: כל ${data.activeCount} הפרויקטים פעילים (0 מוסרים).`;
  } finally {
    els.checkExistingBtn.disabled = false;
  }
}

async function handleFullResync() {
  els.fullResyncBtn.disabled = true;
  try {
    const data = await fetchJson('/api/portfolio/resync', {
      method: 'POST',
      body: JSON.stringify({ restoreProjects: true, restoreSkills: true }),
    });
    state.projects = data.projects || [];
    state.deletedProjects = data.deletedProjects || [];
    state.skills = data.skills || [];
    state.deletedSkills = data.deletedSkills || [];
    renderKpis();
    renderSkills();
    renderPortfolio();
    els.portfolioCheckBanner.hidden = false;
    els.portfolioCheckBanner.className = 'status-banner is-ok';
    els.portfolioCheckBanner.textContent = `סנכרון מלא הושלם: שוחזרו ${data.restoredProjectsCount} פרויקטים ו-${data.restoredSkillsCount} סקילים.`;
  } finally {
    els.fullResyncBtn.disabled = false;
  }
}

async function handleDiscoverSkills() {
  const domain = els.domainFilter.value;
  els.discoverSkillsBtn.disabled = true;
  try {
    const data = await fetchJson('/api/skills/discover', {
      method: 'POST',
      body: JSON.stringify({ domain }),
    });
    state.skills = data.skills || [];
    renderKpis();
    renderSkills();

    const recommendedCount = state.skills.filter((s) => s.classification === 'recommended').length;
    const rejectedCount = state.skills.filter((s) => s.classification === 'rejected').length;
    const liveCount = data.telemetry?.liveCount ?? 0;
    const newCount = data.newlyFoundCount ?? 0;
    const seenCount = data.previouslySeenCount ?? 0;
    els.discoveryNotice.hidden = false;
    els.discoveryNotice.className = 'status-banner is-ok';
    els.discoveryNotice.textContent = `בדיקת הסנדבוקס הושלמה: ${recommendedCount} מתאימים להטמעה, ${rejectedCount} נדחו | מקורות חיים: ${liveCount} | חדשים: ${newCount}, נראו בעבר: ${seenCount}.`;
  } catch (err) {
    els.discoveryNotice.hidden = false;
    els.discoveryNotice.className = 'status-banner is-bad';
    els.discoveryNotice.textContent = `שגיאה בהרצת מנוע הגילוי: ${err.message}`;
  } finally {
    els.discoverSkillsBtn.disabled = false;
  }
}

async function handleRescanPortfolio() {
  els.rescanPortfolioBtn.disabled = true;
  try {
    const data = await fetchJson('/api/portfolio/scan', { method: 'POST' });
    state.projects = data.projects || [];
    renderKpis();
    renderPortfolio();
  } finally {
    els.rescanPortfolioBtn.disabled = false;
  }
}

async function handleMandatoryToggle(skillId, mandatory) {
  try {
    const data = await fetchJson(`/api/skills/${encodeURIComponent(skillId)}/mandatory`, {
      method: 'POST',
      body: JSON.stringify({ mandatory }),
    });
    if (Array.isArray(data.skills)) {
      state.skills = data.skills;
      renderSkills();
    }
    els.discoveryNotice.hidden = false;
    els.discoveryNotice.className = 'status-banner is-ok';
    els.discoveryNotice.textContent = mandatory
      ? `הסקיל סומן כמנדטורי בכל פעולה ונשמר ברישום (${data.mandatoryCount} סקילים מנדטוריים פעילים).`
      : `הסקיל הוסר מרשימת החובה הרוחבית (${data.mandatoryCount} סקילים מנדטוריים פעילים).`;
  } catch (err) {
    els.discoveryNotice.hidden = false;
    els.discoveryNotice.className = 'status-banner is-bad';
    els.discoveryNotice.textContent = err.message;
  }
}

async function openInjectModal(projectId = '__ALL__', preferredSkillId = null) {
  state.activeProjectId = projectId || '__ALL__';
  if (!state.skills.length) {
    await handleDiscoverSkills();
  }

  els.dialogTargetSelect.innerHTML = [
    '<option value="__ALL__">כל הפרויקטים (רוחבי)</option>',
    ...state.projects.map(
      (p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.status)})</option>`
    ),
  ].join('');
  els.dialogTargetSelect.value = state.activeProjectId;

  const eligibleSkills = state.skills.filter((s) => s.classification !== 'rejected');
  els.dialogSkillSelect.innerHTML = eligibleSkills
    .map(
      (s) =>
        `<option value="${escapeHtml(s.id)}">${escapeHtml(s.titleHe)} (${escapeHtml(s.domain)} | התאמה: ${s.deploymentFitScore ?? 70})</option>`
    )
    .join('');
  if (preferredSkillId && eligibleSkills.some((s) => s.id === preferredSkillId)) {
    els.dialogSkillSelect.value = preferredSkillId;
  }

  const proj = state.projects.find((p) => p.id === state.activeProjectId);
  els.injectDialogTitle.textContent =
    state.activeProjectId === '__ALL__'
      ? 'תצוגה מקדימה והטמעה — כל הפרויקטים (רוחבי)'
      : `תצוגה מקדימה והטמעה — ${proj ? proj.name : state.activeProjectId}`;

  els.injectDialog.showModal();
  await refreshPreview();
}

async function refreshPreview() {
  state.activeProjectId = els.dialogTargetSelect.value || '__ALL__';
  const skillId = els.dialogSkillSelect.value;
  if (!state.activeProjectId || !skillId) return;

  try {
    const preview = await fetchJson('/api/inject/preview', {
      method: 'POST',
      body: JSON.stringify({ projectId: state.activeProjectId, skillId }),
    });

    els.dialogDiffPre.textContent = preview.diffPreview;
    els.dialogDeltaBox.hidden = false;
    els.dialogDeltaValue.textContent = `${preview.scoreBefore} -> ${preview.scoreAfter} (+${preview.delta})`;
    els.dialogConflictBox.hidden = false;
    els.dialogConflictBox.className = preview.canApply ? 'status-banner is-ok' : 'status-banner is-bad';
    els.dialogConflictBox.textContent = preview.conflictCheck.detailsHe;
    els.confirmInjectBtn.textContent = preview.actionMode === 'update' ? 'בצע עדכון ובדוק' : 'בצע הטמעה ובדוק';
    els.confirmInjectBtn.disabled = !preview.canApply;
  } catch (err) {
    els.dialogConflictBox.hidden = false;
    els.dialogConflictBox.className = 'status-banner is-bad';
    els.dialogConflictBox.textContent = err.message;
    els.confirmInjectBtn.disabled = true;
  }
}

async function handleConfirmInject() {
  const skillId = els.dialogSkillSelect.value;
  if (!state.activeProjectId || !skillId) return;

  els.confirmInjectBtn.disabled = true;
  try {
    await fetchJson('/api/inject/apply', {
      method: 'POST',
      body: JSON.stringify({ projectId: state.activeProjectId, skillId }),
    });
    els.injectDialog.close();
    await loadInitialState();
  } catch (err) {
    els.dialogConflictBox.hidden = false;
    els.dialogConflictBox.className = 'status-banner is-bad';
    els.dialogConflictBox.textContent = err.message;
  } finally {
    els.confirmInjectBtn.disabled = false;
  }
}

async function handleRollback(snapshotId) {
  await fetchJson('/api/inject/rollback', {
    method: 'POST',
    body: JSON.stringify({ snapshotId }),
  });
  await loadInitialState();
}

// Light-dismiss fallback for browsers without closedBy support
if (!('closedBy' in HTMLDialogElement.prototype)) {
  els.injectDialog.addEventListener('click', (event) => {
    if (event.target !== els.injectDialog) return;
    const rect = els.injectDialog.getBoundingClientRect();
    const inside =
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width;
    if (!inside) els.injectDialog.close();
  });
}

els.themeToggleBtn.addEventListener('click', toggleTheme);
els.discoverSkillsBtn.addEventListener('click', handleDiscoverSkills);
els.domainFilter.addEventListener('change', handleDiscoverSkills);
els.statusFilter.addEventListener('change', renderPortfolio);
els.checkExistingBtn.addEventListener('click', handleCheckExistingProjects);
els.fullResyncBtn.addEventListener('click', handleFullResync);
els.rescanPortfolioBtn.addEventListener('click', handleRescanPortfolio);
els.closeDialogBtn.addEventListener('click', () => els.injectDialog.close());
els.cancelDialogBtn.addEventListener('click', () => els.injectDialog.close());
els.confirmDeleteBtn.addEventListener('click', handleConfirmDelete);
els.cancelDeleteBtn.addEventListener('click', () => els.confirmDeleteDialog.close());
els.closeDeleteDialogBtn.addEventListener('click', () => els.confirmDeleteDialog.close());
els.dialogTargetSelect.addEventListener('change', refreshPreview);
els.dialogSkillSelect.addEventListener('change', refreshPreview);
els.confirmInjectBtn.addEventListener('click', handleConfirmInject);
window.addEventListener('storage', (e) => {
  if (e.key === 'color-scheme') {
    document.querySelector('meta[name="color-scheme"]').content = e.newValue || 'light dark';
    updateThemeButtonLabel();
  }
});

updateThemeButtonLabel();
loadInitialState();
