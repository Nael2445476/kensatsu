// =====================================================================
// app.js — Kensatsu de Sunagakure (espace agent)
// =====================================================================

// Fallback si SESSION_KEY n'a pas été défini dans common.js
const APP_SESSION_KEY = typeof SESSION_KEY !== 'undefined' ? SESSION_KEY : 'kensatsu_persistent_session';

let currentUser = null;
let clockInterval = null;
let articlesCache = [];
let selectedNinjaKey = null;
let selectedNinjaNom = null;

async function logActivite(actionType, description) {
  if (!currentUser || !currentUser.id) return;
  try {
    await supaPost('activite_logs', {
      agent_id: currentUser.id,
      action_type: actionType,
      description: description
    }, true);
  } catch (e) {
    console.error("Erreur lors de l'enregistrement du log d'activité :", e);
  }
}

function openCasier(charKey, nom, metaText) {
  selectedNinjaKey = charKey;
  selectedNinjaNom = nom;
  const nomEl = document.getElementById('casier-nom');
  const metaEl = document.getElementById('casier-meta');
  const overlayEl = document.getElementById('casier-modal-overlay');
  
  if (nomEl) nomEl.textContent = `Casier de ${nom}`;
  if (metaEl) metaEl.textContent = metaText || '';
  if (overlayEl) overlayEl.classList.remove('hidden');
  
  if (typeof loadCasierPhoto === 'function') loadCasierPhoto(charKey);
  if (typeof loadInfractionsCasier === 'function') loadInfractionsCasier(charKey);
}

const ZENKAI_API = 'https://db.builtbyloris.dev';

const RANK_ORDER = [
  'apprentis_genin', 'genin', 'genin confirme', 'chunin', 'chunin confirme',
  'tk-jonin', 'jonin', 'cmd', 'kage'
];
const RANK_LABELS = {
  'apprentis_genin': 'Apprentis genin', 'genin': 'Genin', 'genin confirme': 'Genin confirme',
  'chunin': 'Chunin', 'chunin confirme': 'Konin', 'tk-jonin': 'Tokubetsu-jonin',
  'jonin': 'Jonin', 'cmd': 'Commandant-jonin', 'kage': 'Kazekage'
};
function rankLabel(v) { return RANK_LABELS[v] || v || 'rang inconnu'; }

const AGENT_ROLE_LABELS = {
  gardien_provisoire: 'Gardien provisoire',
  gardien_confirme: 'Gardien confirmé',
  sergent: 'Sergent',
  lieutenant: 'Lieutenant',
  capitaine: 'Capitaine',
  commandant: 'Commandant',
  co_gerant: 'Co-gérant',
  gerant: 'Gérant'
};
const ADMIN_ROLES = ['co_gerant', 'gerant'];

function hasSpecialisation(spec) {
  return !!(currentUser && Array.isArray(currentUser.specialisations) && currentUser.specialisations.includes(spec));
}

let currentPermissions = null;
const PERMISSION_DEFAULTS = {
  emettre_amende: true,
  marquer_paye: true,
  supprimer_infraction: false,
  acces_dossiers: false,
  acces_gerance: false,
  gerer_agents: false
};

async function loadPermissions() {
  if (!currentUser) return;
  if (currentUser.role === 'gerant') { currentPermissions = null; return; }
  try {
    const rows = await supaGet('permissions', `role=eq.${currentUser.role}`);
    if (rows.length === 0) throw new Error('table permissions vide/absente');
    const map = { ...PERMISSION_DEFAULTS };
    rows.forEach(r => { map[r.action] = r.allowed; });
    currentPermissions = map;
  } catch (e) {
    const fallback = { ...PERMISSION_DEFAULTS };
    if (ADMIN_ROLES.includes(currentUser.role)) {
      fallback.supprimer_infraction = true;
      fallback.acces_gerance = true;
      fallback.gerer_agents = true;
    }
    currentPermissions = fallback;
  }
}

async function loadArticlesCache() {
  try {
    articlesCache = await supaGet('articles_code_penal', 'select=*&order=ordre.asc');
  } catch (e) { console.error(e); }
}

function can(action) {
  if (currentUser && currentUser.role === 'gerant') return true;
  return !!(currentPermissions && currentPermissions[action]);
}

const loginThrottle = typeof makeLoginThrottle === 'function' 
  ? makeLoginThrottle('kensatsu_login_throttle') 
  : { isLocked: () => false, remainingSeconds: () => 0, registerFailure: () => {}, registerSuccess: () => {} };

function isServiceOpen() {
  const now = new Date();
  const totalMin = now.getHours() * 60 + now.getMinutes();
  return totalMin >= 1110 || totalMin < 180;
}

function updateClock() {
  const clockEl = document.getElementById('clock');
  if (clockEl) {
    clockEl.textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  const open = isServiceOpen();
  const statusCard = document.getElementById('server-status');
  if (!statusCard) return;
  const indicator = statusCard.querySelector('.status-indicator');
  const text = statusCard.querySelector('span:last-child');

  if (open) {
    if (indicator) indicator.className = 'status-indicator online';
    if (text) text.textContent = 'La kensatsu est ouverte — Service actif';
  } else {
    if (indicator) indicator.className = 'status-indicator offline';
    if (text) text.textContent = 'Le village est endormi — Hors horaires de service';
  }

  const btnService = document.getElementById('btn-service');
  if (btnService) {
    if (open && currentUser) {
      btnService.disabled = false;
    } else {
      if (!enPoste) btnService.disabled = true;
      if (enPoste && !open) quitterPoste();
    }
  }
}

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.tab;
    document.getElementById('login-form').classList.toggle('hidden', target !== 'login');
    document.getElementById('register-form').classList.toggle('hidden', target !== 'register');
  });
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const nom = document.getElementById('reg-nom').value.trim();
  const prenom = document.getElementById('reg-prenom').value.trim();
  const sceau = document.getElementById('reg-sceau').value;
  const sceau2 = document.getElementById('reg-sceau2').value;
  const errEl = document.getElementById('reg-error');
  const sucEl = document.getElementById('reg-success');
  errEl.textContent = '';
  sucEl.textContent = '';

  if (!nom || !prenom) { errEl.textContent = 'Merci de renseigner ton nom et ton prénom.'; return; }
  if (sceau !== sceau2) { errEl.textContent = 'Les sceaux ne correspondent pas.'; return; }
  if (sceau.length < 6) { errEl.textContent = 'Le sceau doit contenir au moins 6 caractères.'; return; }

  submitBtn.disabled = true;
  try {
    const existing = await supaGet('agents', `nom=eq.${encodeURIComponent(nom)}&prenom=eq.${encodeURIComponent(prenom)}&select=id`);
    if (existing.length > 0) { errEl.textContent = 'Cet agent est déjà enregistré.'; return; }

    const hashed = await hashSceau(sceau);
    await supaPost('agents', { nom, prenom, sceau: hashed, role: 'gardien_provisoire' }, true);
    sucEl.textContent = 'Enregistrement réussi ! Vous pouvez maintenant vous identifier.';
    document.getElementById('register-form').reset();
  } catch (err) {
    errEl.textContent = 'Erreur de connexion au registre. Réessaie dans un instant.';
    console.error(err);
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const errEl = document.getElementById('login-error');
  errEl.textContent = '';

  if (loginThrottle.isLocked()) {
    errEl.textContent = `Trop de tentatives. Réessaie dans ${loginThrottle.remainingSeconds()} s.`;
    return;
  }

  const nom = document.getElementById('login-nom').value.trim();
  const prenom = document.getElementById('login-prenom').value.trim();
  const sceau = document.getElementById('login-sceau').value;

  submitBtn.disabled = true;
  try {
    const hashed = await hashSceau(sceau);
    const users = await supaRpc('verifier_sceau_agent', { p_nom: nom, p_prenom: prenom, p_sceau_hash: hashed });
    if (users.length === 0) {
      loginThrottle.registerFailure();
      errEl.textContent = 'Identité ou sceau incorrect.';
      return;
    }
    if (users[0].actif === false) {
      errEl.textContent = 'Ce compte a été désactivé par la gérance.';
      return;
    }

    loginThrottle.registerSuccess();
    currentUser = users[0];
    saveSession(APP_SESSION_KEY, currentUser);
    await logActivite('connexion', 'Connexion au service');
    showDashboard();
  } catch (err) {
    errEl.textContent = 'Erreur de connexion au registre.';
    console.error(err);
  } finally {
    submitBtn.disabled = false;
  }
});

async function showDashboard() {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('dashboard-screen').classList.remove('hidden');
  document.getElementById('user-name').textContent = `${currentUser.prenom} ${currentUser.nom}`;
  const roleBadge = document.getElementById('user-role');
  roleBadge.textContent = AGENT_ROLE_LABELS[currentUser.role] || currentUser.role;
  roleBadge.className = 'role-badge ' + currentUser.role;
  await loadPermissions();
  document.getElementById('gerance-link').style.display = can('acces_gerance') ? 'inline-flex' : 'none';
  document.getElementById('dossiers-nav').style.display = (hasSpecialisation('enquete') || can('acces_dossiers')) ? 'inline-flex' : 'none';
  updateClock();
  clockInterval = setInterval(updateClock, 1000);
  showGroup('service');
  checkExistingPoste();
  loadServiceList();
  loadNinjaFilters();
  await loadArticlesCache();
  if (typeof loadHistorique === 'function') loadHistorique();
}

function showGroup(name) {
  document.querySelectorAll('.group-panel').forEach(p => p.classList.toggle('active', p.dataset.group === name));
  document.querySelectorAll('.snav').forEach(b => b.classList.toggle('active', b.dataset.group === name));
  if (name === 'code-penal' && typeof renderCodePenalTables === 'function') renderCodePenalTables();
  if (name === 'historique' && typeof loadHistorique === 'function') loadHistorique();
  if (name === 'registre') loadRegistreCasiers();
  if (name === 'dossiers' && typeof loadDossiers === 'function') loadDossiers();
  if (name === 'service') loadServiceList();
  if (name === 'plaintes' && typeof loadPlaintes === 'function') loadPlaintes();
}
document.querySelectorAll('.snav').forEach(b => {
  b.addEventListener('click', () => showGroup(b.dataset.group));
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  if (enPoste) await quitterPoste();
  await logActivite('deconnexion', 'Déconnexion du service');
  currentUser = null;
  clearSession(APP_SESSION_KEY);
  clearInterval(clockInterval);
  document.getElementById('dashboard-screen').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
  document.getElementById('login-form').reset();
});

let enPoste = false;
let posteId = null;

function serviceCutoffISO() {
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setHours(3, 0, 0, 0);
  if (now < cutoff) cutoff.setDate(cutoff.getDate() - 1);
  return cutoff.toISOString();
}

async function sweepStaleServices() {
  try {
    const cutoff = serviceCutoffISO();
    await supaPatch('postes', `actif=eq.true&debut=lt.${cutoff}`, { actif: false, fin: cutoff }, true);
  } catch (e) { console.error(e); }
}

async function checkExistingPoste() {
  await sweepStaleServices();
  try {
    const rows = await supaGet('postes', `agent_id=eq.${currentUser.id}&actif=eq.true`);
    if (rows.length > 0) {
      enPoste = true;
      posteId = rows[0].id;
    } else {
      enPoste = false;
      posteId = null;
    }
    updatePosteUI();
  } catch (e) { console.error(e); }
}

function updatePosteUI() {
  const btn = document.getElementById('btn-service');
  const badge = document.getElementById('service-badge');
  if (!btn || !badge) return;
  if (enPoste) {
    btn.textContent = 'Quitter son service';
    btn.classList.add('en-poste');
    badge.textContent = 'En service';
    badge.classList.add('actif');
  } else {
    btn.textContent = 'Prendre son service';
    btn.classList.remove('en-poste');
    badge.textContent = 'Hors service';
    badge.classList.remove('actif');
  }
}

document.getElementById('btn-service').addEventListener('click', async (e) => {
  e.target.disabled = true;
  try {
    if (enPoste) await quitterPoste();
    else await prendrePoste();
  } finally {
    updateClock();
  }
});

async function prendrePoste() {
  if (!isServiceOpen()) return;
  try {
    const result = await supaPost('postes', { agent_id: currentUser.id, debut: new Date().toISOString(), actif: true });
    posteId = result[0].id;
    enPoste = true;
    updatePosteUI();
    loadServiceList();
    await logActivite('service', 'Prise de service');
  } catch (e) { console.error(e); }
}

async function quitterPoste() {
  if (!posteId) return;
  try {
    await supaPatch('postes', `id=eq.${posteId}`, { actif: false, fin: new Date().toISOString() }, true);
    enPoste = false;
    posteId = null;
    updatePosteUI();
    loadServiceList();
    await logActivite('service', 'Fin de service');
  } catch (e) { console.error(e); }
}

async function loadServiceList() {
  const ul = document.getElementById('service-list');
  if (!ul) return;
  ul.innerHTML = '<li class="list-empty">Chargement...</li>';
  await sweepStaleServices();
  try {
    const rows = await supaGet('postes', 'actif=eq.true&select=id,debut,agents!postes_agent_id_fkey(nom,prenom)&order=debut.asc');
    ul.innerHTML = '';
    if (rows.length === 0) {
      ul.innerHTML = '<li class="list-empty">Aucun agent en service actuellement</li>';
      return;
    }
    rows.forEach(p => {
      const li = document.createElement('li');
      const heure = new Date(p.debut).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const nom = p.agents ? `${p.agents.prenom} ${p.agents.nom}` : 'agent supprimé';
      li.textContent = `${nom} — en service depuis ${heure}`;
      ul.appendChild(li);
    });
  } catch (e) {
    console.error(e);
    ul.innerHTML = '<li class="list-empty">Erreur de chargement</li>';
  }
}

// Restauration de session persistante
(async function restoreSession() {
  const saved = loadSession(APP_SESSION_KEY);
  if (saved) {
    try {
      const check = await supaGet('agents', `id=eq.${saved.id}&select=id,actif,role,specialisations,prenom,nom`);
      if (check.length > 0 && check[0].actif !== false) {
        currentUser = { ...saved, ...check[0] };
        showDashboard();
      } else {
        clearSession(APP_SESSION_KEY);
      }
    } catch (e) {
      currentUser = saved;
      showDashboard();
    }
  }
})();

let ninjaSearchTimer = null;
let browseChars = [];
let browsePage = 0;
let browsePages = 1;
let browseTotal = 0;
let browseLoading = false;
let browseSeq = 0;

async function loadNinjaFilters() {
  try {
    const res = await fetch(`${ZENKAI_API}/api/filters`);
    if (!res.ok) throw new Error('Réponse API invalide');
    const body = await res.json();
    const d = body.data || {};
    const rankSel = document.getElementById('filter-rank');
    const divSel = document.getElementById('filter-division');
    if (!rankSel || !divSel) return;
    const counts = {};
    (d.ranks || []).forEach(r => { counts[r.value] = r.count; });
    const known = RANK_ORDER.filter(v => counts[v] != null);
    const extras = (d.ranks || []).map(r => r.value).filter(v => RANK_ORDER.indexOf(v) === -1);
    known.concat(extras).forEach(v => {
      rankSel.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(v)}">${escapeHtml(rankLabel(v))} (${counts[v]})</option>`);
    });
    (d.divisions || []).forEach(v => {
      divSel.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(v.value)}">${escapeHtml(v.value)} (${v.count})</option>`);
    });
  } catch (e) { console.error('Filtres Zenkai indisponibles:', e); }
}

async function loadBrowsePage(reset) {
  if (!reset) {
    if (browseLoading) return;
    if (browsePage > 0 && browsePage >= browsePages) return;
  }
  if (reset) { browseChars = []; browsePage = 0; browsePages = 1; browseTotal = 0; }
  const seq = ++browseSeq;
  browseLoading = true;
  try {
    const searchInput = document.getElementById('ninja-search');
    const rankSelect = document.getElementById('filter-rank');
    const divSelect = document.getElementById('filter-division');
    const q = searchInput ? searchInput.value.trim() : '';
    const rank = rankSelect ? rankSelect.value : '';
    const division = divSelect ? divSelect.value : '';
    let url = `${ZENKAI_API}/api/characters?sort=name&order=asc&limit=50&page=${browsePage + 1}`;
    if (q.length >= 2) url += `&search=${encodeURIComponent(q)}`;
    if (rank) url += `&rank=${encodeURIComponent(rank)}`;
    if (division) url += `&division=${encodeURIComponent(division)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Réponse API invalide');
    const body = await res.json();
    if (seq !== browseSeq) return;
    browsePage = body.page;
    browsePages = body.pages;
    browseTotal = body.total;
    browseChars = browseChars.concat(body.data || []);
    renderNinjaResults(browseChars, true);
  } catch (e) {
    if (seq !== browseSeq) return;
    console.error(e);
    const resultsEl = document.getElementById('ninja-results');
    if (resultsEl) resultsEl.innerHTML = '<li class="search-result-empty">API Zenkai injoignable</li>';
  } finally {
    if (seq === browseSeq) browseLoading = false;
  }
}

document.querySelectorAll('.snav[data-group="casiers"]').forEach(btn => {
  btn.addEventListener('click', () => {
    if (browsePage === 0 && browseChars.length === 0) loadBrowsePage(true);
  });
});

const ninjaSearchEl = document.getElementById('ninja-search');
if (ninjaSearchEl) {
  ninjaSearchEl.addEventListener('input', () => {
    clearTimeout(ninjaSearchTimer);
    ninjaSearchTimer = setTimeout(() => loadBrowsePage(true), 300);
  });
}
const filterRankEl = document.getElementById('filter-rank');
if (filterRankEl) filterRankEl.addEventListener('change', () => loadBrowsePage(true));
const filterDivEl = document.getElementById('filter-division');
if (filterDivEl) filterDivEl.addEventListener('change', () => loadBrowsePage(true));

function renderNinjaResults(chars, isBrowse) {
  const ul = document.getElementById('ninja-results');
  if (!ul) return;
  ul.innerHTML = '';
  if (chars.length === 0) {
    ul.innerHTML = '<li class="search-result-empty">Aucun ninja trouvé</li>';
    return;
  }
  chars.forEach(c => {
    const d = (c.divisions && c.divisions[0]) || null;
    const meta = `${rankLabel(c.rank)}${d ? ' · ' + d.type + (d.grade ? ' (' + d.grade + ')' : '') : ''}`;
    const li = document.createElement('li');
    li.className = 'search-result';
    li.innerHTML = `<strong>${escapeHtml(c.name)}</strong> <span class="infraction-meta">${escapeHtml(meta)}</span>`;
    li.addEventListener('click', () => openCasier(c.charKey, c.name, meta));
    ul.appendChild(li);
  });
  if (isBrowse && browsePage < browsePages) {
    const li = document.createElement('li');
    li.className = 'search-result search-load-more';
    li.textContent = 'Charger plus (' + (browseTotal - browseChars.length) + ' ninjas restants)';
    li.addEventListener('click', () => loadBrowsePage());
    ul.appendChild(li);
  }
}

let registreCache = null;

const regSearchEl = document.getElementById('registre-search');
if (regSearchEl) regSearchEl.addEventListener('input', () => renderRegistre());
const regStatutEl = document.getElementById('registre-statut');
if (regStatutEl) regStatutEl.addEventListener('change', () => renderRegistre());
const regTriEl = document.getElementById('registre-tri');
if (regTriEl) regTriEl.addEventListener('change', () => renderRegistre());

async function loadRegistreCasiers() {
  const ul = document.getElementById('registre-list');
  if (!ul) return;
  ul.innerHTML = '<li class="list-empty">Chargement...</li>';
  try {
    const rows = await supaGet('infractions', 'select=ninja_char_key,ninja_nom,montant,paye,created_at&order=created_at.desc&limit=1000');
    const map = {};
    rows.forEach(r => {
      if (!map[r.ninja_char_key]) map[r.ninja_char_key] = { nom: r.ninja_nom, count: 0, impaye: 0, totalPaye: true, derniere: r.created_at };
      map[r.ninja_char_key].count += 1;
      if (!r.paye) { map[r.ninja_char_key].impaye += r.montant; map[r.ninja_char_key].totalPaye = false; }
    });
    registreCache = Object.entries(map).map(([key, info]) => ({ key, ...info }));
    renderRegistre();
  } catch (e) {
    console.error(e);
    ul.innerHTML = '<li class="list-empty">Erreur de chargement du registre</li>';
  }
}

function renderRegistre() {
  const ul = document.getElementById('registre-list');
  if (!ul || !registreCache) return;
  const searchEl = document.getElementById('registre-search');
  const statutEl = document.getElementById('registre-statut');
  const triEl = document.getElementById('registre-tri');

  const search = searchEl ? searchEl.value.trim().toLowerCase() : '';
  const statut = statutEl ? statutEl.value : '';
  const tri = triEl ? triEl.value : '';

  let list = registreCache.slice();
  if (search) list = list.filter(info => info.nom.toLowerCase().includes(search));
  if (statut === 'impaye') list = list.filter(info => info.impaye > 0);
  if (statut === 'paye') list = list.filter(info => info.totalPaye);

  if (tri === 'montant') list.sort((a, b) => b.impaye - a.impaye);
  else if (tri === 'count') list.sort((a, b) => b.count - a.count);
  else list.sort((a, b) => new Date(b.derniere) - new Date(a.derniere));

  ul.innerHTML = '';
  if (list.length === 0) {
    ul.innerHTML = '<li class="list-empty">Aucun casier ne correspond à ces filtres</li>';
    return;
  }
  list.forEach(info => {
    const li = document.createElement('li');
    const date = new Date(info.derniere).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    li.className = 'search-result';
    
    li.innerHTML = `
      <div>
        <strong>Casier de ${escapeHtml(info.nom)}</strong>
        <span class="infraction-meta" style="display:block; margin-top:2px;">
          ${info.count} infraction${info.count > 1 ? 's' : ''} · dernière le ${date}
          ${info.impaye > 0 ? ' · <span class="tag tag-impaye">' + formatRyos(info.impaye) + ' impayé</span>' : ' · <span class="tag tag-paye">Tout payé</span>'}
        </span>
      </div>
    `;
    
    li.addEventListener('click', () => openCasier(info.key, info.nom, `${info.count} infraction${info.count > 1 ? 's' : ''} au casier`));
    ul.appendChild(li);
  });
}

// Fermeture de la modale Casier
const casierCloseBtn = document.getElementById('casier-modal-close');
if (casierCloseBtn) {
  casierCloseBtn.addEventListener('click', () => {
    document.getElementById('casier-modal-overlay')?.classList.add('hidden');
  });
}

if (typeof initThemeToggle === 'function') initThemeToggle();
