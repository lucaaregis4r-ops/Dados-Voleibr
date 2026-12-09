// Atlas do Vôlei — Mobile-First Statistical Atlas & Scouting Engine
'use strict';

// 1. DATA LOADER & PROGRESSIVE CACHE
const DataLoader = {
  cache: new Map(),
  async load(domain, cohortId) {
    const key = `${domain}_${cohortId || 'all'}`;
    if (this.cache.has(key)) return this.cache.get(key);

    const promise = (async () => {
      const urlMap = {
        'matches': './exports/matches_details.json',
        'rallies': './exports/rallies_details.json',
        'tactical': './exports/tactical_details.json',
        'athletes': './exports/athletes_details.json',
        'health': './exports/sync_health.json'
      };
      const url = urlMap[domain] || `./exports/${domain}.json`;
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        console.warn(`DataLoader: recurso sob demanda indisponível (${domain}):`, err);
        this.cache.delete(key);
        return null;
      }
    })();

    this.cache.set(key, promise);
    return promise;
  }
};

// 2. BOTTOM SHEET SYSTEM
const BottomSheet = {
  init() {
    const backdrop = $('#sheet-backdrop');
    const closeBtn = $('#sheet-close');
    const handle = $('#sheet-handle');
    if (backdrop) backdrop.onclick = () => this.close();
    if (closeBtn) closeBtn.onclick = () => this.close();

    // Swipe down on handle to close
    if (handle) {
      let startY = 0;
      handle.ontouchstart = e => { startY = e.touches[0].clientY; };
      handle.ontouchmove = e => {
        const delta = e.touches[0].clientY - startY;
        if (delta > 60) this.close();
      };
    }

    // Keyboard Escape to close
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') this.close();
    });
  },

  open({ title, subtitle, contentHtml, onAction, actionLabel }) {
    const sheet = $('#app-sheet');
    const backdrop = $('#sheet-backdrop');
    if (!sheet || !backdrop) return;

    $('#sheet-title').textContent = title || 'Detalhes';
    $('#sheet-subtitle').textContent = subtitle || '';
    $('#sheet-body').innerHTML = contentHtml || '';

    const footer = $('#sheet-footer');
    const actionBtn = $('#sheet-action-btn');
    if (actionLabel && onAction && footer && actionBtn) {
      footer.style.display = 'block';
      actionBtn.textContent = actionLabel;
      actionBtn.onclick = () => { onAction(); BottomSheet.close(); };
    } else if (footer) {
      footer.style.display = 'none';
    }

    sheet.classList.add('open');
    backdrop.classList.add('open');
    sheet.setAttribute('aria-hidden', 'false');
    backdrop.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    $('#sheet-close')?.focus();
  },

  close() {
    const sheet = $('#app-sheet');
    const backdrop = $('#sheet-backdrop');
    if (!sheet || !backdrop) return;
    sheet.classList.remove('open');
    backdrop.classList.remove('open');
    sheet.setAttribute('aria-hidden', 'true');
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }
};

// 3. COMPARISON MANAGER (DRAG & DROP + TAP)
const CompareManager = {
  items: [],
  init() {
    this.load();
    const clearBtn = $('#btn-compare-clear');
    const actionBtn = $('#btn-compare-action');
    if (clearBtn) clearBtn.onclick = () => this.clear();
    if (actionBtn) actionBtn.onclick = () => this.openComparison();
  },

  add(item) {
    if (this.items.some(x => x.id === item.id)) return;
    if (this.items.length >= 2) this.items.shift();
    this.items.push(item);
    this.renderDock();
    this.save();
  },

  remove(id) {
    this.items = this.items.filter(x => x.id !== id);
    this.renderDock();
    this.save();
  },

  clear() {
    this.items = [];
    this.renderDock();
    this.save();
  },

  renderDock() {
    const dock = $('#compare-dock');
    const count = $('#dock-count');
    const slots = $('#dock-slots');
    const actionBtn = $('#btn-compare-action');
    if (!dock || !slots) return;

    if (this.items.length === 0) {
      dock.hidden = true;
      return;
    }

    dock.hidden = false;
    if (count) count.textContent = `(${this.items.length}/2)`;
    slots.innerHTML = this.items.map(it => `
      <div class="dock-chip">
        <span>${esc(teamName(it.name || it.team))}</span>
        <button type="button" class="dock-remove" data-remove-id="${esc(it.id)}" aria-label="Remover">×</button>
      </div>
    `).join('');

    slots.querySelectorAll('[data-remove-id]').forEach(b => {
      b.onclick = () => this.remove(b.dataset.removeId);
    });

    if (actionBtn) {
      actionBtn.disabled = this.items.length < 2;
    }
  },

  openComparison() {
    if (this.items.length < 2) return;
    const a = this.items[0], b = this.items[1];
    if (a.type === 'team' && b.type === 'team') {
      state.team = a.id;
      state.opponent = b.id;
      state.page = 'Confrontos';
      render();
      window.scrollTo(0, 0);
    } else {
      openAthleteComparison(a, b);
    }
  },

  save() {
    try { localStorage.setItem('atlas_compare', JSON.stringify(this.items)); } catch(e){}
  },

  load() {
    try {
      const s = localStorage.getItem('atlas_compare');
      if (s) this.items = JSON.parse(s);
      this.renderDock();
    } catch(e){}
  }
};

// 4. FAVORITES & LOCAL PREFERENCES
const Favorites = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem('atlas_pref_' + key);
      return v ? JSON.parse(v) : fallback;
    } catch(e){ return fallback; }
  },
  set(key, val) {
    try { localStorage.setItem('atlas_pref_' + key, JSON.stringify(val)); } catch(e){}
  },
  reset() {
    try {
      Object.keys(localStorage).filter(k => k.startsWith('atlas_pref_')).forEach(k => localStorage.removeItem(k));
    } catch(e){}
  }
};

// Global state extensions
Object.assign(state, {
  page: 'Início',
  teamSection: 'Visão geral',
  athleteSection: 'Ataque',
  athleteName: null,
  athleteTeam: null,
  rotation: 1,
  matchFilter: 'Todas',
  positionFilter: 'Todas',
  analysisSection: 'Rotações',
  compareSeasonId: null,
});

// Navigation router
function navigateTo(pageName, matchId = null) {
  state.page = pageName;
  state.matchId = matchId;
  document.querySelectorAll('[data-nav]').forEach(btn => {
    const isAct = btn.dataset.nav === pageName;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-current', isAct ? 'page' : 'false');
  });
  render();
  if (pageName === 'Atletas') loadAllAthletes();
  window.scrollTo(0, 0);
}

// METRIC BOTTOM SHEET EXPLAINER
function openMetricSheet(metricKey, contextVal = null) {
  const reg = DATA.metric_registry?.[metricKey] || {};
  const c = C();
  const m = c?.metrics?.[metricKey] || contextVal || {};

  const name = reg.name || m.label || metricKey;
  const cls = reg.metric_class || m.metric_class || 'DERIVADO';
  const formula = reg.formula || m.formula || 'Fórmula não cadastrada.';
  const desc = reg.description || 'Sem descrição disponível para este indicador.';
  const limitations = reg.limitations || m.limitations || 'A interpretação depende da cobertura das fontes e das rotações registradas.';
  const literature = reg.literature_basis || 'Consulte as referências metodológicas do Atlas.';
  const sample = (m.numerator != null && m.n != null) ? `${m.numerator} / ${m.n} ações` : `${num(m.n || 0)} ações registradas`;
  const ci = m.ci ? `${fmt(m.ci[0])}% a ${fmt(m.ci[1])}% (Wilson 95%)` : 'Não disponível nesta amostra';

  const html = `
    <div class="metric-explainer-sheet">
      <span class="source-tag ${cls.toLowerCase()}">${esc(cls)}</span>
      <h2 style="margin:6px 0 12px 0;">${esc(name)}</h2>
      <p style="font-size:14px;color:var(--text-soft);line-height:1.5;">${esc(desc)}</p>
      
      <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;padding:12px;margin:16px 0;">
        <span style="font:700 11px var(--sans);color:var(--text-muted);">Fórmula canônica</span>
        <div style="font:700 13px var(--mono);color:var(--navy);margin-top:4px;">${esc(formula)}</div>
      </div>

      <dl class="data-list" style="margin:16px 0;">
        <dt>Amostra</dt>
        <dd>${esc(sample)}</dd>
        <dt>Intervalo de confiança</dt>
        <dd>${esc(ci)}</dd>
        <dt>Classificação</dt>
        <dd>${esc(cls)}</dd>
        <dt>Fonte</dt>
        <dd>Relatórios oficiais CBV · ${esc(seasonLabel(c?.season))}</dd>
      </dl>

      <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px;">
        <h3 style="margin:0 0 8px 0;font:700 14px var(--sans);color:var(--text-muted);">Limitações metodológicas</h3>
        <p style="font-size:12px;color:var(--text-soft);margin:0 0 12px 0;">${esc(limitations)}</p>
        <h3 style="margin:0 0 8px 0;font:700 14px var(--sans);color:var(--text-muted);">Base científica</h3>
        <p style="font-size:12px;color:var(--text-soft);margin:0;">${esc(literature)}</p>
      </div>
    </div>
  `;

  BottomSheet.open({
    title: 'Detalhes do indicador',
    subtitle: `${name} · ${cls}`,
    contentHtml: html
  });
}

function effectiveSyncStatus(h, now = Date.now()) {
  if (!h || !h.finished_at || !Number.isFinite(Date.parse(h.finished_at))) return 'UNKNOWN';
  if (now - Date.parse(h.finished_at) > 36 * 60 * 60 * 1000) return 'STALE';
  if (h.status === 'FAILED' || h.status === 'DEGRADED') return h.status;
  const critical = Object.values(h.sources || {}).filter(s => s.severity === 'CRITICAL');
  if (!critical.length || critical.some(s => s.status === 'PENDING' || (s.attempted > 0 && s.successful === 0))) return 'UNKNOWN';
  return h.status === 'HEALTHY' ? 'HEALTHY' : 'UNKNOWN';
}

// SYNC HEALTH BOTTOM SHEET
function openSyncHealthSheet() {
  const h = DATA.sync_health || {};
  const status = effectiveSyncStatus(h);
  const sources = h.sources || {};
  const val = h.validation || {};

  const statusLabel = ({HEALTHY: 'Coleta recente', DEGRADED: 'Coleta parcial', STALE: 'Coleta atrasada (mais de 36h)', FAILED: 'Falha na coleta', UNKNOWN: 'Cobertura não confirmada'})[status];
  const dotClass = status.toLowerCase();

  const sourceRows = Object.entries(sources).map(([k, s]) => {
    const sourceStatus = s.status === 'HEALTHY' && s.attempted > 0 && s.successful === 0
      ? 'UNAVAILABLE' : s.status;
    const label = ({HEALTHY: 'Disponível', DEGRADED: 'Parcial', FAILED: 'Falha', UNAVAILABLE: 'Indisponível', PENDING: 'Pendente'})[sourceStatus];
    const badgeClass = ({HEALTHY: 'observado', FAILED: 'experimental'})[sourceStatus] || 'derivado';
    return `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);">
      <div>
        <strong style="font-size:13px;display:block;">${esc(s.description || k)}</strong>
        <span style="font-size:11px;color:var(--text-muted);">${esc(s.message || '')}</span>
      </div>
      <span class="source-tag ${badgeClass}">
        ${esc(label || sourceStatus)}
      </span>
    </div>
  `;
  }).join('');

  const html = `
    <div>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">
        <span class="status-dot ${dotClass}" style="width:12px;height:12px;"></span>
        <div>
          <h2 style="margin:0;font:900 18px var(--cond);">${statusLabel}</h2>
          <small style="color:var(--text-muted);font-family:var(--mono);">Última atualização: ${dateText(h.finished_at)}</small>
        </div>
      </div>

      <div class="athlete-big-stats" style="grid-template-columns:1fr 1fr 1fr;margin-bottom:20px;">
        <div class="stat-box">
          <span class="lbl">Partidas</span>
          <span class="val">${num(h.database_match_count)}</span>
        </div>
        <div class="stat-box">
          <span class="lbl">Rallies</span>
          <span class="val">${num(val.rallies)}</span>
        </div>
        <div class="stat-box">
          <span class="lbl">Rotações</span>
          <span class="val">${num(val.high_confidence_rotations)}</span>
        </div>
      </div>

      <h3>Fontes de Dados CBV</h3>
      <div style="margin-bottom:20px;">${sourceRows || '<p class="note">Nenhuma fonte reportada.</p>'}</div>
      <p class="note">Os rallies e as rotações desta base são reconstruídos das súmulas oficiais.</p>

      <div class="note">
        A atualização roda em uma área temporária, evita execuções simultâneas e reverte mudanças se algo falhar. Só publica partidas aprovadas na validação.
      </div>
    </div>
  `;

  BottomSheet.open({
    title: 'Status das fontes e da atualização',
    subtitle: `Atlas do Vôlei · ${statusLabel}`,
    contentHtml: html
  });
}

function availableFilterChoices(cohorts, competition, requestedGender, requestedSeason) {
  const group = cohorts.filter(c => compKey(c) === competition);
  const genders = [...new Set(group.map(c => c.gender).filter(Boolean))];
  const gender = genders.includes(requestedGender) ? requestedGender : genders[0];
  const matching = group.filter(c => c.gender === gender);
  const seasons = [...new Set(matching.map(c => String(c.season)))].sort((a, b) => b.localeCompare(a));
  const current = matching.find(c => c.edition_status === 'CURRENT');
  const season = seasons.includes(String(requestedSeason)) ? String(requestedSeason) : (current ? String(current.season) : seasons[0]);
  return {genders, gender, seasons, season};
}

// ADVANCED FILTERS BOTTOM SHEET
function openFiltersSheet() {
  const c = C();
  const comps = [...new Set(DATA.cohorts.map(compKey))];
  const choices = availableFilterChoices(DATA.cohorts, compKey(c), c.gender, c.season);

  const html = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div>
        <label style="font:700 12px var(--sans);color:var(--text-muted);display:block;margin-bottom:8px;">Competição</label>
        <select id="sheet-filter-comp" style="width:100%;height:44px;border:1px solid var(--border);border-radius:6px;padding:0 12px;background:var(--surface);">
          ${comps.map(v => `<option value="${esc(v)}" ${compKey(c) === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
      </div>

      <div>
        <label style="font:700 12px var(--sans);color:var(--text-muted);display:block;margin-bottom:8px;">Gênero</label>
        <select id="sheet-filter-gender" style="width:100%;height:44px;border:1px solid var(--border);border-radius:6px;padding:0 12px;background:var(--surface);">
          ${choices.genders.map(v => `<option value="${esc(v)}" ${choices.gender === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
      </div>

      <div>
        <label style="font:700 12px var(--sans);color:var(--text-muted);display:block;margin-bottom:8px;">Temporada</label>
        <select id="sheet-filter-season" style="width:100%;height:44px;border:1px solid var(--border);border-radius:6px;padding:0 12px;background:var(--surface);">
          ${choices.seasons.map(v => `<option value="${esc(v)}" ${choices.season === v ? 'selected' : ''}>${esc(seasonLabel(v))}</option>`).join('')}
        </select>
      </div>
    </div>
  `;

  BottomSheet.open({
    title: 'Filtros da Base',
    subtitle: 'Selecione competição, gênero e temporada',
    contentHtml: html,
    actionLabel: 'Aplicar Filtros',
    onAction: () => {
      const compVal = $('#sheet-filter-comp')?.value;
      const genVal = $('#sheet-filter-gender')?.value;
      const seaVal = $('#sheet-filter-season')?.value;
      const matched = DATA.cohorts.find(x => compKey(x) === compVal && x.gender === genVal && String(x.season) === seaVal);
      const notice = $('#filter-notice');
      if (!matched) {
        if (notice) { notice.textContent = 'Não há dados para essa combinação de competição, gênero e temporada.'; notice.hidden = false; }
        return;
      }
      state.cohort = DATA.cohorts.indexOf(matched);
      if (state.page === 'Atletas') queueMicrotask(loadAllAthletes);
      state.team = ''; state.opponent = ''; state.query = ''; state.athleteQuery = ''; state.athleteName = null; state.athleteTeam = null; state.matchId = null;
      if (notice) { notice.textContent = ''; notice.hidden = true; }
      render();
    }
  });

  const compSelect = $('#sheet-filter-comp');
  const genderSelect = $('#sheet-filter-gender');
  const seasonSelect = $('#sheet-filter-season');
  const refreshChoices = () => {
    const next = availableFilterChoices(DATA.cohorts, compSelect.value, genderSelect.value, seasonSelect.value);
    genderSelect.innerHTML = next.genders.map(v => `<option value="${esc(v)}" ${v === next.gender ? 'selected' : ''}>${esc(v)}</option>`).join('');
    seasonSelect.innerHTML = next.seasons.map(v => `<option value="${esc(v)}" ${v === next.season ? 'selected' : ''}>${esc(seasonLabel(v))}</option>`).join('');
  };
  compSelect.onchange = refreshChoices;
  genderSelect.onchange = refreshChoices;
}

// 5. SCREEN 1: HOME FEED (FEED EXPLORÁVEL)
function upcomingMatches(cohort, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Sao_Paulo', dateStyle: 'short'}).format(now);
  const completed = new Set((cohort.matches || [])
    .filter(match => match.home_sets != null && match.away_sets != null)
    .map(match => String(match.match_id)));
  return (cohort.upcoming || [])
    .filter(match => match.match_date?.slice(0, 10) >= today && !completed.has(String(match.match_id)))
    .sort((a, b) => a.match_date.localeCompare(b.match_date) || (a.match_time || '').localeCompare(b.match_time || ''));
}

function renderHomeFeed() {
  const c = C();
  if (!c) return '<p class="empty">Nenhuma coorte disponível.</p>';
  const matches = c.matches || [];
  const teams = c.teams || [];

  // Recent matches for rail
  const recentCompleted = [...matches]
    .filter(m => m.home_sets != null && m.away_sets != null)
    .sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')) || b.match_id - a.match_id)
    .slice(0, 8);

  // Upcoming matches for rail
  const upcomingList = upcomingMatches(c).slice(0, 8);

  // Featured Athletes highlights
  const topAthletes = [];
  teams.forEach(t => {
    (t.athletes || []).forEach(a => {
      topAthletes.push({ ...a, teamName: t.team });
    });
  });
  topAthletes.sort((a,b) => (b.points || 0) - (a.points || 0));
  const featuredAthletes = topAthletes.slice(0, 8);

  return `
    <div class="home-feed">
      <!-- Editorial Match Hero -->
      ${overview ? overview() : ''}

      <!-- Rail 1: Jogos Recentes -->
      <div class="section-head">
        <h2>Jogos recentes</h2>
        <span class="rule"></span>
        <small>${num(recentCompleted.length)} partidas</small>
      </div>
      <div class="rail-container">
        ${recentCompleted.map(m => `
          <div class="rail-card match-card" data-match="${esc(m.match_id)}" role="button" tabindex="0">
            <div class="match-header">
              <span>${matchDate(m.date)}</span>
              <span>#${m.match_id}</span>
            </div>
            <div class="match-teams-row">
              <div class="match-team">
                <span class="name">${esc(teamAbbr(m.home_team))}</span>
                <span class="sub">${esc(teamName(m.home_team))}</span>
              </div>
              <div class="match-score">${m.home_sets} × ${m.away_sets}</div>
              <div class="match-team away">
                <span class="name">${esc(teamAbbr(m.away_team))}</span>
                <span class="sub">${esc(teamName(m.away_team))}</span>
              </div>
            </div>
            <div class="match-meta-footer">
              <span>${esc(competitionLabel(c))}</span>
              <span style="color:var(--blue);font-weight:700;">Ver detalhes →</span>
            </div>
          </div>
        `).join('') || '<p class="empty">Sem jogos recentes.</p>'}
      </div>

      <!-- Rail 2: Próximos Jogos -->
      ${upcomingList.length ? `
        <div class="section-head">
          <h2>Próximos jogos</h2>
          <span class="rule"></span>
          <small>calendário oficial</small>
        </div>
        <div class="rail-container">
          ${upcomingList.map(u => `
            <div class="rail-card match-card" data-match="${esc(u.match_id || '')}">
              <div class="match-header">
                <span>${matchDate(u.match_date)}</span>
                <span>${esc(u.match_time || '')}</span>
              </div>
              <div class="match-teams-row">
                <div class="match-team">
                  <span class="name">${esc(teamAbbr(u.home_team))}</span>
                  <span class="sub">${esc(teamName(u.home_team))}</span>
                </div>
                <div class="match-score" style="font-size:14px;">×</div>
                <div class="match-team away">
                  <span class="name">${esc(teamAbbr(u.away_team))}</span>
                  <span class="sub">${esc(teamName(u.away_team))}</span>
                </div>
              </div>
              <div class="match-meta-footer">
                <span>${esc(u.hall || 'Local a confirmar')}</span>
                <span style="color:var(--text-muted);">Agendado</span>
              </div>
            </div>
          `).join('')}
        </div>
      ` : ''}

      <!-- Atletas com mais pontos -->
      <div class="section-head">
        <h2>Atletas com mais pontos</h2>
        <span class="rule"></span>
        <small>Pontos, Kill% e eficiência</small>
      </div>
      <div class="rail-container">
        ${featuredAthletes.map(a => `
          <div class="rail-card athlete-rail-card" data-athlete-name="${esc(a.name)}" data-athlete-team="${esc(a.teamName || a.team)}">
            <div class="athlete-top">
              <div class="athlete-avatar">${esc(a.name?.charAt(0) || 'A')}</div>
              <div class="athlete-title">
                <h3 class="name">${esc(teamName(a.name))}</h3>
                <span class="role">${esc(teamName(a.teamName || a.team))} · ${num(a.games || 1)} jogos</span>
              </div>
            </div>
            <div class="athlete-metrics-row">
              <div>
                <div class="val">${num(a.points || 0)}</div>
                <div class="lbl">Pontos</div>
              </div>
              <div>
                <div class="val">${pct(a.kill || a.metrics?.kill?.value)}</div>
                <div class="lbl">Kill%</div>
              </div>
              <div>
                <div class="val">${pct(a.eff || a.metrics?.eff?.value)}</div>
                <div class="lbl">Eficiência</div>
              </div>
            </div>
            <div class="card-action-bar">
              <button type="button" class="btn-chip" data-open-athlete="${esc(a.name)}" data-athlete-team="${esc(a.teamName || a.team)}">Ver perfil</button>
              <button type="button" class="btn-chip" data-add-compare-athlete="${esc(a.name)}" data-team="${esc(a.teamName || a.team)}">+ Comparar</button>
            </div>
          </div>
        `).join('')}
      </div>

      <!-- Rail 4: Times da Temporada -->
      <div class="section-head">
        <h2>Times da temporada</h2>
        <span class="rule"></span>
        <small>Selecione uma equipe para abrir o perfil</small>
      </div>
      <div class="rail-container">
        ${teams.map(t => `
          <div class="rail-card" data-team="${esc(t.team)}" style="cursor:pointer;">
            <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;">
              <h3 style="margin:0;font:900 18px var(--cond);">${esc(teamName(t.team))}</h3>
              <span style="font:800 12px var(--mono);color:var(--navy);">${t.wins}V – ${t.losses}D</span>
            </div>
            <div class="athlete-metrics-row">
              <div>
                <div class="val">${pct(t.metrics.so.value)}</div>
                <div class="lbl">Side-Out</div>
              </div>
              <div>
                <div class="val">${pct(t.metrics.bp.value)}</div>
                <div class="lbl">Break Point</div>
              </div>
              <div>
                <div class="val">${pct(t.metrics.eff.value)}</div>
                <div class="lbl">Eficiência</div>
              </div>
            </div>
            <div class="card-action-bar">
              <button type="button" class="btn-chip" data-add-compare-team="${esc(t.team)}">+ Comparar</button>
            </div>
          </div>
        `).join('')}
      </div>

      <!-- Análises táticas -->
      <div class="section-head">
        <h2>Análises táticas</h2>
        <span class="rule"></span>
        <small>Rotação e ataque</small>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(260px, 1fr));gap:14px;margin-bottom:24px;">
        <div class="rail-card" style="max-width:none;cursor:pointer;" onclick="navigateTo('Times');">
          <h3>Mapa Tático de Rotações</h3>
          <p style="font-size:12px;color:var(--text-soft);margin:4px 0 12px 0;">Side-out e break point conforme a posição da levantadora de P1 a P6.</p>
          <span style="color:var(--blue);font-weight:700;font-size:12px;">Explorar Rotações →</span>
        </div>
        <div class="rail-card" style="max-width:none;cursor:pointer;" onclick="navigateTo('Atletas');">
          <h3>Matriz Usage × Eficiência</h3>
          <p style="font-size:12px;color:var(--text-soft);margin:4px 0 12px 0;">Volume de ataques de cada atacante e aproveitamento nas finalizações.</p>
          <span style="color:var(--blue);font-weight:700;font-size:12px;">Ver atletas →</span>
        </div>
      </div>
    </div>
  `;
}

// 6. SCREEN 2: MATCHES PAGE (JOGOS)
function renderMatchesPage() {
  if (state.matchId != null) return renderSingleMatchPage();
  const c = C();
  if (!c) return '<p class="empty">Sem dados de partidas.</p>';

  const filter = state.matchFilter || 'Todas';
  let matches = [...(c.matches || [])];
  if (filter === 'Próximas') {
    matches = upcomingMatches(c);
  } else {
    if (filter === 'Encerradas') matches = matches.filter(m => m.home_sets != null && m.away_sets != null);
    matches.sort((a,b) => String(b.date||b.match_date||'').localeCompare(String(a.date||a.match_date||'')) || (b.match_id - a.match_id));
  }

  return `
    <div>
      <div class="section-head">
        <h1>Jogos</h1>
        <span class="rule"></span>
        <small>${esc(competitionLabel(c))}</small>
      </div>

      <!-- Match Filter Chips -->
      <div style="display:flex;gap:8px;margin-bottom:16px;">
        ${['Todas', 'Encerradas', 'Próximas'].map(f => `
          <button type="button" class="chip-btn ${filter === f ? 'active' : ''}" data-match-filter="${f}">${f}</button>
        `).join('')}
      </div>

      <!-- Mobile Match Cards / Desktop Table -->
      <div class="matches-list-grid" style="display:grid;gap:12px;">
        ${matches.map(m => `
          <div class="rail-card match-card" data-match="${esc(m.match_id)}" style="max-width:none;flex:none;" role="button" tabindex="0">
            <div class="match-header">
              <span>${matchDate(m.date || m.match_date)}</span>
              <span>Jogo #${m.match_id} · ${esc(m.hall || competitionLabel(c))}</span>
            </div>
            <div class="match-teams-row">
              <div class="match-team">
                <span class="name">${esc(teamName(m.home_team))}</span>
                <span class="sub">Mandante</span>
              </div>
              <div class="match-score">${m.home_sets != null ? `${m.home_sets} × ${m.away_sets}` : '×'}</div>
              <div class="match-team away">
                <span class="name">${esc(teamName(m.away_team))}</span>
                <span class="sub">Visitante</span>
              </div>
            </div>
            <div class="match-meta-footer">
              <span class="source-tag ${m.validation_status === 'VALID' ? 'observado' : 'derivado'}">${validationStatusLabel(m.validation_status)}</span>
              <span style="color:var(--blue);font-weight:700;">Ver estatísticas →</span>
            </div>
          </div>
        `).join('') || '<p class="empty">Nenhuma partida encontrada neste filtro.</p>'}
      </div>
    </div>
  `;
}

// 7. SCREEN 2 DETAILS: SINGLE MATCH DRILLDOWN
function renderSingleMatchPage() {
  const c = C();
  const m = (c.matches || []).find(x => String(x.match_id) === String(state.matchId))
    || (c.upcoming || []).find(x => String(x.match_id) === String(state.matchId));
  if (!m) return `<p>Partida não encontrada.</p><button type="button" onclick="state.matchId=null;render();">Voltar</button>`;

  const detail = c.match_details?.[String(m.match_id)];
  const teamA = detail?.teams?.[m.home_team];
  const teamB = detail?.teams?.[m.away_team];

  return `
    <div>
      <p><button type="button" class="btn-chip" onclick="state.matchId=null;render();">← Voltar para Jogos</button></p>
      
      <div class="team-hero-card" style="margin-bottom:16px;">
        <div class="hero-top">
          <div>
            <span style="font:800 11px var(--mono);color:var(--palette-ff4540bf);">${matchDate(m.date || m.match_date)}, jogo #${m.match_id}</span>
            <h1 style="margin:4px 0;">${esc(teamName(m.home_team))} × ${esc(teamName(m.away_team))}</h1>
          </div>
          <div class="record-badge">${m.home_sets != null ? `${m.home_sets} × ${m.away_sets}` : '×'}</div>
        </div>
      </div>

      ${detail ? `
        <!-- Sets Table -->
        <div class="rotation-widget-box">
          <h2>Placar por set</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Set</th>
                  <th>${esc(teamName(m.home_team))}</th>
                  <th>${esc(teamName(m.away_team))}</th>
                </tr>
              </thead>
              <tbody>
                ${(detail.sets || []).map(s => `
                  <tr>
                    <td><strong>Set ${s.set_number}</strong></td>
                    <td class="num numeric"><strong>${s.home_points}</strong></td>
                    <td class="num numeric"><strong>${s.away_points}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Comparative Metrics -->
        <div class="rotation-widget-box">
          <h3>Indicadores da partida</h3>
          <div class="identity-metrics-grid" style="grid-template-columns:1fr 1fr;">
            <div class="identity-card" style="background:var(--surface-alt);border-color:var(--border);" onclick="openMetricSheet('so');">
              <span class="lbl" style="color:var(--text-muted);">${esc(teamName(m.home_team))} SO</span>
              <span class="val" style="color:var(--navy);">${pct(teamA?.metrics?.so?.value)}</span>
            </div>
            <div class="identity-card" style="background:var(--surface-alt);border-color:var(--border);" onclick="openMetricSheet('so');">
              <span class="lbl" style="color:var(--text-muted);">${esc(teamName(m.away_team))} SO</span>
              <span class="val" style="color:var(--navy);">${pct(teamB?.metrics?.so?.value)}</span>
            </div>
            <div class="identity-card" style="background:var(--surface-alt);border-color:var(--border);" onclick="openMetricSheet('bp');">
              <span class="lbl" style="color:var(--text-muted);">${esc(teamName(m.home_team))} BP</span>
              <span class="val" style="color:var(--navy);">${pct(teamA?.metrics?.bp?.value)}</span>
            </div>
            <div class="identity-card" style="background:var(--surface-alt);border-color:var(--border);" onclick="openMetricSheet('bp');">
              <span class="lbl" style="color:var(--text-muted);">${esc(teamName(m.away_team))} BP</span>
              <span class="val" style="color:var(--navy);">${pct(teamB?.metrics?.bp?.value)}</span>
            </div>
          </div>
        </div>

        <!-- Athletes in Match -->
        <div class="rotation-widget-box">
          <h3>Estatísticas individuais</h3>
          <div class="table-wrap">
            <table class="responsive-table">
              <thead>
                <tr>
                  <th>Atleta</th>
                  <th>Equipe</th>
                  <th class="num">Pontos</th>
                  <th class="num">Kill%</th>
                  <th class="num">Eficiência</th>
                  <th class="num">Passe +</th>
                </tr>
              </thead>
              <tbody>
                ${(detail.players || []).map(p => `
                  <tr>
                    <td data-label="Atleta"><strong>${esc(teamName(p.name))}</strong></td>
                    <td data-label="Equipe">${esc(teamName(p.team))}</td>
                    <td data-label="Pontos" class="num numeric"><strong>${num(p.points || 0)}</strong></td>
                    <td data-label="Kill%" class="num">${pct(p.metrics?.kill?.value)}</td>
                    <td data-label="Eficiência" class="num">${pct(p.metrics?.eff?.value)}</td>
                    <td data-label="Passe +" class="num">${pct(p.metrics?.positive?.value)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : `
        <div class="rotation-widget-box" style="text-align:center;padding:32px;">
          <p style="color:var(--text-muted);margin-bottom:16px;">Carregando os dados da partida...</p>
          <button type="button" class="btn-primary" onclick="loadMatchDetails('${m.match_id}');">Carregar dados da partida</button>
        </div>
      `}
    </div>
  `;
}

// 8. SCREEN 3: TEAMS PAGE (TIMES)
const atlasTeam = name => C()?.atlas_teams?.[name] || { rotations: [] };

function VolleyballCourt({ rotations = [], layer = 'so', homeLabel = '', selected = 1 }) {
  const posCoords = {
    4: { x: 75, y: 58 },
    3: { x: 180, y: 58 },
    2: { x: 285, y: 58 },
    5: { x: 75, y: 152 },
    6: { x: 180, y: 152 },
    1: { x: 285, y: 152 }
  };

  const isFrontSetter = [2, 3, 4].includes(selected);

  let circles = '';
  for (let p = 1; p <= 6; p++) {
    const coords = posCoords[p];
    const isSel = p === selected;
    const rData = (rotations || []).find(r => r.position === p);
    const metricVal = ''; // As zonas representam a posição da levantadora, não valores espaciais de ataque.
    const isSetterPos = isSel;

    circles += `
      <g class="court-position ${isSel ? 'selected' : ''}" onclick="state.rotation=${p};render();" style="cursor:pointer;" role="button" aria-label="Posição P${p}">
        <circle cx="${coords.x}" cy="${coords.y}" r="${isSel ? 24 : 20}"
          fill="${isSel ? 'var(--navy)' : 'var(--surface)'}"
          stroke="${isSel ? 'var(--red)' : 'var(--navy)'}"
          stroke-width="${isSel ? 3 : 2}"
        />
        <text x="${coords.x}" y="${coords.y - (metricVal ? 2 : -5)}" text-anchor="middle"
          fill="${isSel ? 'var(--surface)' : 'var(--navy)'}"
          font-family="var(--cond)" font-size="${isSel ? 14 : 12}" font-weight="900">
          P${p}
        </text>
        ${metricVal ? `
          <text x="${coords.x}" y="${coords.y + 10}" text-anchor="middle"
            fill="${isSel ? 'var(--palette-311bed83)' : 'var(--blue)'}"
            font-family="var(--mono)" font-size="9" font-weight="700">
            ${metricVal}
          </text>
        ` : ''}
        ${isSetterPos ? `
          <rect x="${coords.x - 13}" y="${coords.y - 30}" width="26" height="11" rx="3" fill="var(--red)"/>
          <text x="${coords.x}" y="${coords.y - 21}" text-anchor="middle" fill="var(--surface)" font-family="var(--mono)" font-size="7.5" font-weight="800">LEV</text>
        ` : ''}
      </g>
    `;
  }

  return `
    <svg class="court-svg" viewBox="0 0 360 215" role="img" aria-label="Quadra tática de voleibol - Posicionamento P1 a P6">
      <rect x="15" y="15" width="330" height="185" rx="6" fill="var(--court)" stroke="var(--surface)" stroke-width="3"/>
      <line x1="15" y1="18" x2="345" y2="18" stroke="var(--surface)" stroke-width="4"/>
      <line x1="15" y1="20" x2="345" y2="20" stroke="var(--palette-d4d2ee1e)" stroke-width="2" stroke-dasharray="4 2"/>
      <line x1="15" y1="98" x2="345" y2="98" stroke="var(--surface)" stroke-width="2" stroke-dasharray="6 4"/>
      <text x="180" y="12" text-anchor="middle" fill="var(--text-muted)" font-family="var(--mono)" font-size="9" font-weight="800">▲ REDE / BLOQUEIO ▲</text>
      <text x="340" y="93" text-anchor="end" fill="var(--palette-58cb260b)" font-family="var(--mono)" font-size="8.5" font-weight="700">LINHA DOS 3M</text>
      <text x="25" y="190" text-anchor="start" fill="var(--palette-8d4c4766)" font-family="var(--cond)" font-size="11" font-weight="800">${esc(homeLabel)}</text>
      <text x="180" y="208" text-anchor="middle" fill="var(--text-muted)" font-family="var(--mono)" font-size="8.5" font-weight="700">
        Levantadora na zona ${selected} · ${isFrontSetter ? 'rede' : 'fundo'}
      </text>
      ${circles}
    </svg>
  `;
}

function renderTeamsPage() {
  const c = C();
  if (!c) return '<p class="empty">Sem dados de equipes.</p>';
  const teams = c.teams || [];
  if (!state.team && teams.length) state.team = teams[0].team;

  const t = teams.find(x => x.team === state.team) || teams[0];
  if (!t) return '<p class="empty">Não há equipes disponíveis nesta competição.</p>';
  const at = atlasTeam(t.team);
  const activeSection = state.teamSection || 'Visão geral';

  return `
    <div>
      <label class="team-picker">Equipe
        <select id="team-picker" aria-label="Selecionar equipe">
          ${teams.map(x => `<option value="${esc(x.team)}" ${x.team === t.team ? 'selected' : ''}>${esc(teamName(x.team))}</option>`).join('')}
        </select>
      </label>

      <!-- Team Identity Hero -->
      <div class="team-hero-card">
        <div class="hero-top">
          <div>
            <h1 style="margin:0;">${esc(teamName(t.team))}</h1>
            <span style="font-size:12px;color:var(--palette-ff4540bf);">${esc(competitionLabel(c))} · ${esc(seasonLabel(c.season))}</span>
          </div>
          <div class="record-badge">${t.wins}V – ${t.losses}D</div>
        </div>

        <!-- Identity Metrics -->
        <div class="identity-metrics-grid">
          <div class="identity-card" onclick="openMetricSheet('so');">
            <div class="lbl">Side-Out</div>
            <div class="val">${pct(t.metrics.so.value)}</div>
            <div class="delta">${signed(t.metrics.so.delta)} pp</div>
          </div>
          <div class="identity-card" onclick="openMetricSheet('bp');">
            <div class="lbl">Break Point</div>
            <div class="val">${pct(t.metrics.bp.value)}</div>
            <div class="delta">${signed(t.metrics.bp.delta)} pp</div>
          </div>
          <div class="identity-card" onclick="openMetricSheet('pos_rec');">
            <div class="lbl">K1+ Kill%</div>
            <div class="val">${pct(t.metrics.pos_rec?.value)}</div>
            <div class="delta">Passe A</div>
          </div>
          <div class="identity-card" onclick="openMetricSheet('neg_rec');">
            <div class="lbl">K1− Kill%</div>
            <div class="val">${pct(t.metrics.neg_rec?.value)}</div>
            <div class="delta">Fora do sistema</div>
          </div>
          <div class="identity-card" onclick="openMetricSheet('trans');">
            <div class="lbl">Transição</div>
            <div class="val">${pct(t.metrics.trans?.value)}</div>
            <div class="delta">K2 Kill%</div>
          </div>
          <div class="identity-card" onclick="openMetricSheet('eff');">
            <div class="lbl">Eficiência</div>
            <div class="val">${pct(t.metrics.eff.value)}</div>
            <div class="delta">Ataque</div>
          </div>
        </div>
      </div>

      <!-- Horizontal Swipe Section Rail -->
      <div class="section-tabs-rail">
        ${['Visão geral', 'Rotações', 'Ataque', 'Passe', 'Atletas', 'Avançado'].map(sec => `
          <button type="button" class="section-tab-btn ${activeSection === sec ? 'active' : ''}" onclick="state.teamSection='${sec}';render();">
            ${sec}
          </button>
        `).join('')}
      </div>

      <!-- Sub-section Views -->
      ${renderTeamSubSection(t, at, activeSection)}
    </div>
  `;
}

const TEAM_ANALYSIS_SECTIONS = [
  ['Rotações', 'Rotações P1–P6'],
  ['Ataque', 'Ataque'],
  ['Passe', 'Recepção'],
  ['Atletas', 'Atletas'],
  ['Avançado', 'Avançado'],
  ['Temporadas', 'Comparar edições'],
];

function renderSeasonComparison(team, cohort) {
  const comparable = DATA.cohorts
    .filter(item => item.competition === cohort.competition
      && item.category === cohort.category
      && item.gender === cohort.gender
      && item.season !== cohort.season
      && item.teams?.some(candidate => candidate.team === team.team))
    .sort((a, b) => String(b.season).localeCompare(String(a.season)));

  if (!comparable.length) {
    return `<section class="season-comparison"><h2>Comparar edições</h2>
      <p class="empty">Não há outra temporada desta equipe na mesma competição, categoria e gênero.</p>
      <p class="note">Troque a equipe ou o recorte para consultar edições com dados compatíveis.</p></section>`;
  }

  const previous = comparable.find(item => item.id === state.compareSeasonId) || comparable[0];
  state.compareSeasonId = previous.id;
  const otherTeam = previous.teams.find(candidate => candidate.team === team.team);
  const metricRows = [
    ['so', 'Side-Out'],
    ['bp', 'Break Point'],
    ['eff', 'Eficiência de ataque'],
    ['pos_rec', 'Ataque após passe positivo'],
    ['neg_rec', 'Ataque fora do sistema'],
    ['trans', 'Ataque em transição'],
  ].map(([key, label]) => {
    const current = team.metrics?.[key] || {};
    const comparison = otherTeam.metrics?.[key] || {};
    const difference = current.value == null || comparison.value == null
      ? '—'
      : `${signed(comparison.value - current.value)} pp`;
    const sample = metric => metric.n == null ? 'amostra n/d' : `n=${num(metric.n)}`;
    return row([
      `<button type="button" class="text-button metric-definition-link" data-analysis-metric="${esc(key)}">${esc(label)}</button>`,
      `${pct(current.value)} <small>${sample(current)}</small>`,
      `${pct(comparison.value)} <small>${sample(comparison)}</small>`,
      difference,
    ]);
  });

  return `<section class="season-comparison" aria-labelledby="season-comparison-title">
    <h2 id="season-comparison-title">Comparar edições</h2>
    <p class="season-comparison-copy">${esc(teamName(team.team))} na ${esc(competitionLabel(cohort))}, categoria ${esc(cohort.gender === 'feminino' ? 'Feminino' : 'Masculino')}.</p>
    <label class="season-compare-picker">Temporada de comparação
      <select id="analysis-compare-cohort" aria-label="Selecionar temporada para comparação">
        ${comparable.map(item => `<option value="${esc(item.id)}" ${item.id === previous.id ? 'selected' : ''}>${esc(seasonLabel(item.season))}</option>`).join('')}
      </select>
    </label>
    <div class="table-wrap season-comparison-table" role="region" tabindex="0" aria-label="Tabela de comparação por temporada; percorra horizontalmente para ver todas as colunas">
      ${table([
      'Indicador',
        `Recorte selecionado: ${esc(seasonLabel(cohort.season))}`,
        `Edição comparada: ${esc(seasonLabel(previous.season))}`,
        'Diferença: pp',
      ], metricRows)}
    </div>
    <p class="note season-comparison-note">Cada coluna usa apenas partidas da edição indicada. n é o denominador do indicador conforme o catálogo; a diferença é edição comparada menos o recorte selecionado, em pontos percentuais. Dados ausentes permanecem indisponíveis.</p>
  </section>`;
}

function renderAnalysesPage() {
  const c = C();
  if (!c) return '<p class="empty">Sem dados para este recorte.</p>';

  const teams = c.teams || [];
  if (!teams.some(t => t.team === state.team)) state.team = teams[0]?.team || '';
  const t = teams.find(team => team.team === state.team);
  if (!t) return '<h1>Análises</h1><p class="empty">Não há equipes disponíveis nesta edição.</p>';

  const activeSection = TEAM_ANALYSIS_SECTIONS.some(([section]) => section === state.analysisSection)
    ? state.analysisSection
    : 'Rotações';
  state.analysisSection = activeSection;
  const at = atlasTeam(t.team);

  return `
    <div class="analysis-workspace">
      <header class="analysis-workspace-header">
        <div>
          <h1>Análises</h1>
          <p>Explore o desempenho tático da equipe na edição selecionada.</p>
          <p class="analysis-context">${esc(competitionLabel(c))}, ${esc(seasonLabel(c.season))}. Os dados permanecem restritos a este recorte.</p>
        </div>
        <label class="team-picker">Equipe
          <select id="analysis-team-picker" aria-label="Selecionar equipe para análise">
            ${teams.map(x => `<option value="${esc(x.team)}" ${x.team === t.team ? 'selected' : ''}>${esc(teamName(x.team))}</option>`).join('')}
          </select>
        </label>
      </header>

      <nav class="analysis-section-nav" aria-label="Seções de análise">
        ${TEAM_ANALYSIS_SECTIONS.map(([section, label]) => `
          <button type="button" class="analysis-section-tab ${activeSection === section ? 'active' : ''}"
            data-analysis-section="${esc(section)}" aria-current="${activeSection === section ? 'page' : 'false'}">
            ${esc(label)}
          </button>`).join('')}
      </nav>

      <section id="analysis-section" aria-label="${esc(TEAM_ANALYSIS_SECTIONS.find(([section]) => section === activeSection)?.[1] || 'Análise da equipe')}">
        ${activeSection === 'Temporadas' ? renderSeasonComparison(t, c) : renderTeamSubSection(t, at, activeSection)}
      </section>
    </div>
  `;
}

function renderTeamSubSection(t, at, section) {
  if (section === 'Rotações') return renderTeamRotations(t, at);
  if (section === 'Atletas') return renderTeamAthletes(t);
  if (section === 'Ataque') return renderTeamAttack(t, at);
  if (section === 'Passe') return renderTeamReception(t);
  if (section === 'Avançado') return renderTeamAdvanced(t, at);

  // Visão geral default
  return `
    <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(280px, 1fr));gap:16px;">
      <div class="rotation-widget-box">
        <h2>Perfil ofensivo</h2>
        ${profile(t)}
      </div>
      <div class="rotation-widget-box">
        <h3>Resumo Tático</h3>
        ${teamSummary(t)}
      </div>
    </div>
  `;
}

// ROTAÇÕES P1–P6 COM LEVANTADORA FUNDO/REDE
function renderTeamRotations(t, at) {
  const p = state.rotation || 1;
  const rot = at?.rotations?.find(r => r.position === p);

  return `
    <div class="rotation-widget-box">
      <div class="rotation-controls">
        <!-- P1-P6 Horizontal Selector -->
        <div>
          <span style="font:700 12px var(--sans);color:var(--text-muted);display:block;margin-bottom:8px;">Passagem</span>
          <div class="p-selector">
            ${[1, 2, 3, 4, 5, 6].map(num => `
              <button type="button" class="p-btn ${p === num ? 'active' : ''}" onclick="state.rotation=${num};render();">P${num}</button>
            `).join('')}
          </div>
        </div>

      </div>

      <p class="note">P1 a P6 indicam a zona da levantadora no momento da rotação. P1, P6 e P5 ficam no fundo; P2, P3 e P4, na rede. A quadra é esquemática e não mostra a formação completa.</p>
      <!-- Court Visualizer -->
      <div class="court-frame">
        ${VolleyballCourt({
          rotations: at?.rotations || [],
          layer: state.layer || 'so',
          homeLabel: teamName(t.team),
          selected: p
        })}
      </div>

      <!-- Rotation Metrics -->
      ${rot ? `
        <div class="athlete-big-stats" style="grid-template-columns:repeat(auto-fit, minmax(100px, 1fr));">
          <div class="stat-box" onclick="openMetricSheet('so');">
            <span class="lbl">Side-Out</span>
            <span class="val">${pct(rot.so?.value)}</span>
            <span class="pct-pill">${signed(rot.so_delta_team)} pp vs média da equipe</span>
          </div>
          <div class="stat-box" onclick="openMetricSheet('bp');">
            <span class="lbl">Break Point</span>
            <span class="val">${pct(rot.bp?.value)}</span>
            <span class="pct-pill">${signed(rot.bp_delta_team)} pp vs média da equipe</span>
          </div>
          <div class="stat-box">
            <span class="lbl">Volume</span>
            <span class="val">${num(rot.so?.n || 0)}</span>
            <span class="pct-pill">rallies em recepção</span>
          </div>
          <div class="stat-box">
            <span class="lbl">Δ Competição</span>
            <span class="val">${signed(rot.so_delta_competition)} pp</span>
            <span class="pct-pill">vs média da competição</span>
          </div>
        </div>
      ` : '<p class="empty">Sem dados suficientes para esta passagem.</p>'}
    </div>
  `;
}

function renderTeamAttack(t, at) {
  const model = t.presumed_distribution;
  const cal = model?.calibration;
  const lines = (model?.distribution || []).map(item => `<div class="prob-row"><span>${esc(teamName(item.name))} <small>(${num(item.attempts)} ataques · bruto ${pct(100*item.attempts/model.attempts)})</small></span><strong>${pct(100*item.probability)}</strong></div><div style="height:6px;border-radius:4px;background:var(--border);margin:4px 0 12px"><div style="height:100%;border-radius:4px;background:var(--primary);width:${Math.max(0,Math.min(100,100*item.probability))}%"></div></div>`).join('');
  const names = {positive:'Recepção positiva (K1+)',negative:'Recepção negativa (K1−)',transition:'Transição (K2)'};
  const phasesHtml = Object.entries(names).map(([key,label]) => {
    const phase = model?.phase_scenarios?.[key];
    const items = phase?.distribution || [];
    return `<details class="block"><summary>${esc(label)} · ${num(phase?.attempts || 0)} ataques</summary>${items.length ? `<p class="note">Cenário proporcional dentro de cada partida; não há registros de quem atacou em cada fase.</p><div class="table-wrap"><table><thead><tr><th>Atleta</th><th>Cenário</th><th>Faixa possível</th></tr></thead><tbody>${items.map(x=>`<tr><td>${esc(teamName(x.name))}</td><td>${pct(100*x.scenario)}</td><td>${pct(100*x.minimum)}–${pct(100*x.maximum)}</td></tr>`).join('')}</tbody></table></div><p class="note">${num(phase.games)} partidas reconciliadas · ${num(phase.excluded_games)} excluídas por dados incompletos ou totais divergentes. A faixa mostra os valores possíveis com os totais disponíveis; não é intervalo de confiança. Extremos das atletas podem não ocorrer simultaneamente.</p>`:'<p class="empty">Sem dados reconciliados suficientes nesta fase.</p>'}</details>`;
  }).join('');
  const rotations = [...(at?.distribution_model || [])].sort((a,b) => a.position-b.position);
  // A map compares the conditional estimates; missing players are not zeros.
  const playerPeaks = new Map();
  rotations.forEach(r => (r.distribution || []).forEach(x => {
    if (x.name && Number.isFinite(x.weight) && x.weight > 0)
      playerPeaks.set(x.name, Math.max(playerPeaks.get(x.name) || 0, x.weight));
  }));
  const players = [...playerPeaks.keys()].sort((a,b) => playerPeaks.get(b)-playerPeaks.get(a) || a.localeCompare(b));
  const heatmap = rotations.length && players.length ? `<section class="activation-map" aria-labelledby="activation-map-heading">
    <div class="activation-map-heading"><div><span class="activation-eyebrow">Leitura tática: experimental</span><h4 id="activation-map-heading">Comparação entre rotações</h4></div><span class="activation-map-count">P1 — P6</span></div>
    <p>Cenário estimado pela exposição em cada jogo, para a formação histórica mais frequente de cada passagem. Deslize para ver todas as rotações.</p>
    <div class="activation-map-scroll" role="region" aria-label="Mapa de participação presumida por atleta e rotação" tabindex="0"><table class="activation-map-table"><caption>Mapa de participação presumida: atleta por rotação</caption><thead><tr><th scope="col">Atleta</th>${rotations.map(r=>`<th scope="col">P${num(r.position)}</th>`).join('')}</tr></thead><tbody>${players.map(name=>`<tr><th scope="row">${esc(teamName(name))}</th>${rotations.map(r=>{
      if (r.allocation_method === 'overall_fallback') return '<td class="activation-map-missing" aria-label="Sem dados suficientes para estimar esta rotação">?</td>';
      const entry = (r.distribution || []).find(x => x.name === name);
      if (!entry || !Number.isFinite(entry.weight)) return '<td class="activation-map-missing" aria-label="Sem dado na formação">—</td>';
      const value = Math.max(0, Math.min(1, entry.weight));
      const shade = (0.08 + 0.72 * value).toFixed(3);
      return `<td><span class="activation-cell" style="--activation-opacity:${shade};background-color:color-mix(in srgb,var(--blue) calc(${shade} * 100%),transparent)">${pct(value*100)}</span></td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="activation-map-key"><span>Menor</span><i aria-hidden="true"></i><span>Maior participação</span></div>
    <p class="note">Cada coluna representa uma formação histórica, que pode mudar entre rotações. O traço indica atleta fora da formação histórica e não significa que nunca ataque nessa passagem. O símbolo ? indica dados insuficientes para calcular a rotação. Estimativa proporcional aos rallies em que cada atleta esteve presente, jogo a jogo. Zero indica ausência de alocação no cenário, não impossibilidade. Não é frequência observada nem previsão validada.</p>
  </section>` : '';
  const phaseLabels = {positive:'Passe positivo · K1+', negative:'Passe negativo · K1−', transition:'Transição · K2'};
  const phaseMaps = Object.entries(phaseLabels).map(([phaseKey, label]) => {
    const sample = rotations.filter(r => r.pass_scenarios?.[phaseKey]?.method === 'proportional_match_allocation');
    if (!sample.length) return '';
    const athleteNames = [...new Set(sample.flatMap(r => (r.pass_scenarios[phaseKey].distribution || [])
      .filter(x => x.probability > 0).map(x => x.name)))].sort((a,b) => a.localeCompare(b));
    if (!athleteNames.length) return '';
    return `<details class="activation-phase-map"><summary>${label} · comparar rotações</summary>
      <p class="note">Cenário proporcional: aloca os ataques do jogo pela presença por rotação e pela proporção da fase no jogo. Supõe a mesma distribuição entre atletas nas fases de um mesmo jogo. Não mede preferência da levantadora nem comprova efeito do passe.</p>
      <div class="activation-map-scroll" role="region" aria-label="Cenário ${label} por atleta e rotação" tabindex="0"><table class="activation-map-table"><caption>${label} · cenário experimental</caption><thead><tr><th scope="col">Atleta</th>${rotations.map(r => `<th scope="col">P${num(r.position)}</th>`).join('')}</tr></thead><tbody>${athleteNames.map(name => `<tr><th scope="row">${esc(teamName(name))}</th>${rotations.map(r => {
        const scenario = r.pass_scenarios?.[phaseKey];
        if (scenario?.method !== 'proportional_match_allocation') return '<td class="activation-map-missing" aria-label="Dados insuficientes nesta fase">?</td>';
        const item = (scenario.distribution || []).find(x => x.name === name);
        if (!item || !Number.isFinite(item.probability)) return '<td class="activation-map-missing" aria-label="Atleta fora da formação">—</td>';
        const value = Math.max(0, Math.min(1, item.probability));
        return `<td><span class="activation-cell" style="--activation-opacity:${(0.08 + 0.72 * value).toFixed(3)};background-color:color-mix(in srgb,var(--blue) calc(var(--activation-opacity) * 100%),transparent)">${pct(100*value)}</span></td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div><p class="note">Os resultados variam com os jogos incluídos; não são frequências observadas. —: atleta fora da formação; ?: dados insuficientes. A sensibilidade está detalhada em cada passagem abaixo.</p></details>`;
  }).join('');
  const rotationHtml = rotations.length ? rotations.map((r, index) => {
    const phaseNames = {positive: 'Passe positivo · K1+', negative: 'Passe negativo · K1−', transition: 'Transição · K2'};
    const base = [...(r.distribution || [])].filter(x => x.weight > 0).sort((a,b) => b.weight-a.weight);
    const bars = (items, key) => items.map(x => `<div class="activation-row"><span>${esc(teamName(x.name))}${x.sensitivity ? `<small class="activation-range">Sensibilidade: ${pct(100*x.sensitivity.min)}–${pct(100*x.sensitivity.max)}</small>` : ''}</span><strong>${pct(100*x[key])}</strong><div class="activation-track" aria-hidden="true"><i style="width:${Math.max(0,Math.min(100,100*x[key]))}%"></i></div></div>`).join('');
    const scenarios = Object.entries(phaseNames).map(([key,label]) => {
      const phase = r.pass_scenarios?.[key];
      if (!phase) return '';
      if (phase.method !== 'proportional_match_allocation') return `<details class="activation-phase"><summary>${label}</summary><p class="note">Sem dados suficientes para o cenário proporcional desta fase. ${num(phase.support_games || 0)} jogos conciliados.</p></details>`;
      const items = [...(phase.distribution || [])].filter(x => x.probability > 0).sort((a,b) => b.probability-a.probability);
      return `<details class="activation-phase"><summary>${label} · cenário proporcional</summary><p class="note">Cenário proporcional: reparte os ataques de cada jogo pela exposição em rotação e pela proporção desta fase no jogo. Supõe a mesma distribuição entre atletas nas fases dentro de cada jogo; não é efeito de passe observado nem previsão validada.</p>${bars(items, 'probability')}<p class="note">${num(phase.support_games)} jogos conciliados. A sensibilidade mostra a variação ao retirar um jogo de cada vez; não é intervalo de confiança.</p></details>`;
    }).join('');
    const allocationExplanation = r.allocation_method === 'proportional_match_allocation'
      ? `Cenário calculado com ${num(r.allocation_match_count)} jogos com pelo menos 80% dos rallies com formação e rotação confiáveis. Os ataques de cada atleta são repartidos proporcionalmente à sua presença em cada passagem em cada jogo.`
      : 'Sem jogos suficientes com presença confiável; exibimos uma referência geral da temporada, sem estimativa específica para esta rotação.';
    return `<details class="activation-rotation" ${index === 0 ? 'open' : ''}><summary><strong>P${num(r.position)}</strong><span>${num(r.availability_rallies)} rallies · ${num(r.source_match_count)} jogos</span></summary><div class="activation-body"><p class="note">Formação histórica mais frequente: ${num(r.n_lineup)} rallies. A presença é reconstruída e não representa necessariamente a formação atual.</p>${r.confidence ? `<div class="activation-support"><strong>Índice de suporte: ${num(r.confidence.support_index)}/100</strong><div class="activation-support-gauge" role="meter" aria-label="Índice de suporte da formação" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.max(0,Math.min(100,Number(r.confidence.support_index) || 0))}"><i style="width:${Math.max(0,Math.min(100,Number(r.confidence.support_index) || 0))}%"></i></div><span>${pct(100*r.confidence.lineup_share)} das formações válidas nesta passagem · ${num(r.confidence.source_games)} jogos</span><p class="note">Combina frequência da formação, até 100 rallies e até 5 jogos. É uma medida heurística de suporte, não a chance de acerto. Confiança preditiva: não validada.</p></div>` : ''}<h4>Cenário proporcional por exposição</h4><p class="note">${allocationExplanation} Supõe o mesmo ritmo de acionamento por rally entre rotações no mesmo jogo; os ataques efetivos por rotação não são conhecidos.</p>${bars(base, 'weight')}<p class="note">Sensibilidade: variação ao retirar um jogo por vez; não é intervalo de confiança.</p>${scenarios ? `<h4>Passe e rotação</h4>${scenarios}` : ''}</div></details>`;
  }).join('') : '<p class="empty">Sem formação reconciliada suficiente para uma hipótese por rotação.</p>';
  return `<div class="rotation-widget-box">
      <h3>Distribuição presumida <span class="pct-pill">Experimental</span></h3>
      ${model ? `<p>Participação ofensiva estimada para a equipe nesta temporada. Atletas com o mesmo nome no mesmo jogo são diferenciados pelo número da camisa.</p><div class="probabilities">${lines}</div><p class="note">${num(model.attempts)} ataques individuais · ${num(model.games)} partidas. Prior simétrico: ${fmt(model.strength,1)} ataques equivalentes. Concentração: ${fmt(model.predictability,1)}/100, entre atletas registradas; não é certeza sobre a próxima bola.</p><p class="note">${cal?.calibrated ? `Força da suavização escolhida em ${num(cal.evaluated_games)} jogos do mesmo recorte (${num(cal.evaluated_attempts)} ataques avaliáveis). Ainda requer avaliação independente.` : 'Força da suavização provisória: amostra insuficiente para calibrar.'}</p>` : '<p class="empty">Sem pelo menos duas atacantes com ataques registrados neste recorte.</p>'}
      <h3>Cenários por fase</h3><p class="note">Os relatórios trazem totais por atleta e por fase em cada jogo. O cenário supõe que a participação de cada atleta foi igual nas três fases dentro de cada partida. É uma hipótese, não um efeito de passe aprendido; os limites mostram a incerteza dos dados agregados.</p>${phasesHtml}
      <h3>Hipóteses por rotação</h3><p class="note">Cenário exploratório: combina ataques de cada partida, presença por rotação e proporção de fases da equipe. Os ataques por rotação e fase não são observados; os percentuais dependem de hipóteses e não são previsões validadas.</p>${heatmap}${phaseMaps ? `<h4 class="activation-detail-title">Cenários por fase e rotação</h4>${phaseMaps}` : ''}<h4 class="activation-detail-title">Explore cada passagem</h4>${rotationHtml}
      <p class="note">A base não identifica a levantadora que fez cada distribuição nem a atacante em cada fase. As opções acima não equivalem à presença atual em quadra.</p>
      <h3>Eficiência e kills por fase de jogo</h3>${phases(t)}</div>`;
}

function renderTeamReception(t) {
  const metrics = t.metrics || {};
  return `<section class="rotation-widget-box"><h3>Recepção</h3><div class="athlete-big-stats">${[['positive','Recepção positiva'],['excellent','Recepção excelente'],['rec_error','Erros de recepção']].map(([key,label]) => `<div class="stat-box"><span class="lbl">${label}</span><span class="val">${pct(metrics[key]?.value)}</span><span class="pct-pill">${num(metrics[key]?.n || 0)} recepções</span></div>`).join('')}</div><p class="note">Os valores dependem da cobertura dos relatórios disponíveis.</p></section>`;
}

function renderTeamAthletes(t) {
  return `
    <div class="rotation-widget-box">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <h3>Atletas da equipe</h3>
        <button type="button" class="btn-chip" onclick="loadAllTeamAthletes('${esc(t.team)}');">Carregar elenco completo</button>
      </div>
      <div class="table-wrap">
        <table class="responsive-table">
          <thead>
            <tr>
              <th>Atleta</th>
              <th class="num">Pontos</th>
              <th class="num">Kill%</th>
              <th class="num">Eficiência</th>
              <th class="num">Comparar</th>
            </tr>
          </thead>
          <tbody>
            ${(t.athletes || []).map(a => `
              <tr>
                <td data-label="Atleta">
                  <button type="button" class="athlete-link" data-open-athlete="${esc(a.name)}" data-athlete-team="${esc(t.team)}">${esc(teamName(a.name))} <span aria-hidden="true">→</span></button>
                </td>
                <td data-label="Pontos" class="num numeric"><strong>${num(a.points || 0)}</strong></td>
                <td data-label="Kill%" class="num">${pct(a.kill || a.metrics?.kill?.value)}</td>
                <td data-label="Eficiência" class="num">${pct(a.eff || a.metrics?.eff?.value)}</td>
                <td data-label="Comparar" class="num">
                  <button type="button" class="btn-chip" data-add-compare-athlete="${esc(a.name)}" data-team="${esc(t.team)}">+ Comparar</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderTeamAdvanced(t, at) {
  const matrix = at?.matrix || [];
  const runs = at?.serve_runs || {};
  const matrixRows = [1,2,3,4,5,6].map(own => `<tr><th scope="row">P${own}</th>${[1,2,3,4,5,6].map(other => {
    const cell = matrix.find(item => item.own === own && item.other === other);
    const m = cell?.so;
    return `<td>${m?.n ? `${pct(m.value)} <small>(${num(m.n)})</small>` : '—'}</td>`;
  }).join('')}</tr>`).join('');
  return `
    <section class="rotation-widget-box">
      <h3>Análise avançada</h3>
      <p class="note">Side-out por rotação da sua equipe e do adversário. O número entre parênteses é a quantidade de rallies observados.</p>
      ${matrix.some(cell => cell.so?.n) ? `<div class="table-wrap"><table class="advanced-matrix"><thead><tr><th>Equipe / rival</th>${[1,2,3,4,5,6].map(p=>`<th>P${p}</th>`).join('')}</tr></thead><tbody>${matrixRows}</tbody></table></div>` : '<p class="empty">Ainda não há amostra de rotações para montar a matriz.</p>'}
      <h3>Passagens de saque</h3>
      <p>${runs.n ? `Média de ${fmt(runs.mean)} pontos por passagem completa · ${num(runs.n)} passagens.` : 'Sem passagens de saque suficientes para esta equipe.'}</p>
      <p class="note">Passagens encerradas pelo fim do set são excluídas da média.</p>
      <button type="button" class="btn-primary" data-load-lineups="${esc(t.team)}">Ver análise de presença</button>
      <div id="tactical-lineups-container" aria-live="polite"></div>
    </section>`;
}

// 9. SCREEN 4: ATHLETES PAGE (ATLETAS)
function renderAthletesPage() {
  const c = C();
  if (!c) return '<p class="empty">Sem dados de atletas.</p>';

  // Flatten available athletes across teams
  const allAthletes = [];
  (c.teams || []).forEach(t => {
    (t.athletes || []).forEach(a => {
      allAthletes.push({ ...a, teamName: t.team });
    });
  });

  // Filter by query and position
  const q = normalized(state.athleteQuery);
  const filtered = allAthletes.filter(a => {
    if (q && !normalized(`${a.name} ${a.teamName}`).includes(q)) return false;
    return true;
  });

  filtered.sort((a,b) => (b.points || 0) - (a.points || 0));
  const leadAthlete = allAthletes.find(a => a.name === state.athleteName && a.teamName === state.athleteTeam) || filtered[0];

  return `
    <div>
      <div class="section-head">
        <h1>Atletas</h1>
        <span class="rule"></span>
        <small>${esc(competitionLabel(c))}</small>
      </div>

      <!-- Search Bar -->
      <div style="margin-bottom:16px;">
        <input type="search" id="athlete-live-search" value="${esc(state.athleteQuery)}" placeholder="Buscar atleta por nome ou equipe" style="width:100%;height:44px;border:1px solid var(--border);border-radius:8px;padding:0 14px;background:var(--surface);">
      </div>

      <!-- Featured / Selected Athlete Profile -->
      ${leadAthlete ? renderAthleteProfile(leadAthlete) : '<p class="empty">Nenhum atleta encontrado.</p>'}

      <!-- Athlete Roster Table / Cards -->
      <div class="rotation-widget-box">
        <h2>Atletas e rankings</h2>
        <p class="note" id="athlete-loading-status">${athleteLoadState.get(c.id) === 'loading' ? 'Carregando todas as atletas…' : athleteLoadState.get(c.id) === 'failed' ? 'Não foi possível carregar todos os perfis. ' : ''}${athleteLoadState.get(c.id) === 'failed' ? '<button type="button" id="retry-athletes">Tentar novamente</button>' : ''}</p>
        <div class="table-wrap">
          <table class="responsive-table">
            <thead>
              <tr>
                <th>Atleta</th>
                <th>Equipe</th>
                <th class="num">Pontos</th>
                <th class="num">Kill%</th>
                <th class="num">Eficiência</th>
                <th class="num">Comparar</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map(a => `
                <tr data-athlete-name="${esc(a.name)}" data-athlete-team="${esc(a.teamName)}">
                  <td data-label="Atleta"><button type="button" class="athlete-link" data-open-athlete="${esc(a.name)}" data-athlete-team="${esc(a.teamName)}">${esc(teamName(a.name))} <span aria-hidden="true">→</span></button></td>
                  <td data-label="Equipe">${esc(teamName(a.teamName))}</td>
                  <td data-label="Pontos" class="num numeric"><strong>${num(a.points || 0)}</strong></td>
                  <td data-label="Kill%" class="num">${pct(a.kill || a.metrics?.kill?.value)}</td>
                  <td data-label="Eficiência" class="num">${pct(a.eff || a.metrics?.eff?.value)}</td>
                  <td data-label="Comparar" class="num">
                    <button type="button" class="btn-chip" data-add-compare-athlete="${esc(a.name)}" data-team="${esc(a.teamName)}">+ Comparar</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// LAYERED ATHLETE PROFILE VIEW
function renderAthleteProfile(a) {
  const killVal = a.kill ?? a.metrics?.kill?.value;
  const effVal = a.eff ?? a.metrics?.eff?.value;
  const posVal = a.positive ?? a.metrics?.positive?.value;
  const detailsLoading = athleteLoadState.get(C()?.id) === 'loading';
  const rankings = a.rankings || {};
  const impact = a.on_court_summary || {};
  const totalPoints = a.observed ? a.observed.points_total : a.points;
  const pointsPerGame = rankings.points_per_game?.value
    ?? (totalPoints != null && a.games ? totalPoints / a.games : null);
  const signed = (value, digits = 1) => {
    if (value == null || !Number.isFinite(Number(value))) return '—';
    const number = Number(value);
    return `${number > 0 ? '+' : ''}${fmt(number, digits)}`;
  };
  const sampleText = rank => {
    if (detailsLoading && !rank) return 'Carregando amostra…';
    const sample = rank?.sample || {};
    const minimum = rank?.minimum || {};
    if (sample.games != null) return `${num(sample.games)} / ${num(minimum.games)} jogos`;
    if (sample.attack_attempts != null) return `${num(sample.attack_attempts)} / ${num(minimum.attack_attempts)} tentativas`;
    if (sample.eligible_rallies != null) return `${num(sample.eligible_rallies)} / ${num(minimum.eligible_rallies)} rallies`;
    return 'Amostra indisponível';
  };
  const rankText = scope => {
    if (detailsLoading && !scope) return 'Carregando…';
    if (scope?.status === 'INSUFFICIENT_SAMPLE') return 'Amostra insuficiente';
    if (scope?.status !== 'RANKED' || scope.rank == null) return 'Sem amostra elegível';
    return `#${num(scope.rank)} de ${num(scope.eligible)}`;
  };
  const rankCards = [
    { key: 'points_per_game', label: 'Pontos por jogo', value: rank => fmt(rank?.value) },
    { key: 'kill', label: 'Eficácia · Kill%', value: rank => pct(rank?.value) },
    { key: 'eff', label: 'Eficiência de ataque', value: rank => pct(rank?.value) },
    { key: 'plus_minus_per_100', label: 'Plus/minus por 100 rallies', value: rank => signed(rank?.value, 2) },
  ];
  const matchHistory = [...(a.match_history || [])].reverse();
  const matchReason = onCourt => {
    if (onCourt.reason === 'SEM_ESCALACAO_CONFIAVEL') return 'Sem escalação confiável para calcular presença.';
    if (onCourt.reason === 'SEM_RALLIES_RECONSTRUIDOS') return 'Rallies reconstruídos indisponíveis neste jogo.';
    if (onCourt.reason === 'NUMERO_DE_CAMISA_INDISPONIVEL') return 'Número da camisa não pôde ser associado à atleta.';
    if (onCourt.reason === 'SEM_RALLIES_ELEGIVEIS_COM_A_ATLETA') return 'Nenhum rally elegível registrou a atleta em quadra.';
    return 'Presença em quadra indisponível.';
  };

  return `
    <div class="athlete-profile-card" id="athlete-profile" tabindex="-1">
      <div class="athlete-top">
        <div class="athlete-avatar" style="width:54px;height:54px;font-size:22px;">${esc(a.name?.charAt(0) || 'A')}</div>
        <div class="athlete-title">
          <h2 class="name" style="margin:0;">${esc(teamName(a.name))}</h2>
          <span class="role">${esc(teamName(a.teamName || a.team))} · ${num(a.games || 1)} jogos</span>
        </div>
      </div>

      <!-- Grande Destaque -->
      <div class="athlete-big-stats">
        <div class="stat-box">
          <span class="lbl">Pontos por jogo</span>
          <span class="val">${fmt(pointsPerGame)}</span>
          <span class="pct-pill">${totalPoints == null ? 'Pontos indisponíveis' : `${num(totalPoints)} pontos no total`}</span>
        </div>
        <div class="stat-box" onclick="openMetricSheet('eff');">
          <span class="lbl">Eficiência</span>
          <span class="val">${pct(effVal)}</span>
          <span class="pct-pill">Ataque líquido</span>
        </div>
        <div class="stat-box" onclick="openMetricSheet('kill');">
          <span class="lbl">Eficácia · Kill%</span>
          <span class="val">${pct(killVal)}</span>
          <span class="pct-pill">Finalizações</span>
        </div>
      </div>

      <!-- Horizontal Metrics Carousel (Draggable) -->
      <div class="section-head" style="margin-top:16px;">
        <h3>Indicadores de desempenho</h3>
        <span class="rule"></span>
        <small>Selecione um indicador para ver o cálculo</small>
      </div>
      <div class="metric-carousel">
        <div class="metric-card-interactive" onclick="openMetricSheet('kill');">
          <div class="category">Ataque</div>
          <div class="primary-num">${pct(killVal)}</div>
          <div class="sub-detail">Eficácia · Kill% por tentativa</div>
        </div>
        <div class="metric-card-interactive" onclick="openMetricSheet('positive');">
          <div class="category">Passe</div>
          <div class="primary-num">${pct(posVal)}</div>
          <div class="sub-detail">Recepção Positiva</div>
        </div>
        <div class="metric-card-interactive" onclick="openMetricSheet('eff');">
          <div class="category">Eficiência</div>
          <div class="primary-num">${pct(effVal)}</div>
          <div class="sub-detail">Saldo de ataque</div>
        </div>
        <div class="metric-card-interactive" onclick="openMetricSheet('block');">
          <div class="category">Bloqueio</div>
          <div class="primary-num">${a.blocks == null ? '—' : num(a.blocks)}</div>
          <div class="sub-detail">Pontos de bloqueio</div>
        </div>
      </div>

      <section class="athlete-rank-section" aria-label="Rankings da atleta">
        <div class="athlete-section-heading">
          <div>
            <span class="athlete-section-kicker">Comparação no recorte</span>
            <h3>Rankings</h3>
          </div>
          <span class="athlete-scope-badge">${esc(competitionLabel(C()))}</span>
        </div>
        <div class="athlete-rank-grid">
          ${rankCards.map(card => {
            const rank = rankings[card.key];
            return `
              <article class="athlete-rank-card">
                <span class="athlete-rank-label">${esc(card.label)}</span>
                <strong class="athlete-rank-value">${detailsLoading && !rank ? '…' : card.value(rank)}</strong>
                <span class="athlete-rank-sample">${esc(sampleText(rank))}</span>
                <div class="athlete-rank-scopes">
                  <span><small>Equipe</small><strong>${esc(rankText(rank?.team))}</strong></span>
                  <span><small>Recorte</small><strong>${esc(rankText(rank?.cohort))}</strong></span>
                </div>
              </article>
            `;
          }).join('')}
        </div>
        <p class="note">Rankings usam apenas atletas que atingem o mínimo de amostra de cada indicador. Empates compartilham a mesma posição.</p>
      </section>

      <section class="athlete-impact-section" aria-label="Pontos durante presença em quadra">
        <div class="athlete-section-heading">
          <div>
            <span class="athlete-section-kicker">Presença reconstruída</span>
            <h3>Impacto em quadra</h3>
          </div>
          <span class="athlete-impact-sample">${impact.eligible_rallies ? `${num(impact.eligible_rallies)} rallies elegíveis` : 'Amostra indisponível'}</span>
        </div>
        ${detailsLoading ? '<p class="note">Carregando presença reconstruída…</p>' : impact.eligible_rallies ? `
          <div class="athlete-impact-grid">
            <div><small>Pontos da equipe</small><strong>${num(impact.points_for)}</strong></div>
            <div><small>Pontos do adversário</small><strong>${num(impact.points_against)}</strong></div>
            <div><small>Plus/minus total</small><strong class="${impact.plus_minus < 0 ? 'negative' : 'positive'}">${signed(impact.plus_minus, 0)}</strong></div>
            <div><small>Jogos com presença</small><strong>${num(impact.matches_with_presence)}</strong></div>
          </div>
          <p class="note">Saldo descritivo de pontos nos rallies em que a escalação foi reconstruída com confiança alta.</p>
        ` : '<p class="empty">Não há rallies elegíveis suficientes para calcular pontos a favor e contra.</p>'}
      </section>

      <section class="athlete-history-section" aria-label="Desempenho por jogo">
        <div class="athlete-section-heading">
          <div>
            <span class="athlete-section-kicker">Match Report + súmula reconstruída</span>
            <h3>Desempenho por jogo</h3>
          </div>
          <span class="athlete-impact-sample">${num(matchHistory.length)} jogos</span>
        </div>
        ${detailsLoading ? '<p class="note">Carregando histórico por jogo e rankings…</p>' : matchHistory.length ? `<div class="athlete-match-list">${matchHistory.map(match => {
          const onCourt = match.on_court || {};
          const reliable = ['COMPLETE', 'PARTIAL'].includes(onCourt.status) && onCourt.eligible_rallies > 0;
          const coverageLabel = onCourt.status === 'COMPLETE' ? 'Cobertura completa' : 'Cobertura parcial';
          return `
            <article class="athlete-match-card">
              <header class="athlete-match-header">
                <div><span class="athlete-section-kicker">${esc(match.date || 'Data indisponível')}</span><h4>${esc(teamName(match.opponent || 'Adversário indisponível'))}</h4></div>
                <span class="athlete-match-points">${match.points == null ? '—' : num(match.points)} <small>pontos</small></span>
              </header>
              <div class="athlete-match-stat-grid">
                <div><small>Pontos de ataque</small><strong>${match.attack_points == null ? '—' : num(match.attack_points)}</strong></div>
                <div><small>Ataques</small><strong>${match.attack_attempts == null ? '—' : num(match.attack_attempts)}</strong></div>
                <div><small>Eficácia · Kill%</small><strong>${pct(match.kill_pct)}</strong></div>
                <div><small>Eficiência</small><strong>${pct(match.eff_pct)}</strong></div>
              </div>
              <p class="athlete-match-attack-detail">Ataque líquido: pontos − erros (${match.attack_errors == null ? '—' : num(match.attack_errors)}) − bloqueios sofridos (${match.attack_blocked == null ? '—' : num(match.attack_blocked)}) · tentativas: ${match.attack_attempts == null ? '—' : num(match.attack_attempts)}</p>
              ${reliable ? `
                <div class="athlete-match-impact">
                  <div class="athlete-match-impact-heading"><strong>Enquanto esteve em quadra</strong><span>${coverageLabel}</span></div>
                  <p class="athlete-match-coverage-note">${num(onCourt.team_rallies_reliable)} de ${num(onCourt.team_rallies_total)} rallies do jogo com escalação confiável</p>
                  <div class="athlete-match-stat-grid">
                    <div><small>Pontos pró</small><strong>${num(onCourt.points_for)}</strong></div>
                    <div><small>Pontos contra</small><strong>${num(onCourt.points_against)}</strong></div>
                    <div><small>Plus/minus</small><strong class="${onCourt.plus_minus < 0 ? 'negative' : 'positive'}">${signed(onCourt.plus_minus, 0)}</strong></div>
                    <div><small>Rallies elegíveis</small><strong>${num(onCourt.eligible_rallies)}</strong></div>
                  </div>
                </div>
              ` : `
                <div class="athlete-match-unavailable">
                  <strong>${onCourt.status === 'NO_ELIGIBLE_PRESENCE' ? 'Sem presença elegível registrada' : onCourt.reason === 'NUMERO_DE_CAMISA_INDISPONIVEL' ? 'Camisa não identificada' : 'Sem escalação confiável'}</strong>
                  <span>${esc(matchReason(onCourt))}</span>
                </div>
              `}
            </article>
          `;
        }).join('')}</div>` : '<p class="empty">Sem registros de Match Report neste recorte.</p>'}
      </section>

      <div style="margin-top:16px;display:flex;justify-content:flex-end;">
        <button type="button" class="btn-primary" data-add-compare-athlete="${esc(a.name)}" data-team="${esc(a.teamName || a.team)}">+ Adicionar à Comparação</button>
      </div>
    </div>
  `;
}

// 10. ATHLETE COMPARISON MODAL / VIEW
function openAthleteComparison(a, b) {
  const html = `
    <div class="comparison-view">
      <div class="athlete-big-stats" style="grid-template-columns:1fr 1fr;">
        <div class="stat-box">
          <span class="lbl">${esc(teamName(a.team))}</span>
          <strong style="font-size:16px;">${esc(teamName(a.name))}</strong>
        </div>
        <div class="stat-box" style="text-align:right;">
          <span class="lbl">${esc(teamName(b.team))}</span>
          <strong style="font-size:16px;">${esc(teamName(b.name))}</strong>
        </div>
      </div>

      <div class="table-wrap" style="margin-top:16px;">
        <table>
          <thead>
            <tr>
              <th>Métrica</th>
              <th class="num">${esc(teamName(a.name))}</th>
              <th class="num">${esc(teamName(b.name))}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Pontos no total</td>
              <td class="num numeric"><strong>${num(a.points || 0)}</strong></td>
              <td class="num numeric"><strong>${num(b.points || 0)}</strong></td>
            </tr>
            <tr>
              <td>Kill%</td>
              <td class="num">${pct(a.kill || a.metrics?.kill?.value)}</td>
              <td class="num">${pct(b.kill || b.metrics?.kill?.value)}</td>
            </tr>
            <tr>
              <td>Eficiência de ataque</td>
              <td class="num">${pct(a.eff || a.metrics?.eff?.value)}</td>
              <td class="num">${pct(b.eff || b.metrics?.eff?.value)}</td>
            </tr>
            <tr>
              <td>Passe positivo</td>
              <td class="num">${pct(a.positive || a.metrics?.positive?.value)}</td>
              <td class="num">${pct(b.positive || b.metrics?.positive?.value)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  BottomSheet.open({
    title: 'Comparação entre atletas',
    subtitle: `${teamName(a.name)} × ${teamName(b.name)}`,
    contentHtml: html
  });
}

// ON-DEMAND DATA LOADING HELPERS
async function loadMatchDetails(matchId) {
  const allDetails = await DataLoader.load('matches');
  if (allDetails && allDetails[String(matchId)]) {
    const c = C();
    if (!c.match_details) c.match_details = {};
    c.match_details[String(matchId)] = allDetails[String(matchId)];
    render();
  }
}

async function loadAllTeamAthletes(teamName) {
  const allAthletes = await DataLoader.load('athletes');
  const c = C();
  if (allAthletes && allAthletes[c.id] && allAthletes[c.id][teamName]) {
    const t = c.teams.find(x => x.team === teamName);
    if (t) {
      t.athletes = allAthletes[c.id][teamName];
      render();
    }
  }
}

const athleteLoadState = new Map();
async function loadAllAthletes() {
  const cohort = C();
  if (!cohort || ['loading','loaded'].includes(athleteLoadState.get(cohort.id))) return;
  athleteLoadState.set(cohort.id, 'loading');
  if (state.page === 'Atletas') render();
  const roster = await DataLoader.load('athletes');
  if (!roster?.[cohort.id]) {
    athleteLoadState.set(cohort.id, 'failed');
  } else {
    for (const team of cohort.teams || []) {
      if (Array.isArray(roster[cohort.id][team.team])) team.athletes = roster[cohort.id][team.team];
    }
    athleteLoadState.set(cohort.id, 'loaded');
  }
  if (C() === cohort && state.page === 'Atletas') render();
}

async function loadTacticalLineups(teamName) {
  const cohort = C();
  const container = $('#tactical-lineups-container');
  if (!container) return;
  container.innerHTML = '<p class="note">Carregando análise de presença…</p>';
  const tac = await DataLoader.load('tactical');
  if (C() !== cohort || state.page !== 'Times' || state.team !== teamName || state.teamSection !== 'Avançado') return;
  const data = tac?.[cohort.id]?.teams?.[teamName];
  const onoff = data?.on_off || [];
  container.innerHTML = onoff.length ? `<h4>Presença em quadra</h4><p class="note">Comparação descritiva, não indica causa. Percentuais de pontos ganhos com e sem a atleta em quadra; amostra entre parênteses.</p><div class="table-wrap"><table><thead><tr><th>Atleta</th><th>Com</th><th>Sem</th></tr></thead><tbody>${onoff.map(a => `<tr><td>${esc(a.player)}</td><td>${pct(a.on?.value)} (${num(a.on?.n || 0)})</td><td>${pct(a.off?.value)} (${num(a.off?.n || 0)})</td></tr>`).join('')}</tbody></table></div>` : `<p class="note">${data ? 'Não há amostra confiável de presença para esta equipe.' : 'Não foi possível carregar os dados de presença. Tente novamente.'}</p>`;
}

// 11. GLOBAL SEARCH
function setupGlobalSearch() {
  const input = $('#global-search');
  const dropdown = $('#global-search-results');
  if (!input || !dropdown) return;

  input.oninput = () => {
    const q = normalized(input.value.trim());
    if (!q) {
      dropdown.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }

    const c = C();
    const results = [];

    // Search teams
    (c.teams || []).forEach(t => {
      if (normalized(t.team).includes(q)) {
        results.push({ type: 'team', label: teamName(t.team), id: t.team });
      }
    });

    // Search athletes
    (c.teams || []).forEach(t => {
      (t.athletes || []).forEach(a => {
        if (normalized(a.name).includes(q)) {
          results.push({ type: 'athlete', label: teamName(a.name), sub: teamName(t.team), id: a.name, team: t.team });
        }
      });
    });

    // Search matches
    (c.matches || []).forEach(m => {
      if (normalized(`${m.home_team} ${m.away_team} ${m.match_id}`).includes(q)) {
        results.push({ type: 'match', label: `${teamName(m.home_team)} × ${teamName(m.away_team)}`, sub: matchDate(m.date), id: m.match_id });
      }
    });

    if (results.length === 0) {
      dropdown.innerHTML = '<p style="padding:12px;margin:0;color:var(--text-muted);font-size:12px;">Nenhum resultado encontrado.</p>';
    } else {
      dropdown.innerHTML = results.slice(0, 8).map(r => `
        <button type="button" class="search-item" data-search-type="${r.type}" data-search-id="${esc(r.id)}" data-search-team="${esc(r.team || '')}">
          <div>
            <strong>${esc(r.label)}</strong>
            ${r.sub ? `<span style="font-size:11px;color:var(--text-muted);display:block;">${esc(r.sub)}</span>` : ''}
          </div>
          <span class="type-badge ${r.type}">${({ team: 'Equipe', athlete: 'Atleta', match: 'Jogo' })[r.type] || r.type}</span>
        </button>
      `).join('');

      dropdown.querySelectorAll('.search-item').forEach(btn => {
        btn.onclick = () => {
          dropdown.hidden = true;
          input.value = '';
          const type = btn.dataset.searchType;
          const id = btn.dataset.searchId;
          if (type === 'team') {
            state.team = id;
            navigateTo('Times');
          } else if (type === 'athlete') {
            state.team = btn.dataset.searchTeam;
            state.athleteQuery = id;
            navigateTo('Atletas');
          } else if (type === 'match') {
            navigateTo('Jogos', id);
          }
        };
      });
    }

    dropdown.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  document.addEventListener('click', e => {
    if (!e.target.closest('.global-search-bar')) {
      dropdown.hidden = true;
      input.setAttribute('aria-expanded', 'false');
    }
  });
}

function selectQuickCompetition(competition, gender) {
  const current = C();
  const candidates = DATA.cohorts.filter(c => c.competition === competition && c.gender === gender);
  const notice = $('#filter-notice');
  if (!candidates.length) {
    if (notice) {
      notice.textContent = `${competition === 'SUPERLIGA' ? 'Superliga' : competition} ${gender} não está disponível na base ainda.`;
      notice.hidden = false;
    }
    return false;
  }
  const sameSeason = current?.competition === competition && candidates.find(c => c.season === current.season && c.category === current.category);
  const sorted = [...candidates].sort((a, b) => String(b.season || '').localeCompare(String(a.season || '')));
  const selected = sameSeason || sorted.find(c => c.edition_status === 'CURRENT') || sorted[0];
  state.cohort = DATA.cohorts.indexOf(selected);
  if (state.page === 'Atletas') queueMicrotask(loadAllAthletes);
  state.team = ''; state.opponent = ''; state.query = ''; state.athleteQuery = ''; state.athleteName = null; state.athleteTeam = null; state.matchId = null;
  if (notice) { notice.textContent = ''; notice.hidden = true; }
  render();
  return true;
}

function validationStatusLabel(status) {
  return ({
    VALID: 'Validada',
    WARNING: 'Com ressalvas',
    INVALID: 'Inválida',
    VALID_WITH_WARNINGS: 'Com ressalvas',
    PENDING: 'Pendente'
  })[status] || status || 'Agendada';
}

// 12. RENDER PIPELINE
// CHRONOS-2 PREVISÕES PAGE
const CHRONOS_WEIGHTS = { so: 1.2, bp: 1.2, eff: 0.8 };
const CHRONOS_KPI_LABELS = {
  so: 'Side-Out (SO%)',
  bp: 'Break-Point (BP%)',
  eff: 'Eficiência Ataque (EFF%)',
  kill: 'Attack Kill%',
  positive: 'Recepção Positiva (%)',
  excellent: 'Recepção Excelente (%)',
  pos_rec: 'K1 / Passe + (Kill%)',
  neg_rec: 'K1 / Passe − (Kill%)',
  trans: 'K2 / Transição (Kill%)',
  ace: 'Ace (%)',
  error: 'Erro de Saque (%)',
  rec_error: 'Erro de Recepção (%)',
};
const CHRONOS_METRIC_GROUPS = {
  core: { label: 'Principais (SO, BP, EFF)', keys: ['so', 'bp', 'eff'] },
  attack: { label: 'Ataque (EFF, Kill%, K1+, K1−, K2)', keys: ['eff', 'kill', 'pos_rec', 'neg_rec', 'trans'] },
  serve_rec: { label: 'Recepção & Saque', keys: ['positive', 'excellent', 'ace', 'error', 'rec_error'] },
  all: { label: 'Todas as variáveis (12)', keys: ['so', 'bp', 'eff', 'kill', 'positive', 'excellent', 'pos_rec', 'neg_rec', 'trans', 'ace', 'error', 'rec_error'] },
};

function chronosTeamProb(teamAObj, teamBObj) {
  let logit = 0;
  let used = 0;
  for (const [k, w] of Object.entries(CHRONOS_WEIGHTS)) {
    const a1 = teamAObj?.forecasts?.[k]?.[0]?.q50;
    const b1 = teamBObj?.forecasts?.[k]?.[0]?.q50;
    if (a1 != null && b1 != null) {
      logit += w * ((a1 - b1) / 20.0);
      used += 1;
    }
  }
  if (!used) return 0.5;
  const clipped = Math.max(-30, Math.min(30, logit));
  return 1 / (1 + Math.exp(-clipped));
}

function chronosFormatDate(iso) {
  if (!iso) return 'Não informado';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  } catch (e) {
    return String(iso);
  }
}

function chronosShortDate(isoDate) {
  if (!isoDate) return 'A definir';
  const parts = String(isoDate).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(isoDate);
}

function chronosCohortKey(cohort) {
  return JSON.stringify([
    String(cohort?.competition || ''),
    String(cohort?.gender || ''),
    String(cohort?.category || ''),
    String(cohort?.season || ''),
  ]);
}

function renderSuperligaStandings(cohort, forecasts) {
  const projection = SuperligaStandings.build(cohort, forecasts);
  if (!projection) return '';
  const {rows, horizon, completed, fiveSetRate} = projection;
  const selected = rows.find(row => row.id === state.standingsFocusId) || rows[0];
  state.standingsFocusId = selected.id;
  const script = [...document.scripts].find(item => item.src.includes('atlas-bootstrap.js'));
  const badgeBase = script
    ? new URL('./team-badges/', script.src).href
    : new URL('./exports/team-badges/', document.baseURI).href;
  const badge = row => `${badgeBase}${row.id}.png`;
  const colors = ['#2059B4','#D54535','#0F8F74','#9C59AE','#CE8B1C','#247D9C','#B34D77','#6A8A2D','#8862D3','#9D623B','#3D6A82','#677589'];
  const colorById = new Map(rows.map((row, index) => [row.id, colors[index]]));
  const width = 860, height = 342, left = 54, right = 26, top = 22, bottom = 39;
  const plotW = width - left - right, plotH = height - top - bottom;
  const x = step => left + plotW * step / horizon;
  const y = position => top + plotH * (position - 1) / (rows.length - 1);
  const grid = [1, 3, 5, 7, 9, 12].filter(value => value <= rows.length).map(value => `
    <line x1="${left}" y1="${y(value)}" x2="${width-right}" y2="${y(value)}" class="standings-grid-line" />
    <text x="${left-13}" y="${y(value)+4}" text-anchor="end" class="standings-axis-label">${value}º</text>
  `).join('');
  const ticks = Array.from({length: horizon + 1}, (_, step) => `
    <text x="${x(step)}" y="${height-12}" text-anchor="middle" class="standings-axis-label">${step === 0 ? 'Hoje' : `+${step}`}</text>
  `).join('');
  const lines = [...rows].sort((a, b) => Number(a.id === selected.id) - Number(b.id === selected.id)).map(row => {
    const active = row.id === selected.id;
    const points = row.positions.map((position, step) => `${x(step)},${y(position)}`).join(' ');
    const endX = x(horizon), endY = y(row.positions[horizon]);
    return `<g class="standings-series ${active ? 'active' : 'muted'}" style="--series-color:${colorById.get(row.id)}">
      <polyline points="${points}" fill="none" />
      ${active ? `<circle cx="${endX}" cy="${endY}" r="6" /><text x="${endX-10}" y="${endY-10}" text-anchor="end" class="standings-end-label">${row.positions[horizon]}º</text>` : ''}
      <title>${esc(row.name)}: ${row.positions[0]}º hoje, ${row.positions[horizon]}º após ${horizon} jogos</title>
    </g>`;
  }).join('');
  const tableRows = rows.map(row => {
    const current = row.positions[0], expected = row.positions[horizon];
    const move = current - expected;
    const moveHtml = move > 0 ? `<span class="standings-move up">▲ ${move}</span>` : move < 0 ? `<span class="standings-move down">▼ ${Math.abs(move)}</span>` : '<span class="standings-move flat">—</span>';
    return `<tr class="${row.id === selected.id ? 'selected' : ''}">
      <td class="standings-rank">${expected}º</td>
      <td><button type="button" class="standings-team-button" data-standings-team="${row.id}" aria-pressed="${row.id === selected.id}"><span class="standings-swatch" style="--series-color:${colorById.get(row.id)}"></span><img src="${badge(row)}" alt="" width="34" height="34" loading="lazy"><span>${esc(row.name)}</span></button></td>
      <td class="standings-number">${current}º</td>
      <td class="standings-number">${row.currentPoints}</td>
      <td class="standings-number expected">${row.expectedPoints.toFixed(1)}</td>
      <td class="standings-number">${moveHtml}</td>
      <td class="standings-number coverage">${row.modelGames}/${row.schedule.length}</td>
    </tr>`;
  }).join('');
  const neutral = rows.filter(row => row.modelGames < row.schedule.length).length;
  return `<section class="chronos-card standings-card" aria-labelledby="standings-title">
    <div class="chronos-section-head standings-heading">
      <div><span class="chronos-trend-kicker">Superliga ${cohort.gender === 'feminino' ? 'feminina' : 'masculina'} · ${esc(seasonLabel(cohort.season))}</span><h2 id="standings-title">Classificação esperada</h2><p>Posição projetada após os próximos ${horizon} jogos de cada equipe.</p></div>
      <span class="source-tag experimental">PROJEÇÃO</span>
    </div>
    <div class="standings-focus"><img src="${badge(selected)}" alt="" width="36" height="36"><span><strong>${esc(selected.name)}</strong><small>${selected.positions[0]}º hoje → ${selected.positions[horizon]}º esperado</small></span></div>
    <p class="standings-scroll-hint">Arraste o gráfico e a tabela para ver todos os jogos e pontos.</p>
    <div class="standings-chart-wrap"><svg class="standings-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Evolução da posição esperada das 12 equipes ao longo dos próximos ${horizon} jogos; selecione uma equipe na tabela para destacá-la">
      ${grid}${ticks}${lines}
    </svg></div>
    <div class="standings-table-wrap" tabindex="0" aria-label="Tabela de classificação esperada com rolagem horizontal em telas pequenas"><table class="standings-table"><thead><tr><th>Pos. esp.</th><th>Equipe</th><th>Hoje</th><th>Pts hoje</th><th>Pts esp.</th><th>Variação</th><th>Prev.</th></tr></thead><tbody>${tableRows}</tbody></table></div>
    <p class="standings-method">${completed} partidas únicas válidas · pontos pela regra 3–2–1–0 · desempate por vitórias e média de sets atual · chance de cinco sets estimada em ${(fiveSetRate*100).toFixed(0)}% a partir desta edição. Confrontos sem probabilidade Chronos usam 50% neutro${neutral ? ` (${neutral} equipes afetadas)` : ''}. <a href="https://cbv.com.br/volei-de-quadra/superliga-a-${cohort.gender === 'feminino' ? 'feminina' : 'masculina'}/classificacao" target="_blank" rel="noopener noreferrer">Escudos e referência: CBV</a>.</p>
  </section>`;
}

function chronosTrendChartHtml(metric, pointsA, pointsB, teamA, teamB, horizon) {
  const chart = {
    so: { label: 'Side-Out (SO%)', min: 0, max: 100, ticks: [0, 25, 50, 75, 100] },
    bp: { label: 'Break-Point (BP%)', min: 0, max: 100, ticks: [0, 25, 50, 75, 100] },
    eff: { label: 'Eficiência de ataque (EFF%)', min: -20, max: 60, ticks: [-20, 0, 20, 40, 60] },
  }[metric] || { label: CHRONOS_KPI_LABELS[metric] || metric.toUpperCase(), min: 0, max: 100, ticks: [0, 25, 50, 75, 100] };
  const width = 900;
  const height = 340;
  const left = 58;
  const right = 24;
  const top = 24;
  const bottom = 58;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const valid = value => typeof value === 'number' && Number.isFinite(value);
  const x = step => left + (horizon <= 1 ? plotWidth / 2 : ((step - 1) / (horizon - 1)) * plotWidth);
  const y = value => top + ((chart.max - Math.max(chart.min, Math.min(chart.max, value))) / (chart.max - chart.min)) * plotHeight;
  const tickHtml = chart.ticks.map(value => {
    const yy = y(value);
    return `<g aria-hidden="true"><line class="chronos-chart-gridline" x1="${left}" y1="${yy.toFixed(1)}" x2="${width - right}" y2="${yy.toFixed(1)}"></line><text class="chronos-chart-axis" x="${left - 12}" y="${(yy + 4).toFixed(1)}" text-anchor="end">${value}%</text></g>`;
  }).join('');
  const axisHtml = Array.from({ length: horizon }, (_, index) => {
    const step = index + 1;
    const xx = x(step);
    return `<g aria-hidden="true"><line class="chronos-chart-tick" x1="${xx.toFixed(1)}" y1="${height - bottom}" x2="${xx.toFixed(1)}" y2="${height - bottom + 5}"></line><text class="chronos-chart-step" x="${xx.toFixed(1)}" y="${height - 22}" text-anchor="middle">Jogo ${step === 1 ? '1' : `+${step}`}</text></g>`;
  }).join('');
  const series = [
    { team: teamA, points: pointsA, color: '#7048E8', className: 'a' },
    { team: teamB, points: pointsB, color: '#0D9B83', className: 'b' },
  ];
  const renderedSeries = series.map(item => {
    const points = item.points.filter(point => point.step >= 1 && point.step <= horizon);
    const medianPoints = points.filter(point => valid(point.forecast?.q50));
    let lineOpen = false;
    let linePath = '';
    points.forEach(point => {
      if (valid(point.forecast?.q50)) {
        linePath += `${lineOpen ? ' L' : ' M'} ${x(point.step).toFixed(1)} ${y(point.forecast.q50).toFixed(1)}`;
        lineOpen = true;
      } else {
        lineOpen = false;
      }
    });
    const bandPoints = points.filter(point => valid(point.forecast?.q10) && valid(point.forecast?.q90));
    const bandPath = bandPoints.length >= 2
      ? `M ${bandPoints.map(point => `${x(point.step).toFixed(1)} ${y(point.forecast.q10).toFixed(1)}`).join(' L ')} L ${[...bandPoints].reverse().map(point => `${x(point.step).toFixed(1)} ${y(point.forecast.q90).toFixed(1)}`).join(' L ')} Z`
      : '';
    const intervals = points.map(point => {
      const forecast = point.forecast || {};
      const xx = x(point.step);
      if (!valid(forecast.q10) || !valid(forecast.q90)) return '';
      return `<line class="chronos-chart-interval" x1="${xx.toFixed(1)}" y1="${y(forecast.q10).toFixed(1)}" x2="${xx.toFixed(1)}" y2="${y(forecast.q90).toFixed(1)}" stroke="${item.color}"></line>`;
    }).join('');
    const marks = points.map(point => {
      const forecast = point.forecast || {};
      if (!valid(forecast.q50)) return '';
      const opponent = point.opponent || 'adversário a definir';
      const matchDate = point.matchDate ? chronosShortDate(point.matchDate) : 'data a definir';
      const detail = `${item.team}, jogo ${point.step}, contra ${opponent}, em ${matchDate}. ${chart.label}: q10 ${valid(forecast.q10) ? `${forecast.q10.toFixed(1)}%` : 'sem dado'}, mediana ${forecast.q50.toFixed(1)}% e q90 ${valid(forecast.q90) ? `${forecast.q90.toFixed(1)}%` : 'sem dado'}.`;
      const xx = x(point.step).toFixed(1);
      const yy = y(forecast.q50).toFixed(1);
      const mark = item.className === 'b'
        ? `<path class="chronos-chart-point chronos-chart-point-b" d="M ${xx} ${(Number(yy) - 6).toFixed(1)} L ${(Number(xx) + 6).toFixed(1)} ${yy} L ${xx} ${(Number(yy) + 6).toFixed(1)} L ${(Number(xx) - 6).toFixed(1)} ${yy} Z" fill="${item.color}" tabindex="0" role="img" aria-label="${esc(detail)}"><title>${esc(detail)}</title></path>`
        : `<circle class="chronos-chart-point chronos-chart-point-a" cx="${xx}" cy="${yy}" r="5.5" fill="${item.color}" tabindex="0" role="img" aria-label="${esc(detail)}"><title>${esc(detail)}</title></circle>`;
      return mark;
    }).join('');
    return {
      band: bandPath ? `<path class="chronos-chart-band chronos-chart-band-${item.className}" d="${bandPath}" fill="${item.color}"></path>` : '',
      intervals,
      line: medianPoints.length ? `<path class="chronos-chart-line chronos-chart-line-${item.className}" d="${linePath}" stroke="${item.color}"></path>` : '',
      marks,
      hasData: points.some(point => valid(point.forecast?.q10) || valid(point.forecast?.q50) || valid(point.forecast?.q90)),
    };
  });
  const hasData = renderedSeries.some(item => item.hasData);
  if (!hasData) return '';
  const seriesHtml = [
    ...renderedSeries.map(item => item.band),
    ...renderedSeries.map(item => item.intervals),
    ...renderedSeries.map(item => item.line),
    ...renderedSeries.map(item => item.marks),
  ].join('');
  return `
    <svg class="chronos-chart-svg" viewBox="0 0 ${width} ${height}" role="group" aria-label="${esc(chart.label)} prevista para ${esc(teamA)} e ${esc(teamB)} ao longo dos próximos ${horizon} jogos">
      <title>${esc(chart.label)} · ${esc(teamA)} e ${esc(teamB)}</title>
      ${tickHtml}
      ${seriesHtml}
      <line class="chronos-chart-x-axis" x1="${left}" y1="${height - bottom}" x2="${width - right}" y2="${height - bottom}"></line>
      ${axisHtml}
    </svg>
  `;
}

function renderPredictionsPage() {
  const cf = DATA.chronos_forecasts;
  if (!cf || !Array.isArray(cf.teams) || cf.teams.length === 0) {
    return `
      <div class="chronos-page">
        <section class="chronos-hero">
          <div class="chronos-hero-top">
            <span class="chronos-badge"><span class="chronos-badge-dot"></span> Chronos-2 · Local</span>
          </div>
          <h1>Previsões Chronos-2</h1>
          <p>Ainda não há previsões exportadas nesta sessão. Execute <code>python scripts/daily_chronos.py</code> para gerar <code>exports/chronos_forecasts.json</code>.</p>
        </section>
      </div>
    `;
  }

  const c = C();
  const cohortMap = new Map();
  cf.teams.forEach(team => {
    if (!team.cohort?.competition || !team.cohort?.gender || !team.cohort?.season) return;
    const key = chronosCohortKey(team.cohort);
    if (!cohortMap.has(key)) cohortMap.set(key, { key, cohort: team.cohort });
  });
  const cohortOptions = [...cohortMap.values()].sort((a, b) => {
    const groupOrder = `${a.cohort.competition} ${a.cohort.gender} ${a.cohort.category || ''}`.localeCompare(`${b.cohort.competition} ${b.cohort.gender} ${b.cohort.category || ''}`, 'pt-BR');
    return groupOrder || String(b.cohort.season).localeCompare(String(a.cohort.season), 'pt-BR');
  });
  const globalCohortKey = c ? chronosCohortKey(c) : '';
  const selectedOption = cohortOptions.find(option => option.key === state.chronosCohortId)
    || cohortOptions.find(option => option.key === globalCohortKey)
    || cohortOptions[0];
  const selectedCohortKey = selectedOption?.key || '';
  const selectedCohort = selectedOption?.cohort || null;
  state.chronosCohortId = selectedCohortKey;
  const pool = cf.teams.filter(team => chronosCohortKey(team.cohort) === selectedCohortKey);
  const momentumCohort = (DATA.cohorts || []).find(cohort => chronosCohortKey(cohort) === selectedCohortKey);
  const momentumByTeam = new Map((momentumCohort?.teams || []).map(team => [team.team, team.momentum]));
  const sortedNames = [...pool].sort((a, b) => a.team.localeCompare(b.team, 'pt-BR'));

  const selA = sortedNames.some(team => team.team === state.chronosTeamA)
    ? state.chronosTeamA
    : sortedNames[0]?.team || '';
  const selB = sortedNames.some(team => team.team === state.chronosTeamB && team.team !== selA)
    ? state.chronosTeamB
    : sortedNames.find(team => team.team !== selA)?.team || '';
  state.chronosTeamA = selA;
  state.chronosTeamB = selB;

  const objA = pool.find(team => team.team === selA);
  const objB = pool.find(team => team.team === selB);
  const canSimulate = Boolean(objA && objB && selA !== selB && Object.keys(CHRONOS_WEIGHTS).some(metric => {
    const valueA = objA.forecasts?.[metric]?.[0]?.q50;
    const valueB = objB.forecasts?.[metric]?.[0]?.q50;
    return Number.isFinite(valueA) && Number.isFinite(valueB);
  }));
  const pA = canSimulate ? chronosTeamProb(objA, objB) : null;
  const pB = pA == null ? null : 1 - pA;
  const pctA = pA == null ? '—' : (100 * pA).toFixed(1);
  const pctB = pB == null ? '—' : (100 * pB).toFixed(1);
  const fav = pA == null ? '' : pA >= 0.5 ? selA : selB;

  const isGlobalCohort = Boolean(selectedCohortKey && selectedCohortKey === globalCohortKey);
  const baselineMatchup = canSimulate && isGlobalCohort ? c?.model_matchups?.find(
    m => (m.team_a === selA && m.team_b === selB) || (m.team_a === selB && m.team_b === selA)
  ) : null;
  const baselineText = baselineMatchup
    ? `Baseline L2 (${c.evaluation?.model_version || 'logistic-l2-v1'}): ${(100 * (baselineMatchup.team_a === selA ? baselineMatchup.probability_a : 1 - baselineMatchup.probability_a)).toFixed(1)}% × ${(100 * (baselineMatchup.team_a === selA ? 1 - baselineMatchup.probability_a : baselineMatchup.probability_a)).toFixed(1)}%`
    : isGlobalCohort ? 'Baseline L2 indisponível para este recorte' : 'Baseline L2 disponível apenas no recorte global';

  const groupKey = state.chronosMetricGroup && CHRONOS_METRIC_GROUPS[state.chronosMetricGroup] ? state.chronosMetricGroup : 'core';
  const activeMetrics = CHRONOS_METRIC_GROUPS[groupKey].keys;

  const edgeCardsHtml = activeMetrics.map(k => {
    const fa = objA?.forecasts?.[k]?.[0];
    const fb = objB?.forecasts?.[k]?.[0];
    if (!canSimulate || !Number.isFinite(fa?.q50) || !Number.isFinite(fb?.q50)) return '';
    const diff = fa.q50 - fb.q50;
    const sign = diff >= 0 ? '+' : '';
    return `
    <div class="chronos-edge-card">
      <div class="chronos-edge-title">
        <span>${esc(CHRONOS_KPI_LABELS[k] || k.toUpperCase())}</span>
        <span class="chronos-edge-delta ${diff < 0 ? 'neg' : ''}">${sign}${diff.toFixed(1)} pp</span>
      </div>
      <div class="chronos-edge-vals">
        <span>${Number(fa.q50).toFixed(1)}%</span>
        <span>${Number(fb.q50).toFixed(1)}%</span>
      </div>
      <div class="chronos-edge-ci">
        <span>[${Number.isFinite(fa.q10) ? fa.q10.toFixed(1) : '—'}–${Number.isFinite(fa.q90) ? fa.q90.toFixed(1) : '—'}]</span>
        <span>[${Number.isFinite(fb.q10) ? fb.q10.toFixed(1) : '—'}–${Number.isFinite(fb.q90) ? fb.q90.toFixed(1) : '—'}]</span>
        </div>
      </div>
    `;
  }).join('');

  const query = (state.chronosQuery || '').trim().toLowerCase();
  const sortBy = state.chronosSort || 'eff';
  const filteredTeams = pool
    .filter(t => !query || t.team.toLowerCase().includes(query))
    .sort((a, b) => {
      if (sortBy === 'name') return a.team.localeCompare(b.team, 'pt-BR');
      const va = a.forecasts?.[sortBy]?.[0]?.q50 ?? -999;
      const vb = b.forecasts?.[sortBy]?.[0]?.q50 ?? -999;
      return vb - va;
    });

  const teamCardsHtml = filteredTeams.map(t => {
    const metricRows = activeMetrics.map(k => {
      const steps = t.forecasts?.[k] || [];
      if (!steps.length) return '';
      const cells = [0, 1, 2].map(index => {
        const step = steps[index];
        if (!step) return '<td class="chronos-forecast-cell"><span>—</span></td>';
        const median = step.q50 != null && Number.isFinite(Number(step.q50)) ? `${Number(step.q50).toFixed(1)}%` : '—';
        const range = step.q10 != null && step.q90 != null && Number.isFinite(Number(step.q10)) && Number.isFinite(Number(step.q90))
          ? `Faixa: ${Number(step.q10).toFixed(1)}–${Number(step.q90).toFixed(1)}%`
          : 'Faixa indisponível';
        return `<td class="chronos-forecast-cell"><strong>${median}</strong><small>${range}</small></td>`;
      }).join('');
      return `<tr><th scope="row">${esc(CHRONOS_KPI_LABELS[k] || k.toUpperCase())}</th>${cells}</tr>`;
    }).filter(Boolean).join('');

    return `
      <article class="chronos-team-card">
        <header class="chronos-team-head">
          <div>
            <button type="button" class="chronos-team-name" data-team="${esc(t.team)}">${esc(t.team)}</button>
            <div class="chronos-team-sub">${esc(t.cohort?.competition || '')} · ${esc(t.cohort?.gender || '')} · Cat. ${esc(t.cohort?.category || '—')} · ${esc(seasonLabel(t.cohort?.season))}</div>
            <p class="chronos-team-context">Base: ${t.context_matches} jogos · dados até ${esc(t.last_match_date || 'data não informada')}</p>
          </div>
        </header>
        <div class="chronos-team-table-wrap" tabindex="0" aria-label="Previsões de ${esc(t.team)}; tabela com rolagem horizontal em telas pequenas">
          <table class="chronos-team-table">
            <caption class="sr-only">Valor central e faixa prevista por indicador e jogo para ${esc(t.team)}</caption>
            <thead><tr><th scope="col">Indicador</th><th scope="col">Próximo jogo</th><th scope="col">Jogo +2</th><th scope="col">Jogo +3</th></tr></thead>
            <tbody>${metricRows || '<tr><td colspan="4">Não há previsões disponíveis neste grupo.</td></tr>'}</tbody>
          </table>
        </div>
      </article>
    `;
  }).join('');

  const momentumReason = phase => {
    if (phase?.status === 'NO_EXPECTATION') return 'Sem histórico anterior suficiente para calcular a expectativa.';
    if (phase?.status === 'UNAVAILABLE') return 'Sem rallies reconstruídos nesta fase na janela recente.';
    if (phase?.status === 'INSUFFICIENT_SAMPLE') {
      return `A diferença só é classificada com ${num(phase.minimum?.covered_matches || 3)} jogos cobertos e ${num(phase.minimum?.rallies || 50)} rallies; amostra atual: ${num(phase.covered_matches || 0)} jogos e ${num(phase.expected_n || 0)} rallies.`;
    }
    return 'Cobertura suficiente para leitura contextual.';
  };
  const momentumPhaseHtml = (phase, label, subtitle) => {
    const observed = phase?.observed ?? phase?.observed_raw;
    const delta = phase?.delta_pp;
    const deltaClass = delta == null ? 'unavailable' : delta > 0 ? 'positive' : delta < 0 ? 'negative' : 'neutral';
    const sample = phase?.expected_n
      ? `${num(phase.expected_n)} rallies comparáveis · ${num(phase.covered_matches || 0)} jogos cobertos`
      : `${num(phase?.reconstructed_n || 0)} rallies reconstruídos · sem expectativa prévia`;
    return `
      <div class="chronos-momentum-metric">
        <div class="chronos-momentum-metric-head"><strong>${esc(label)}</strong><span>${esc(subtitle)}</span></div>
        <div class="chronos-momentum-values">
          <span><small>Observado</small><strong>${pct(observed)}</strong></span>
          <span><small>Esperado</small><strong>${pct(phase?.expected)}</strong></span>
          <span class="chronos-momentum-delta ${deltaClass}"><small>Diferença</small><strong>${delta == null ? '—' : `${delta > 0 ? '+' : ''}${fmt(delta)} pp`}</strong></span>
        </div>
        <p class="chronos-momentum-sample">${esc(sample)}</p>
        <p class="chronos-momentum-reason">${esc(momentumReason(phase))}</p>
      </div>
    `;
  };
  const momentumTeamHtml = (teamNameValue, tone) => {
    if (!teamNameValue) return '';
    const summary = momentumByTeam.get(teamNameValue);
    if (!summary) {
      return `<article class="chronos-momentum-team ${tone}"><header><h3>${esc(teamName(teamNameValue))}</h3><span>Sem histórico contextual neste recorte</span></header><p class="chronos-momentum-reason">O momento da equipe não pôde ser calculado para esta temporada.</p></article>`;
    }
    const attack = summary.attack_efficiency || {};
    const games = attack.games || [];
    const recentGames = (summary.matches || []).map(match =>
      `<span class="chronos-momentum-opponent">${esc(match.date || 'Data indisponível')} · ${esc(teamName(match.opponent || 'adversário indisponível'))}</span>`
    ).join('');
    const attackGames = games.map(game =>
      `<span class="chronos-momentum-game"><small>${esc((game.date || '').slice(5) || '—')}</small><strong>${pct(game.value)}</strong></span>`
    ).join('');
    return `
      <article class="chronos-momentum-team ${tone}">
        <header class="chronos-momentum-team-head">
          <div><span class="chronos-momentum-team-label">Equipe selecionada</span><h3>${esc(teamName(teamNameValue))}</h3></div>
          <span class="chronos-momentum-window">${num(summary.matches_in_window || 0)} de ${num(summary.window_size || 5)} jogos</span>
        </header>
        <div class="chronos-momentum-phase-grid">
          ${momentumPhaseHtml(summary.so, 'Side-out', 'recebendo saque')}
          ${momentumPhaseHtml(summary.bp, 'Break-point', 'sacando')}
        </div>
        <div class="chronos-momentum-attack">
          <div class="chronos-momentum-attack-head"><div><strong>Eficiência de ataque</strong><span>Match Report · observada sem ajuste por adversário</span></div><b>${pct(attack.observed)}</b></div>
          <p>${attack.attempts == null ? '— tentativas' : `${num(attack.attempts)} tentativas`} · ${num(attack.covered_matches || 0)} jogos cobertos na janela</p>
          <div class="chronos-momentum-games">${attackGames || '<span class="chronos-momentum-empty">Sem tentativas de ataque disponíveis na janela.</span>'}</div>
        </div>
        <div class="chronos-momentum-opponents"><small>Janela recente</small><div>${recentGames || '<span class="chronos-momentum-empty">Sem jogos cobertos.</span>'}</div></div>
      </article>
    `;
  };
  const momentumPanelHtml = `
    <section class="chronos-card chronos-momentum-card" aria-labelledby="chronos-momentum-title">
      <div class="chronos-section-head">
        <div><span class="chronos-momentum-kicker">Contexto experimental · últimos cinco jogos</span><h2 id="chronos-momentum-title">Momento da equipe</h2><span class="chronos-team-sub">Side-out e break-point comparados ao esperado pré-jogo; eficiência de ataque observada em separado.</span></div>
        <span class="chronos-momentum-badge">Não altera as probabilidades</span>
      </div>
      <div class="chronos-momentum-teams">${momentumTeamHtml(selA, 'team-a')}${momentumTeamHtml(selB, 'team-b') || (!selB ? '<div class="chronos-inline-empty"><strong>Selecione uma segunda equipe</strong><span>O momento aparece para as equipes escolhidas neste recorte.</span></div>' : '')}</div>
      <p class="chronos-momentum-footnote">SO/BP usam rallies reconstruídos e expectativas calculadas só com jogos anteriores à partida. As diferenças ajustadas aparecem apenas com ao menos três jogos cobertos e 50 rallies por fase. O painel é descritivo e não entra no simulador nem nas previsões Chronos-2 ou L2.</p>
    </section>
  `;

  const teamNames = new Set(pool.map(team => team.team));
  const allCohortUpcoming = (cf.upcoming_matchups || [])
    .filter(match => chronosCohortKey(match.cohort) === selectedCohortKey
      && teamNames.has(match.home_team) && teamNames.has(match.away_team))
    .sort((a, b) => `${a.match_date || ''} ${a.match_time || ''}`.localeCompare(`${b.match_date || ''} ${b.match_time || ''}`));
  const calTeamFilter = sortedNames.some(team => team.team === state.chronosCalendarTeam)
    ? state.chronosCalendarTeam
    : '';
  state.chronosCalendarTeam = calTeamFilter;
  const filteredUpcoming = allCohortUpcoming.filter(match =>
    !calTeamFilter || match.home_team === calTeamFilter || match.away_team === calTeamFilter
  );
  const showAllUpcoming = Boolean(state.chronosShowAllUpcoming);
  const visibleUpcoming = showAllUpcoming ? filteredUpcoming : filteredUpcoming.slice(0, 12);

  const trendMetrics = Object.entries(CHRONOS_KPI_LABELS).filter(([metric]) =>
    [objA, objB].every(team => Array.isArray(team?.forecasts?.[metric])
      && team.forecasts[metric].some(forecast => Number.isFinite(forecast.q50)))
  );
  const availableTrendMetrics = new Set(trendMetrics.map(([metric]) => metric));
  const trendMetric = availableTrendMetrics.has(state.chronosTrendMetric)
    ? state.chronosTrendMetric
    : availableTrendMetrics.has('eff') ? 'eff' : trendMetrics[0]?.[0] || '';
  state.chronosTrendMetric = trendMetric;
  const trendMetricOptionsHtml = trendMetrics.map(([metric, label]) =>
    `<option value="${metric}" ${metric === trendMetric ? 'selected' : ''}>${esc(label)}</option>`
  ).join('');
  const horizon = Math.max(1, Number(cf.horizon) || 5);
  const fixtureByTeamStep = new Map();
  allCohortUpcoming.forEach(match => {
    const homeKey = JSON.stringify([match.home_team, Number(match.home_step)]);
    const awayKey = JSON.stringify([match.away_team, Number(match.away_step)]);
    if (!fixtureByTeamStep.has(homeKey)) fixtureByTeamStep.set(homeKey, match);
    if (!fixtureByTeamStep.has(awayKey)) fixtureByTeamStep.set(awayKey, match);
  });
  const trendPointsFor = team => (team?.forecasts?.[trendMetric] || []).map((forecast, index) => {
    const step = Number(forecast.step) || index + 1;
    const match = fixtureByTeamStep.get(JSON.stringify([team.team, step]));
    const isHome = match?.home_team === team.team;
    return {
      step,
      forecast,
      opponent: match ? (isHome ? match.away_team : match.home_team) : '',
      matchDate: match?.match_date || '',
    };
  }).filter(point => ['q10', 'q50', 'q90'].some(key => Number.isFinite(point.forecast?.[key])));
  const trendPointsA = trendPointsFor(objA);
  const trendPointsB = trendPointsFor(objB);
  const trendChart = trendMetric && selA && selB
    && trendPointsA.some(point => Number.isFinite(point.forecast?.q50))
    && trendPointsB.some(point => Number.isFinite(point.forecast?.q50))
    ? chronosTrendChartHtml(trendMetric, trendPointsA, trendPointsB, selA, selB, horizon)
    : '';
  const trendEmptyText = sortedNames.length < 2
    ? 'Selecione outro grupo de competição para comparar equipes.'
    : trendMetrics.length
      ? 'Escolha outro indicador ou aguarde novas previsões deste recorte.'
      : 'Não há um indicador com previsões centrais disponíveis para as duas equipes selecionadas.';
  const cohortLabel = selectedCohort
    ? `${selectedCohort.competition} · ${selectedCohort.gender} · Cat. ${selectedCohort.category || '—'} · ${seasonLabel(selectedCohort.season)}`
    : 'Nenhum recorte disponível';
  const cohortOptionsHtml = cohortOptions.map(option => {
    const group = option.cohort;
    const label = `${group.competition} · ${group.gender} · Cat. ${group.category || '—'} · ${seasonLabel(group.season)}`;
    return `<option value="${esc(option.key)}" ${option.key === selectedCohortKey ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('');
  const teamAOptionsHtml = sortedNames.map(team =>
    `<option value="${esc(team.team)}" ${team.team === selB ? 'disabled' : ''} ${team.team === selA ? 'selected' : ''}>${esc(team.team)}</option>`
  ).join('');
  const teamBOptionsHtml = sortedNames.map(team =>
    `<option value="${esc(team.team)}" ${team.team === selA ? 'disabled' : ''} ${team.team === selB ? 'selected' : ''}>${esc(team.team)}</option>`
  ).join('');

  const trendHtml = `
    <section class="chronos-card chronos-trend-card" aria-labelledby="chronos-trend-title">
      <div class="chronos-trend-heading">
        <div>
          <span class="chronos-trend-kicker">Projeção por horizonte</span>
          <h2 id="chronos-trend-title">Trajetória prevista</h2>
          <p>Compare o valor central e o intervalo estimado para cada equipe nos próximos jogos.</p>
        </div>
        <label class="chronos-trend-metric-control" for="chronos-trend-metric">
          <span>Indicador</span>
          <select id="chronos-trend-metric" class="chronos-select" ${trendMetrics.length ? '' : 'disabled'}>
            ${trendMetricOptionsHtml || '<option value="">Sem indicadores</option>'}
          </select>
        </label>
      </div>
      <div class="chronos-trend-team-controls">
        <label class="chronos-select-group" for="chronos-team-a">
          <span>Equipe A</span>
          <select id="chronos-team-a" class="chronos-select" ${sortedNames.length ? '' : 'disabled'}>${teamAOptionsHtml}</select>
        </label>
        <span class="chronos-vs-pill" aria-hidden="true">VS</span>
        <label class="chronos-select-group" for="chronos-team-b">
          <span>Equipe B</span>
          <select id="chronos-team-b" class="chronos-select" ${sortedNames.length < 2 ? 'disabled' : ''}>${teamBOptionsHtml}</select>
        </label>
      </div>
      <div class="chronos-trend-legend" aria-label="Legenda do gráfico">
        <span class="chronos-trend-legend-item"><i class="chronos-trend-swatch team-a"></i><strong>${esc(selA || 'Equipe A')}</strong></span>
        <span class="chronos-trend-legend-item"><i class="chronos-trend-swatch team-b"></i><strong>${esc(selB || 'Equipe B')}</strong></span>
        <span class="chronos-trend-legend-note"><i class="chronos-trend-band-key"></i> Faixa q10–q90 · linha q50</span>
      </div>
      <div class="chronos-trend-plot">
        ${trendChart || `<div class="chronos-inline-empty"><strong>${sortedNames.length < 2 ? 'Este recorte precisa de duas equipes' : 'Sem comparação disponível para este indicador'}</strong><span>${trendEmptyText}</span></div>`}
      </div>
      <p class="chronos-trend-description">Os pontos mostram a estimativa para cada jogo futuro. Passe o cursor ou use o foco do teclado sobre um ponto para ver adversário, data e faixa prevista.</p>
    </section>
  `;

  const upcomingHtml = `
    <section class="chronos-card chronos-calendar-card">
      <div class="chronos-section-head">
        <div>
          <h2>Calendário e previsões</h2>
          <span class="chronos-team-sub">Partidas e probabilidades do mesmo recorte escolhido acima.</span>
        </div>
      </div>

      <div class="chronos-fixtures-head">
        <div>
          <h3>Próximos jogos <span>(${allCohortUpcoming.length})</span></h3>
          <p>Probabilidade estimada para cada lado do confronto.</p>
        </div>
        <label class="chronos-calendar-filter" for="chronos-calendar-team">
          <span>Filtrar calendário</span>
          <select id="chronos-calendar-team" class="chronos-select" aria-label="Filtrar calendário por equipe">
            <option value="">Todas as equipes (${allCohortUpcoming.length})</option>
            ${sortedNames.map(t => `<option value="${esc(t.team)}" ${t.team === calTeamFilter ? 'selected' : ''}>${esc(t.team)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="chronos-fixtures" id="chronos-fixtures" aria-live="polite">
        ${visibleUpcoming.length ? visibleUpcoming.map(u => {
          const pHome = Number(u.probabilities?.[u.home_team] ?? 50);
          const pAway = Number(u.probabilities?.[u.away_team] ?? 50);
          const homePct = Number.isFinite(pHome) ? Math.max(0, Math.min(100, pHome)) : 50;
          const awayPct = Number.isFinite(pAway) ? Math.max(0, Math.min(100, pAway)) : 50;
          const homeStep = Math.max(1, Number(u.home_step) || 1);
          const awayStep = Math.max(1, Number(u.away_step) || 1);
          const horizonText = homeStep === awayStep
            ? `Previsão do jogo +${homeStep} das duas equipes`
            : `Horizonte: mandante +${homeStep} · visitante +${awayStep}`;
          const kpiChips = ['so', 'bp', 'eff', 'kill'].map(k => {
            const pair = u.expected_kpis?.[k];
            if (!pair || (pair.home == null && pair.away == null)) return '';
            const hStr = pair.home != null && Number.isFinite(Number(pair.home)) ? `${Number(pair.home).toFixed(1)}%` : '—';
            const aStr = pair.away != null && Number.isFinite(Number(pair.away)) ? `${Number(pair.away).toFixed(1)}%` : '—';
            return `<span class="chronos-fixture-kpi"><strong>${k.toUpperCase()}</strong><span>${hStr} <i>×</i> ${aStr}</span></span>`;
          }).filter(Boolean).join('');
          return `
          <article class="chronos-fixture">
            <div class="chronos-fixture-date">
              <strong>${esc(chronosShortDate(u.match_date))}</strong>
              <span>${esc(u.match_time || 'Horário a definir')}</span>
            </div>
            <div class="chronos-fixture-main">
              <div class="chronos-fixture-teams">
                <div class="chronos-fixture-team">
                  <span class="chronos-fixture-team-name">${esc(u.home_team)}</span>
                  <span class="chronos-fixture-prob">${homePct.toFixed(1)}%</span>
                  <small>Mandante</small>
                </div>
                <div class="chronos-fixture-team">
                  <span class="chronos-fixture-team-name">${esc(u.away_team)}</span>
                  <span class="chronos-fixture-prob">${awayPct.toFixed(1)}%</span>
                  <small>Visitante</small>
                </div>
              </div>
              <div class="chronos-fixture-prob-track" role="img" aria-label="Probabilidade prevista: ${esc(u.home_team)} ${homePct.toFixed(1)}% contra ${esc(u.away_team)} ${awayPct.toFixed(1)}%">
                <span class="chronos-fixture-prob-home" style="width:${homePct.toFixed(1)}%;"></span>
                <span class="chronos-fixture-prob-away" style="width:${(100 - homePct).toFixed(1)}%;"></span>
              </div>
              <span class="chronos-fixture-horizon">${horizonText}</span>
            </div>
            <div class="chronos-fixture-actions">
              ${kpiChips ? `<details class="chronos-fixture-details"><summary>KPIs</summary><div class="chronos-fixture-kpis">${kpiChips}</div></details>` : ''}
              <button type="button" class="btn-chip chronos-fixture-sim" data-chronos-sim-home="${esc(u.home_team)}" data-chronos-sim-away="${esc(u.away_team)}">Simular</button>
            </div>
          </article>`;
        }).join('') : `<div class="chronos-inline-empty"><strong>${allCohortUpcoming.length ? 'Nenhum jogo para este filtro' : 'Sem jogos futuros neste recorte'}</strong><span>${allCohortUpcoming.length ? 'Escolha outra equipe para ver a agenda.' : 'As partidas previstas aparecem aqui quando houver calendário disponível.'}</span></div>`}
        ${filteredUpcoming.length > 12 ? `
          <div class="chronos-fixtures-more">
            <button type="button" id="chronos-toggle-upcoming" class="btn-chip">${showAllUpcoming ? 'Mostrar só os próximos 12' : `Ver os ${filteredUpcoming.length} jogos`}</button>
          </div>
        ` : ''}
      </div>
    </section>
  `;


  const sortOptionsHtml = [
    ...Object.entries(CHRONOS_KPI_LABELS).map(([k, lbl]) =>
      `<option value="${k}" ${sortBy === k ? 'selected' : ''}>Ordenar por ${esc(lbl)}</option>`
    ),
    `<option value="name" ${sortBy === 'name' ? 'selected' : ''}>Ordenar A–Z</option>`
  ].join('');

  return `
    <div class="chronos-page">
      <section class="chronos-hero">
        <div class="chronos-hero-top">
          <span class="chronos-badge"><span class="chronos-badge-dot"></span> ${esc(cf.model_id || 'amazon/chronos-2')} · Execução Local</span>
          <span class="source-tag experimental">${esc(cf.metric_class || 'EXPERIMENTAL')}</span>
        </div>
        <h1>Previsões por equipe</h1>
        <p>Compare trajetórias futuras dentro de uma única competição, gênero, categoria e temporada. As projeções são experimentais e não representam resultados confirmados.</p>
        <label class="chronos-cohort-control" for="chronos-cohort">
          <span>Recorte da competição</span>
          <select id="chronos-cohort" class="chronos-select" ${cohortOptions.length ? '' : 'disabled'}>${cohortOptionsHtml}</select>
        </label>
        <div class="chronos-meta-row">
          <span class="chronos-meta-pill">${esc(cohortLabel)}</span>
          <span class="chronos-meta-pill">Equipes neste recorte: ${pool.length}</span>
          <span class="chronos-meta-pill">Agenda futura: ${allCohortUpcoming.length} jogos</span>
          <span class="chronos-meta-pill">Horizonte: ${horizon} jogos</span>
          <span class="chronos-meta-pill">Atualizado: ${esc(chronosFormatDate(cf.generated_at))}</span>
        </div>
      </section>

      ${renderSuperligaStandings((DATA.cohorts || []).find(cohort => chronosCohortKey(cohort) === selectedCohortKey), cf)}
      ${trendHtml}
      ${momentumPanelHtml}
      ${upcomingHtml}

      <section class="chronos-card" id="chronos-simulator-card">
        <div class="chronos-section-head">
          <div>
            <h2>Simulador de Confronto (Próximo Jogo)</h2>
            <span class="chronos-team-sub">Usa as equipes selecionadas no gráfico acima.</span>
          </div>
          <div class="chronos-toolbar">
            <select id="chronos-metric-group" class="chronos-select" aria-label="Selecionar variáveis exibidas">
              ${Object.entries(CHRONOS_METRIC_GROUPS).map(([gk, gv]) => `<option value="${gk}" ${gk === groupKey ? 'selected' : ''}>${esc(gv.label)}</option>`).join('')}
            </select>
          </div>
        </div>
        ${canSimulate ? `<div class="chronos-prob-box">
          <div class="chronos-prob-labels">
            <div class="chronos-prob-team">
              <span class="chronos-prob-name">${esc(selA)}</span>
              <span class="chronos-prob-pct chronos-team-a-color">${pctA}%</span>
            </div>
            <div class="chronos-prob-team right">
              <span class="chronos-prob-name">${esc(selB)}</span>
              <span class="chronos-prob-pct chronos-team-b-color">${pctB}%</span>
            </div>
          </div>
          <div class="chronos-prob-track" role="img" aria-label="Probabilidade prevista: ${esc(selA)} ${pctA}% contra ${esc(selB)} ${pctB}%">
            <div class="chronos-prob-fill-a" style="width:${pctA}%;"></div>
          </div>
          <div class="chronos-prob-sub">
            <span>Favorito Chronos-2: <strong>${esc(fav)}</strong></span>
            <span>${esc(baselineText)}</span>
          </div>
        </div>` : `<div class="chronos-inline-empty"><strong>Selecione duas equipes com previsão disponível</strong><span>A simulação só compara equipes do recorte atual.</span></div>`}

        <div class="chronos-edge-grid">
          ${edgeCardsHtml || '<div class="chronos-inline-empty"><strong>Sem indicadores comparáveis</strong><span>Não há valores centrais disponíveis para as duas equipes neste grupo.</span></div>'}
        </div>
      </section>

      <section class="chronos-card">
        <div class="chronos-section-head">
          <div><h2>Previsões por equipe</h2><span class="chronos-team-sub">Valor central e faixa estimada para os três próximos jogos.</span></div>
          <div class="chronos-toolbar">
            <input id="chronos-search" class="chronos-input" type="search" placeholder="Filtrar equipe..." value="${esc(state.chronosQuery || '')}">
            <select id="chronos-sort" class="chronos-select">
              ${sortOptionsHtml}
            </select>
          </div>
        </div>
        <div class="chronos-teams-grid">
          ${teamCardsHtml || '<div class="chronos-inline-empty"><strong>Nenhuma equipe neste filtro</strong><span>Revise a busca ou escolha outro recorte de competição.</span></div>'}
        </div>
      </section>

      <div class="chronos-note">
        <strong>Nota metodológica:</strong> As faixas exibem o intervalo de 80% (<code>q10</code> a <code>q90</code>) e a mediana (<code>q50</code>) gerados localmente pelo modelo fundacional de séries temporais <strong>Chronos-2</strong> sem mistura entre temporadas. Classificado como <strong>EXPERIMENTAL</strong> para apoio tático; o modelo oficial de referência segue sendo o <code>logistic-l2-v1</code>.
      </div>
    </div>
  `;
}

function render() {
  const c = C();
  if (!c) {
    $('#main').innerHTML = '<h1>Ainda não há dados para este recorte.</h1>';
    return;
  }

  // Quick Filter Chips update
  const chipsRail = $('#quick-filter-chips');
  if (chipsRail) {
    chipsRail.innerHTML = `
      <button type="button" class="chip-btn ${c.competition === 'SUPERLIGA' && c.gender === 'masculino' ? 'active' : ''}" onclick="selectQuickCompetition('SUPERLIGA', 'masculino');">Superliga Masc</button>
      <button type="button" class="chip-btn ${c.competition === 'SUPERLIGA' && c.gender === 'feminino' ? 'active' : ''}" onclick="selectQuickCompetition('SUPERLIGA', 'feminino');">Superliga Fem</button>
      <button type="button" class="chip-btn ${c.competition === 'CBS' && c.gender === 'masculino' ? 'active' : ''}" onclick="selectQuickCompetition('CBS', 'masculino');">CBS Masc</button>
      <button type="button" class="chip-btn ${c.competition === 'CBS' && c.gender === 'feminino' ? 'active' : ''}" onclick="selectQuickCompetition('CBS', 'feminino');">CBS Fem</button>
      <button type="button" class="chip-btn ${c.competition === 'CBI' && c.gender === 'masculino' ? 'active' : ''}" onclick="selectQuickCompetition('CBI', 'masculino');">CBI Masc</button>
      <button type="button" class="chip-btn ${c.competition === 'CBI' && c.gender === 'feminino' ? 'active' : ''}" onclick="selectQuickCompetition('CBI', 'feminino');">CBI Fem</button>
      <button type="button" class="chip-btn more-filters" onclick="openFiltersSheet();">+ Filtros (${esc(seasonLabel(c.season))})</button>
    `;
  }

  // Sync Status Badge update
  const statusBadge = $('#sync-status-badge');
  const statusSub = $('#sync-status-sub');
  if (statusBadge && statusSub) {
    const h = DATA.sync_health || {};
    const count = h.database_match_count ?? (c.matches || []).length;
    const status = effectiveSyncStatus(h);
    const label = $('#sync-status-label');
    const dot = $('#sync-status-dot');
    if (label) label.textContent = ({HEALTHY:'Coleta recente', DEGRADED:'Coleta parcial', STALE:'Coleta atrasada', FAILED:'Falha na coleta', UNKNOWN:'Não confirmado'})[status];
    if (dot) dot.className = `status-dot ${status === 'UNKNOWN' ? 'degraded' : status.toLowerCase()}`;
    statusSub.textContent = `${count} jogos`;
    statusBadge.onclick = openSyncHealthSheet;
  }

  // Active page render
  const main = $('#main');
  if (state.page === 'Início') {
    main.innerHTML = renderHomeFeed();
  } else if (state.page === 'Jogos') {
    main.innerHTML = renderMatchesPage();
  } else if (state.page === 'Times') {
    main.innerHTML = renderTeamsPage();
  } else if (state.page === 'Atletas') {
    main.innerHTML = renderAthletesPage();
  } else if (state.page === 'Análises') {
    main.innerHTML = renderAnalysesPage();
  } else if (state.page === 'Previsões') {
    main.innerHTML = renderPredictionsPage();
  } else if (state.page === 'Confrontos') {
    main.innerHTML = confrontation();
  } else {
    main.innerHTML = renderHomeFeed();
  }

  bindInteractions();
}

// BIND INTERACTIVE ACTIONS
function bindInteractions() {
  document.querySelectorAll('[data-standings-team]').forEach(button => {
    button.onclick = () => { state.standingsFocusId = button.dataset.standingsTeam; render(); };
  });
  // Navigation tabs
  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.onclick = () => navigateTo(btn.dataset.nav);
  });

  // Match links
  document.querySelectorAll('[data-match]').forEach(el => {
    el.onclick = () => {
      navigateTo('Jogos', el.dataset.match);
    };
  });

  // Team links
  document.querySelectorAll('[data-team]').forEach(el => {
    if (el.tagName.toLowerCase() !== 'circle') {
      el.onclick = () => {
        state.team = el.dataset.team;
        navigateTo('Times');
      };
    }
  });

  const picker = $('#team-picker');
  if (picker) picker.onchange = e => { state.team = e.target.value; render(); };
  const analysisPicker = $('#analysis-team-picker');
  if (analysisPicker) analysisPicker.onchange = e => { state.team = e.target.value; render(); };
  const comparisonPicker = $('#analysis-compare-cohort');
  if (comparisonPicker) comparisonPicker.onchange = e => {
    state.compareSeasonId = e.target.value;
    render();
  };
  document.querySelectorAll('[data-analysis-section]').forEach(button => {
    button.onclick = () => {
      state.analysisSection = button.dataset.analysisSection;
      render();
    };
  });
  document.querySelectorAll('[data-analysis-metric]').forEach(button => {
    button.onclick = () => openMetricSheet(button.dataset.analysisMetric);
  });
  document.querySelectorAll('[data-open-athlete]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      state.athleteName = el.dataset.openAthlete;
      state.athleteTeam = el.dataset.athleteTeam;
      state.athleteQuery = '';
      navigateTo('Atletas');
      $('#athlete-profile')?.scrollIntoView({block:'start'});
    };
  });
  document.querySelectorAll('[data-load-lineups]').forEach(el => {
    el.onclick = () => loadTacticalLineups(el.dataset.loadLineups);
  });
  const retryAthletes = $('#retry-athletes');
  if (retryAthletes) retryAthletes.onclick = () => loadAllAthletes();

  // Match filters
  document.querySelectorAll('[data-match-filter]').forEach(btn => {
    btn.onclick = () => {
      state.matchFilter = btn.dataset.matchFilter;
      render();
    };
  });

  // Add to compare (Athletes)
  document.querySelectorAll('[data-add-compare-athlete]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const name = btn.dataset.addCompareAthlete;
      const team = btn.dataset.team;
      CompareManager.add({ id: name, name, team, type: 'athlete' });
    };
  });

  // Add to compare (Teams)
  document.querySelectorAll('[data-add-compare-team]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const team = btn.dataset.addCompareTeam;
      CompareManager.add({ id: team, name: team, team, type: 'team' });
    };
  });

  // Live athlete search
  const athSearch = $('#athlete-live-search');
  if (athSearch) {
    athSearch.oninput = e => {
      state.athleteQuery = e.target.value;
      state.athleteName = null; state.athleteTeam = null;
      const pos = e.target.selectionStart;
      render();
      const cur = $('#athlete-live-search');
      if (cur) { cur.focus(); cur.setSelectionRange(pos, pos); }
    };
  }

  // Open confrontation shortcut
  document.querySelectorAll('[data-open-confronto]').forEach(btn => {
    btn.onclick = () => {
      state.team = btn.dataset.openConfronto;
      state.opponent = btn.dataset.openOpponent;
      state.page = 'Confrontos';
      render();
    };
  });

  // Chronos-2 predictions controls
  const cCohort = $('#chronos-cohort');
  if (cCohort) {
    cCohort.onchange = e => {
      state.chronosCohortId = e.target.value;
      state.chronosTeamA = '';
      state.chronosTeamB = '';
      state.chronosCalendarTeam = '';
      state.chronosQuery = '';
      state.chronosShowAllUpcoming = false;
      render();
    };
  }
  const cTeamA = $('#chronos-team-a');
  if (cTeamA) {
    cTeamA.onchange = e => {
      state.chronosTeamA = e.target.value;
      render();
    };
  }
  const cTeamB = $('#chronos-team-b');
  if (cTeamB) {
    cTeamB.onchange = e => {
      state.chronosTeamB = e.target.value;
      render();
    };
  }
  const cMetricGroup = $('#chronos-metric-group');
  if (cMetricGroup) {
    cMetricGroup.onchange = e => {
      state.chronosMetricGroup = e.target.value;
      render();
    };
  }
  const cTrendMetric = $('#chronos-trend-metric');
  if (cTrendMetric) {
    cTrendMetric.onchange = e => {
      state.chronosTrendMetric = e.target.value;
      render();
    };
  }
  const cCalTeam = $('#chronos-calendar-team');
  if (cCalTeam) {
    cCalTeam.onchange = e => {
      state.chronosCalendarTeam = e.target.value;
      state.chronosShowAllUpcoming = false;
      render();
    };
  }
  const cToggleUp = $('#chronos-toggle-upcoming');
  if (cToggleUp) {
    cToggleUp.onclick = () => {
      state.chronosShowAllUpcoming = !state.chronosShowAllUpcoming;
      render();
    };
  }
  document.querySelectorAll('[data-chronos-sim-home]').forEach(btn => {
    btn.onclick = () => {
      state.chronosTeamA = btn.dataset.chronosSimHome;
      state.chronosTeamB = btn.dataset.chronosSimAway;
      render();
      $('#chronos-simulator-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
  const cSort = $('#chronos-sort');
  if (cSort) {
    cSort.onchange = e => {
      state.chronosSort = e.target.value;
      render();
    };
  }
  const cSearch = $('#chronos-search');
  if (cSearch) {
    cSearch.oninput = e => {
      state.chronosQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const cur = $('#chronos-search');
      if (cur) { cur.focus(); cur.setSelectionRange(pos, pos); }
    };
  }
}

// INITIALIZATION
document.addEventListener('DOMContentLoaded', () => {
  BottomSheet.init();
  CompareManager.init();
  setupGlobalSearch();
  const bootstrapScript = [...document.scripts].find(script => script.src.includes('atlas-bootstrap.js'));
  const forecastJsonUrl = bootstrapScript
    ? new URL('./chronos_forecasts.json', bootstrapScript.src).href
    : new URL('./exports/chronos_forecasts.json', document.baseURI).href;
  const forecastJsUrl = bootstrapScript
    ? new URL('./chronos_forecasts.js', bootstrapScript.src).href
    : new URL('./exports/chronos_forecasts.js', document.baseURI).href;
  if (!DATA.chronos_forecasts && window.__ATLAS_CHRONOS_FORECASTS__) {
    DATA.chronos_forecasts = window.__ATLAS_CHRONOS_FORECASTS__;
  }
  if (!DATA.chronos_forecasts && location.protocol !== 'file:') {
    fetch(forecastJsonUrl)
      .then(r => (r.ok ? r.json() : null))
      .then(cf => {
        if (cf) {
          DATA.chronos_forecasts = cf;
          if (state.page === 'Previsões') render();
        }
      })
      .catch(() => {});
  } else if (!DATA.chronos_forecasts && location.protocol === 'file:') {
    const forecastScript = document.createElement('script');
    forecastScript.src = forecastJsUrl;
    forecastScript.onload = () => {
      if (!window.__ATLAS_CHRONOS_FORECASTS__) return;
      DATA.chronos_forecasts = window.__ATLAS_CHRONOS_FORECASTS__;
      if (state.page === 'Previsões') render();
    };
    document.head.appendChild(forecastScript);
  }
  render();
});
