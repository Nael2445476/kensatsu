// =====================================================================
// app.js — Kensatsu de Sunagakure (espace agent)
// Dépend de common.js (chargé avant ce fichier).
// =====================================================================

const SESSION_KEY = 'kensatsu_session';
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

// --- Grades des agents de la kensatsu ---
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

// ── Permissions configurables par grade (le gérant a toujours tout,
// ce qui n'est jamais modifiable, même si la table permissions dit
// le contraire ou est absente/inaccessible) ──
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
    // La table n'existe pas encore (migration pas encore exécutée) : on
    // retombe sur l'ancien comportement figé (co-gérant = admin complet).
    console.error('Permissions indisponibles, repli sur les valeurs par défaut du rôle.', e);
    const fallback = { ...PERMISSION_DEFAULTS };
    if (ADMIN_ROLES.includes(currentUser.role)) {
      fallback.supprimer_infraction = true;
      fallback.acces_gerance = true;
      fallback.gerer_agents = true;
    }
    currentPermissions = fallback;
  }
}

function can(action) {
  if (currentUser && currentUser.role === 'gerant') return true;
  return !!(currentPermissions && currentPermissions[action]);
}

let currentUser = null;
let clockInterval = null;
let articlesCache = [];

const loginThrottle = makeLoginThrottle('kensatsu_login_throttle');

// --- Horaires de service (18h30 – 3h, identique à l'hôpital seimei) ---
function isServiceOpen() {
  const now = new Date();
  const totalMin = now.getHours() * 60 + now.getMinutes();
  // 18h30 (1110) à 3h00 (180) — traverse minuit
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

// --- Auth : onglets ---
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.tab;
    document.getElementById('login-form').classList.toggle('hidden', target !== 'login');
    document.getElementById('register-form').classList.toggle('hidden', target !== 'register');
  });
});

// --- Enregistrement ---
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

// --- Connexion ---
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
    saveSession(SESSION_KEY, currentUser);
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
  const geranceLink = document.getElementById('gerance-link');
  if (geranceLink) geranceLink.style.display = can('acces_gerance') ? 'inline-flex' : 'none';
  const dossiersNav = document.getElementById('dossiers-nav');
  if (dossiersNav) dossiersNav.style.display = (hasSpecialisation('enquete') || can('acces_dossiers')) ? 'inline-flex' : 'none';
  updateClock();
  clockInterval = setInterval(updateClock, 1000);
  showGroup('service');
  checkExistingPoste();
  loadServiceList();
  loadNinjaFilters();
  if (typeof loadArticlesCache === 'function') loadArticlesCache();
  if (typeof loadHistorique === 'function') loadHistorique();
}

// --- Navigation sidebar (groupes) ---
function showGroup(name) {
  document.querySelectorAll('.group-panel').forEach(p => p.classList.toggle('active', p.dataset.group === name));
  document.querySelectorAll('.snav').forEach(b => b.classList.toggle('active', b.dataset.group === name));
  if (name === 'code-penal' && typeof renderCodePenalTables === 'function') renderCodePenalTables();
  if (name === 'historique' && typeof loadHistorique === 'function') loadHistorique();
  if (name === 'registre' && typeof loadRegistreCasiers === 'function') loadRegistreCasiers();
  if (name === 'dossiers' && typeof loadDossiers === 'function') loadDossiers();
  if (name === 'service') loadServiceList();
  if (name === 'plaintes' && typeof loadPlaintes === 'function') loadPlaintes();
}
document.querySelectorAll('.snav').forEach(b => {
  b.addEventListener('click', () => showGroup(b.dataset.group));
});

const logoutBtn = document.getElementById('logout-btn');
if (logoutBtn) {
  logoutBtn.addEventListener('click', async () => {
    if (enPoste) await quitterPoste();
    currentUser = null;
    clearSession(SESSION_KEY);
    clearInterval(clockInterval);
    document.getElementById('dashboard-screen').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('login-form').reset();
  });
}

// ── Prise de service ──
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
  if (!currentUser) return;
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

const btnServiceEl = document.getElementById('btn-service');
if (btnServiceEl) {
  btnServiceEl.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      if (enPoste) await quitterPoste();
      else await prendrePoste();
    } finally {
      updateClock();
    }
  });
}

async function prendrePoste() {
  if (!isServiceOpen() || !currentUser) return;
  try {
    const result = await supaPost('postes', { agent_id: currentUser.id, debut: new Date().toISOString(), actif: true });
    posteId = result[0].id;
    enPoste = true;
    updatePosteUI();
    loadServiceList();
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

// ── Plaintes ──
const PLAINTE_STATUT_LABELS = { nouvelle: 'Nouvelle', en_cours: 'En cours', traitee: 'Traitée', classee: 'Classée' };

const plaintesToggle = document.getElementById('plaintes-toggle');
if (plaintesToggle) {
  plaintesToggle.addEventListener('click', () => {
    document.getElementById('plaintes-body').classList.toggle('hidden');
    plaintesToggle.classList.toggle('open');
  });
}

function wireNinjaPicker(inputId, resultsId, onSelect) {
  let timer = null;
  const input = document.getElementById(inputId);
  const results = document.getElementById(resultsId);
  if (!input || !results) return;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { results.classList.add('hidden'); results.innerHTML = ''; return; }
    timer = setTimeout(async () => {
      try {
        const res = await fetch(`${ZENKAI_API}/api/characters?sort=name&order=asc&limit=15&search=${encodeURIComponent(q)}`);
        const body = await res.json();
        const chars = body.data || [];
        results.innerHTML = '';
        if (chars.length === 0) {
          results.innerHTML = '<li class="search-result-empty">Aucun ninja trouvé</li>';
        } else {
          chars.forEach(c => {
            const d = (c.divisions && c.divisions[0]) || null;
            const meta = `${rankLabel(c.rank)}${d ? ' · ' + d.type : ''}`;
            const li = document.createElement('li');
            li.className = 'search-result';
            li.innerHTML = `<strong>${escapeHtml(c.name)}</strong> <span class="infraction-meta">${escapeHtml(meta)}</span>`;
            li.addEventListener('click', () => {
              onSelect(c);
              results.classList.add('hidden');
            });
            results.appendChild(li);
          });
        }
        results.classList.remove('hidden');
      } catch (e) { console.error(e); }
    }, 300);
  });
}

let plaignantSelectionne = null;
let accusesSelectionnes = [];

wireNinjaPicker('plainte-plaignant-search', 'plainte-plaignant-results', (c) => {
  plaignantSelectionne = c;
  const searchInput = document.getElementById('plainte-plaignant-search');
  if (searchInput) searchInput.value = c.name;
  const grade = document.getElementById('plainte-plaignant-grade');
  if (grade) {
    grade.classList.remove('hidden');
    grade.innerHTML = `<div class="ap-row"><span class="ap-label">Grade</span><strong>${escapeHtml(rankLabel(c.rank))}</strong></div>`;
  }
});
wireNinjaPicker('plainte-accuse-search', 'plainte-accuse-results', (c) => {
  if (!accusesSelectionnes.find(a => a.charKey === c.charKey)) {
    accusesSelectionnes.push({ nom: c.name, charKey: c.charKey, grade: rankLabel(c.rank) });
    renderAccusesSelectionnes();
  }
  const accuseSearch = document.getElementById('plainte-accuse-search');
  if (accuseSearch) accuseSearch.value = '';
});

function renderAccusesSelectionnes() {
  const wrap = document.getElementById('plainte-accuses-selected');
  if (!wrap) return;
  wrap.innerHTML = accusesSelectionnes.map((a, i) =>
    `<span class="tag tag-recidive2 plainte-accuse-chip" data-i="${i}" title="Cliquer pour retirer">${escapeHtml(a.nom)} (${escapeHtml(a.grade)}) ✕</span>`
  ).join('');
  wrap.querySelectorAll('.plainte-accuse-chip').forEach(el => {
    el.addEventListener('click', () => {
      accusesSelectionnes.splice(Number(el.dataset.i), 1);
      renderAccusesSelectionnes();
    });
  });
}

let plainteArticlesSelectionnes = [];

const plainteArticlesSearch = document.getElementById('plainte-articles-search');
if (plainteArticlesSearch) {
  plainteArticlesSearch.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    const results = document.getElementById('plainte-articles-results');
    if (!results) return;
    if (!q) { results.classList.add('hidden'); results.innerHTML = ''; return; }
    const matches = articlesCache.filter(a =>
      a.code.toLowerCase().includes(q) || a.libelle.toLowerCase().includes(q)
    ).slice(0, 15);
    results.innerHTML = '';
    if (matches.length === 0) {
      results.innerHTML = '<li class="search-result-empty">Aucun article trouvé</li>';
    } else {
      matches.forEach(a => {
        const li = document.createElement('li');
        li.className = 'search-result';
        li.innerHTML = `<strong>${escapeHtml(a.code)}</strong> — ${escapeHtml(a.libelle)}`;
        li.addEventListener('click', () => {
          if (!plainteArticlesSelectionnes.find(x => x.id === a.id)) {
            plainteArticlesSelectionnes.push(a);
            renderPlainteArticlesSelectionnes();
          }
          plainteArticlesSearch.value = '';
          results.classList.add('hidden');
        });
        results.appendChild(li);
      });
    }
    results.classList.remove('hidden');
  });
}

function renderPlainteArticlesSelectionnes() {
  const wrap = document.getElementById('plainte-articles-selected');
  if (!wrap) return;
  wrap.innerHTML = plainteArticlesSelectionnes.map(a =>
    `<span class="tag tag-recidive1 plainte-article-chip" data-id="${a.id}" title="Cliquer pour retirer">${escapeHtml(a.code)} ✕</span>`
  ).join('');
  wrap.querySelectorAll('.plainte-article-chip').forEach(el => {
    el.addEventListener('click', () => {
      plainteArticlesSelectionnes = plainteArticlesSelectionnes.filter(a => a.id !== el.dataset.id);
      renderPlainteArticlesSelectionnes();
    });
  });
}

let plaintePhotoDataUrl = null;

const plaintePhotoWrap = document.getElementById('plainte-photo-wrap');
if (plaintePhotoWrap) {
  plaintePhotoWrap.addEventListener('click', () => {
    const fileInput = document.getElementById('photo-file-input');
    if (fileInput) fileInput.click();
  });
}

function resetPlainteForm() {
  const plainteForm = document.getElementById('plainte-form');
  if (plainteForm) plainteForm.reset();
  plaignantSelectionne = null;
  accusesSelectionnes = [];
  plainteArticlesSelectionnes = [];
  plaintePhotoDataUrl = null;
  const plaignantGrade = document.getElementById('plainte-plaignant-grade');
  if (plaignantGrade) plaignantGrade.classList.add('hidden');
  const accusesSelected = document.getElementById('plainte-accuses-selected');
  if (accusesSelected) accusesSelected.innerHTML = '';
  const articlesResults = document.getElementById('plainte-articles-results');
  if (articlesResults) articlesResults.classList.add('hidden');
  const articlesSelected = document.getElementById('plainte-articles-selected');
  if (articlesSelected) articlesSelected.innerHTML = '';
  const photoImg = document.getElementById('plainte-photo-img');
  if (photoImg) photoImg.classList.add('hidden');
  const photoHint = document.getElementById('plainte-photo-hint');
  if (photoHint) {
    photoHint.classList.remove('hidden');
    photoHint.textContent = 'Cliquer ou coller (Ctrl+V)';
  }
}

const plainteFormEl = document.getElementById('plainte-form');
if (plainteFormEl) {
  plainteFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const statusEl = document.getElementById('plainte-status');
    if (statusEl) statusEl.textContent = '';
    const plaignantNomInput = document.getElementById('plainte-plaignant-search');
    const motifInput = document.getElementById('plainte-motif');
    if (!plaignantNomInput || !motifInput) return;
    const plaignantNom = plaignantNomInput.value.trim();
    const motif = motifInput.value.trim();
    if (!plaignantNom || !motif) return;
    const momentInput = document.getElementById('plainte-moment');
    const moment = momentInput ? momentInput.value : '';

    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      await supaPost('plaintes', {
        plaignant_nom: plaignantNom,
        plaignant_char_key: plaignantSelectionne ? plaignantSelectionne.charKey : null,
        plaignant_grade: plaignantSelectionne ? rankLabel(plaignantSelectionne.rank) : null,
        mis_en_cause_nom: accusesSelectionnes.length ? accusesSelectionnes.map(a => a.nom).join(', ') : null,
        accuses: accusesSelectionnes,
        moment_faits: moment ? new Date(moment).toISOString() : null,
        article_ids: plainteArticlesSelectionnes.map(a => a.id),
        motif,
        photo_data: plaintePhotoDataUrl,
        created_by: currentUser ? currentUser.id : null
      }, true);
      resetPlainteForm();
      loadPlaintes();
    } catch (err) {
      if (statusEl) statusEl.textContent = "Erreur lors de l'enregistrement.";
      console.error(err);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

const plainteStatutFiltre = document.getElementById('plainte-statut-filtre');
if (plainteStatutFiltre) {
  plainteStatutFiltre.addEventListener('change', () => loadPlaintes());
}

let plaintesCache = [];
let openPlaintesIds = new Set();

async function loadPlaintes() {
  const ul = document.getElementById('plaintes-list');
  if (!ul) return;
  ul.innerHTML = '<li class="list-empty">Chargement...</li>';
  try {
    const statutEl = document.getElementById('plainte-statut-filtre');
    const statut = statutEl ? statutEl.value : '';
    let query = 'select=*,agents(nom,prenom)&order=created_at.desc';
    if (statut) query += `&statut=eq.${statut}`;
    const rows = await supaGet('plaintes', query);
    plaintesCache = rows;
    ul.innerHTML = '';
    const countEl = document.getElementById('plaintes-count');
    if (countEl) countEl.textContent = rows.length + (rows.length > 1 ? ' plaintes' : ' plainte');
    if (rows.length === 0) {
      ul.innerHTML = '<li class="list-empty">Aucune plainte enregistrée</li>';
      return;
    }
    const wasOpen = new Set(openPlaintesIds);
    rows.forEach(p => {
      const li = document.createElement('li');
      const date = new Date(p.created_at).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const titre = p.plaignant_nom + (p.mis_en_cause_nom ? ' contre ' + p.mis_en_cause_nom : '');
      const auteur = p.agents ? `${p.agents.prenom} ${p.agents.nom}` : 'agent supprimé';
      const momentTxt = p.moment_faits
        ? new Date(p.moment_faits).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : 'non renseigné';
      let accuseTxt;
      if (Array.isArray(p.accuses) && p.accuses.length > 0) {
        accuseTxt = p.accuses.map(a => `${a.nom} (${a.grade})`).join(', ');
      } else {
        accuseTxt = p.mis_en_cause_nom ? p.mis_en_cause_nom + (p.accuse_grade ? ` (${p.accuse_grade})` : '') : 'Non renseigné';
      }
      const articlesLabels = (p.article_ids || [])
        .map(aid => articlesCache.find(a => a.id === aid))
        .filter(Boolean)
        .map(a => `<span class="tag tag-impaye">${escapeHtml(a.code)} — ${escapeHtml(a.libelle)}</span>`).join('');
      const photoHtml = p.photo_data
        ? `<div class="plainte-detail-block full plainte-detail-photo"><div class="plainte-detail-label">Photo</div><img src="${p.photo_data}" class="dossier-photo-thumb plainte-photo-view" data-photo="${p.photo_data}" style="width:110px;height:90px;cursor:zoom-in;"></div>`
        : '';
      const deleteBtnHtml = can('supprimer_infraction')
        ? `<div class="plainte-detail-actions"><button type="button" class="btn-delete-inf plainte-delete-btn" data-id="${p.id}" style="margin-top:0;">Supprimer la plainte</button></div>`
        : '';
      const isOpen = wasOpen.has(p.id);

      li.className = 'dossier-folder plainte-row' + (isOpen ? ' open' : '');
      li.dataset.id = p.id;
      li.innerHTML = `
        <span class="dossier-folder-ico"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l3 3v15H6Z"/><path d="M15 3v3h3"/><path d="M9 12h6M9 15.5h6M9 8.5h3"/></svg></span>
        <div class="dossier-folder-info">
          <div class="infraction-titre">${escapeHtml(titre)}</div>
          <div class="infraction-meta">${date}</div>
        </div>
        <span class="statut-pill statut-${p.statut}"><span class="statut-dot"></span>${PLAINTE_STATUT_LABELS[p.statut]}</span>
        <svg class="plainte-chevron ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;
      ul.appendChild(li);

      const detail = document.createElement('li');
      detail.className = 'plainte-detail' + (isOpen ? '' : ' hidden');
      detail.dataset.detailFor = p.id;
      detail.innerHTML = `
        <div class="plainte-detail-meta">
          <span>Reçue le ${date} par ${escapeHtml(auteur)}</span>
          <span>·</span>
          <span>Faits du ${momentTxt}</span>
        </div>
        <select class="statut-select plainte-statut-select statut-select-${p.statut}" data-id="${p.id}">
          <option value="nouvelle" ${p.statut === 'nouvelle' ? 'selected' : ''}>Nouvelle</option>
          <option value="en_cours" ${p.statut === 'en_cours' ? 'selected' : ''}>En cours</option>
          <option value="traitee" ${p.statut === 'traitee' ? 'selected' : ''}>Traitée</option>
          <option value="classee" ${p.statut === 'classee' ? 'selected' : ''}>Classée</option>
        </select>
        <div class="plainte-detail-block">
          <div class="plainte-detail-label">Plaignant</div>
          <div class="plainte-detail-value">${escapeHtml(p.plaignant_nom)}${p.plaignant_grade ? ` <span class="infraction-meta">(${escapeHtml(p.plaignant_grade)})</span>` : ''}</div>
        </div>
        <div class="plainte-detail-block">
          <div class="plainte-detail-label">Accusé(s)</div>
          <div class="plainte-detail-value">${escapeHtml(accuseTxt)}</div>
        </div>
        <div class="plainte-detail-block full">
          <div class="plainte-detail-label">Faits reprochés</div>
          <div class="infraction-badges">${articlesLabels || '<span class="infraction-meta">Aucun article renseigné</span>'}</div>
        </div>
        <div class="plainte-detail-block full">
          <div class="plainte-detail-label">Résumé des faits</div>
          <div class="plainte-detail-value">${escapeHtml(p.motif)}</div>
        </div>
        ${photoHtml}
        ${deleteBtnHtml}`;
      ul.appendChild(detail);
    });
  } catch (e) {
    console.error(e);
    ul.innerHTML = '<li class="list-empty">Erreur de chargement des plaintes</li>';
  }
}

const plaintesListEl = document.getElementById('plaintes-list');
if (plaintesListEl) {
  plaintesListEl.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('.plainte-delete-btn');
    if (delBtn) {
      if (!confirm('Supprimer définitivement cette plainte ?')) return;
      try {
        await supaDelete('plaintes', `id=eq.${delBtn.dataset.id}`);
        openPlaintesIds.delete(delBtn.dataset.id);
        loadPlaintes();
      } catch (err) { console.error(err); }
      return;
    }
    const photo = e.target.closest('.plainte-photo-view');
    if (photo) {
      const zoomImg = document.getElementById('photo-zoom-img');
      const zoomOverlay = document.getElementById('photo-zoom-overlay');
      if (zoomImg && zoomOverlay) {
        zoomImg.src = photo.dataset.photo;
        zoomOverlay.classList.remove('hidden');
      }
      return;
    }
    const row = e.target.closest('.plainte-row');
    if (row) {
      const id = row.dataset.id;
      const detail = document.querySelector(`.plainte-detail[data-detail-for="${id}"]`);
      if (!detail) return;
      const willOpen = detail.classList.contains('hidden');
      detail.classList.toggle('hidden');
      row.classList.toggle('open', willOpen);
      if (willOpen) openPlaintesIds.add(id); else openPlaintesIds.delete(id);
    }
  });

  plaintesListEl.addEventListener('change', async (e) => {
    const sel = e.target.closest('.plainte-statut-select');
    if (!sel) return;
    const id = sel.dataset.id;
    sel.className = 'statut-select plainte-statut-select statut-select-' + sel.value;
    try {
      await supaPatch('plaintes', `id=eq.${id}`, { statut: sel.value, updated_at: new Date().toISOString() }, true);
      loadPlaintes();
    } catch (err) { console.error(err); }
  });
}

// --- Restauration de session ---
(function restoreSession() {
  const saved = loadSession(SESSION_KEY);
  if (saved) { currentUser = saved; showDashboard(); }
})();

// ── Recherche de ninjas (API Zenkai) ──
let selectedNinjaKey = null;
let selectedNinjaNom = '';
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
    const ninjaSearch = document.getElementById('ninja-search');
    const filterRank = document.getElementById('filter-rank');
    const filterDivision = document.getElementById('filter-division');
    const q = ninjaSearch ? ninjaSearch.value.trim() : '';
    const rank = filterRank ? filterRank.value : '';
    const division = filterDivision ? filterDivision.value : '';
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
    const ninjaResults = document.getElementById('ninja-results');
    if (ninjaResults) ninjaResults.innerHTML = '<li class="search-result-empty">API Zenkai injoignable</li>';
  } finally {
    if (seq === browseSeq) browseLoading = false;
  }
}

document.querySelectorAll('.snav[data-group="casiers"]').forEach(btn => {
  btn.addEventListener('click', () => {
    if (browsePage === 0 && browseChars.length === 0) loadBrowsePage(true);
  });
});

const ninjaSearchInput = document.getElementById('ninja-search');
if (ninjaSearchInput) {
  ninjaSearchInput.addEventListener('input', () => {
    clearTimeout(ninjaSearchTimer);
    ninjaSearchTimer = setTimeout(() => loadBrowsePage(true), 300);
  });
}
const filterRankInput = document.getElementById('filter-rank');
if (filterRankInput) filterRankInput.addEventListener('change', () => loadBrowsePage(true));
const filterDivisionInput = document.getElementById('filter-division');
if (filterDivisionInput) filterDivisionInput.addEventListener('change', () => loadBrowsePage(true));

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

// ── COLLE LA FONCTION openCasier ICI, TOUT EN BAS : ──
async function openCasier(charKey, nomNinja, metaNinja) {
  const groupPanel = document.querySelector('.group-panel[data-group="registre"]');
  if (!groupPanel) {
    showGroup('registre');
  } else {
    document.querySelectorAll('.group-panel').forEach(p => p.classList.toggle('active', p.dataset.group === 'registre'));
    document.querySelectorAll('.snav').forEach(b => b.classList.toggle('active', b.dataset.group === 'registre'));
  }

  const searchInput = document.getElementById('casier-search');
  if (searchInput) searchInput.value = nomNinja;

  try {
    const rows = await supaGet('infractions', `ninja_char_key=eq.${charKey}&order=created_at.desc`);
    const tbody = document.getElementById('casier-detail-body');
    if (!tbody) return;
    
    tbody.innerHTML = '';
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="list-empty">Aucune infraction enregistrée pour ce ninja.</td></tr>';
      return;
    }

    rows.forEach(r => {
      const tr = document.createElement('tr');
      const date = new Date(r.created_at).toLocaleDateString('fr-FR');
      const statutPaye = r.paye ? '<span class="tag tag-paye">Payé</span>' : '<span class="tag tag-impaye">Impayé</span>';
      tr.innerHTML = `
        <td>${date}</td>
        <td>${escapeHtml(r.motif || 'Infraction')}</td>
        <td>${formatRyos(r.montant)}</td>
        <td>${statutPaye}</td>
        <td></td>
      `;
      tbody.appendChild(tr);
    });
  } catch (e) {
    console.error("Erreur lors du chargement du casier:", e);
  }
}
