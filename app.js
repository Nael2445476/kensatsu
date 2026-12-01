// =====================================================================
// app.js — Kensatsu de Sunagakure (espace agent)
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
  acces_formations: false,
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
      fallback.acces_formations = true;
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

function logAction(action, cible, details) {
  return recordLog(action, {
    acteurId: currentUser ? currentUser.id : null,
    acteurNom: currentUser ? `${currentUser.prenom} ${currentUser.nom}` : 'Inconnu',
    acteurRole: currentUser ? currentUser.role : null,
    cible,
    details
  });
}

const loginThrottle = makeLoginThrottle('kensatsu_login_throttle');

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
  if (statusCard) {
    const indicator = statusCard.querySelector('.status-indicator');
    const text = statusCard.querySelector('span:last-child');
    if (open) {
      indicator.className = 'status-indicator online';
      text.textContent = 'La kensatsu est ouverte — Service actif';
    } else {
      indicator.className = 'status-indicator offline';
      text.textContent = 'Le village est endormi — Hors horaires de service';
    }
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
  
  document.getElementById('gerance-link').style.display = can('acces_gerance') ? 'inline-flex' : 'none';
  document.getElementById('dossiers-nav').style.display = (hasSpecialisation('enquete') || can('acces_dossiers')) ? 'inline-flex' : 'none';
  
  const formationsNav = document.getElementById('formations-nav');
  if (formationsNav) {
    formationsNav.style.display = (hasSpecialisation('formateur') || can('acces_formations')) ? 'inline-flex' : 'none';
  }

  updateClock();
  clockInterval = setInterval(updateClock, 1000);
  showGroup('service');
  checkExistingPoste();
  loadServiceList();
  loadNinjaFilters();
  loadArticlesCache();
  loadHistorique();
}

function showGroup(name) {
  document.querySelectorAll('.group-panel').forEach(p => p.classList.toggle('active', p.dataset.group === name));
  document.querySelectorAll('.snav').forEach(b => b.classList.toggle('active', b.dataset.group === name));
  if (name === 'code-penal') renderCodePenalTables();
  if (name === 'historique') loadHistorique();
  if (name === 'registre') loadRegistreCasiers();
  if (name === 'dossiers') loadDossiers();
  if (name === 'formations') loadFormations();
  if (name === 'service') loadServiceList();
  if (name === 'plaintes') loadPlaintes();
}
document.querySelectorAll('.snav').forEach(b => {
  b.addEventListener('click', () => showGroup(b.dataset.group));
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  if (enPoste) await quitterPoste();
  currentUser = null;
  clearSession(SESSION_KEY);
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
  if (!isServiceOpen()) return;
  try {
    const result = await supaPost('postes', { agent_id: currentUser.id, debut: new Date().toISOString(), actif: true });
    posteId = result[0].id;
    enPoste = true;
    logAction('service.prise', null);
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
    logAction('service.fin', null);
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

// ── Formations Logic ──
const FORMATION_STATUT_LABELS = { ouvert: 'Ouverte', en_cours: 'En cours', clos: 'Validée / Close' };

const formationForm = document.getElementById('formation-form');
if (formationForm) {
  formationForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const titre = document.getElementById('formation-titre').value.trim();
    if (!titre) return;
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      await supaPost('formations', {
        titre,
        ninja_nom: document.getElementById('formation-ninja').value.trim() || null,
        description: document.getElementById('formation-description').value.trim() || null,
        statut: document.getElementById('formation-statut').value,
        created_by: currentUser.id
      }, true);
      logAction('formation.creation', titre);
      formationForm.reset();
      loadFormations();
    } catch (err) {
      console.error(err);
    } finally {
      submitBtn.disabled = false;
    }
  });
}

let formationsCache = [];
let openFormationId = null;

async function loadFormations() {
  const ul = document.getElementById('formations-list');
  if (!ul) return;
  ul.innerHTML = '<li class="list-empty">Chargement...</li>';
  try {
    const rows = await supaGet('formations', 'select=*,agents(nom,prenom)&order=created_at.desc');
    formationsCache = rows;
    ul.innerHTML = '';
    if (rows.length === 0) {
      ul.innerHTML = '<li class="list-empty">Aucune formation enregistrée pour le moment</li>';
      return;
    }
    rows.forEach(f => {
      const li = document.createElement('li');
      const date = new Date(f.created_at).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
      li.className = 'dossier-folder';
      li.innerHTML = `
        <span class="dossier-folder-ico"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg></span>
        <div class="dossier-folder-info">
          <div class="infraction-titre">${escapeHtml(f.titre)}</div>
          <div class="infraction-meta">${f.ninja_nom ? escapeHtml(f.ninja_nom) + ' · ' : ''}${date}</div>
        </div>
        <span class="tag dossier-statut-tag dossier-statut-${f.statut}">${FORMATION_STATUT_LABELS[f.statut] || f.statut}</span>`;
      li.addEventListener('click', () => openFormationModal(f.id));
      ul.appendChild(li);
    });
  } catch (e) {
    console.error(e);
    ul.innerHTML = '<li class="list-empty">Erreur de chargement des formations</li>';
  }
}

async function openFormationModal(id) {
  const f = formationsCache.find(x => x.id === id);
  if (!f) return;
  openFormationId = id;
  const date = new Date(f.created_at).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const auteur = f.agents ? `${f.agents.prenom} ${f.agents.nom}` : 'agent supprimé';
  document.getElementById('formation-modal-titre').textContent = f.titre;
  document.getElementById('formation-modal-meta').textContent = `${f.ninja_nom ? f.ninja_nom + ' · ' : ''}Créée le ${date} par ${auteur}`;
  document.getElementById('formation-modal-statut').value = f.statut;
  document.getElementById('formation-modal-description').textContent = f.description || 'Aucune description.';
  document.getElementById('formation-note-form').reset();
  document.getElementById('formation-modal-overlay').classList.remove('hidden');
  await Promise.all([loadFormationNotes(id), loadFormationGallery(id)]);
}

const formationCloseBtn = document.getElementById('formation-modal-close');
if (formationCloseBtn) {
  formationCloseBtn.addEventListener('click', () => {
    document.getElementById('formation-modal-overlay').classList.add('hidden');
    openFormationId = null;
  });
}

const formationModalStatut = document.getElementById('formation-modal-statut');
if (formationModalStatut) {
  formationModalStatut.addEventListener('change', async (e) => {
    if (!openFormationId) return;
    try {
      const formation = formationsCache.find(f => f.id === openFormationId);
      await supaPatch('formations', `id=eq.${openFormationId}`, { statut: e.target.value, updated_at: new Date().toISOString() }, true);
      logAction('formation.statut', formation ? formation.titre : openFormationId, { statut: e.target.value });
      loadFormations();
    } catch (err) { console.error(err); }
  });
}

const formationDeleteBtn = document.getElementById('formation-delete-btn');
if (formationDeleteBtn) {
  formationDeleteBtn.addEventListener('click', async () => {
    if (!openFormationId) return;
    if (!confirm('Supprimer définitivement cette formation (notes et photos incluses) ?')) return;
    try {
      const formation = formationsCache.find(f => f.id === openFormationId);
      await supaDelete('formations', `id=eq.${openFormationId}`);
      logAction('formation.suppression', formation ? formation.titre : openFormationId);
      document.getElementById('formation-modal-overlay').classList.add('hidden');
      openFormationId = null;
      loadFormations();
    } catch (err) { console.error(err); }
  });
}

async function loadFormationNotes(id) {
  const ul = document.getElementById('formation-notes-list');
  if (!ul) return;
  ul.innerHTML = '<li class="list-empty">Chargement...</li>';
  try {
    const notes = await supaGet('formation_notes', `formation_id=eq.${id}&select=*,agents(nom,prenom)&order=created_at.desc`);
    ul.innerHTML = '';
    if (notes.length === 0) {
      ul.innerHTML = '<li class="list-empty">Aucune note pour le moment</li>';
      return;
    }
    notes.forEach(n => {
      const li = document.createElement('li');
      const date = new Date(n.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const auteur = n.agents ? `${n.agents.prenom} ${n.agents.nom}` : 'agent supprimé';
      li.innerHTML = `
        <div class="infraction-meta">${date} · ${escapeHtml(auteur)}</div>
        <div class="infraction-titre" style="font-weight:400;font-size:13.5px;">${escapeHtml(n.contenu)}</div>`;
      ul.appendChild(li);
    });
  } catch (e) {
    console.error(e);
    ul.innerHTML = '<li class="list-empty">Erreur de chargement des notes</li>';
  }
}

const formationNoteForm = document.getElementById('formation-note-form');
if (formationNoteForm) {
  formationNoteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!openFormationId) return;
    const contenu = document.getElementById('formation-note-contenu').value.trim();
    if (!contenu) return;
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      await supaPost('formation_notes', { formation_id: openFormationId, contenu, agent_id: currentUser.id }, true);
      document.getElementById('formation-note-form').reset();
      loadFormationNotes(openFormationId);
    } catch (err) {
      console.error(err);
    } finally {
      submitBtn.disabled = false;
    }
  });
}

async function loadFormationGallery(id) {
  const wrap = document.getElementById('formation-modal-gallery');
  if (!wrap) return;
  wrap.innerHTML = '';
  try {
    const photos = await supaGet('formation_photos', `formation_id=eq.${id}&select=id,photo_data&order=created_at.asc`);
    photos.forEach(p => {
      const item = document.createElement('div');
      item.className = 'dossier-photo-item';
      const img = document.createElement('img');
      img.className = 'dossier-photo-thumb';
      img.src = p.photo_data;
      img.alt = 'Preuve';
      img.addEventListener('click', () => {
        document.getElementById('photo-zoom-img').src = p.photo_data;
        document.getElementById('photo-zoom-overlay').classList.remove('hidden');
      });
      const delBtn = document.createElement('button');
      delBtn.className = 'dossier-photo-del';
      delBtn.type = 'button';
      delBtn.title = 'Supprimer cette photo';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (!confirm('Supprimer cette photo ?')) return;
        try {
          await supaDelete('formation_photos', `id=eq.${p.id}`);
          loadFormationGallery(id);
        } catch (err) { console.error(err); }
      });
      item.appendChild(img);
      item.appendChild(delBtn);
      wrap.appendChild(item);
    });
    const addZone = document.createElement('div');
    addZone.className = 'dossier-photo-add';
    addZone.id = 'formation-photo-add-zone';
    addZone.title = 'Cliquer pour choisir une image, ou coller (Ctrl+V)';
    addZone.textContent = '+ Photo';
    addZone.addEventListener('click', () => {
      addZone.classList.add('active');
      addZone.textContent = 'Colle (Ctrl+V)';
      document.getElementById('photo-file-input').click();
    });
    wrap.appendChild(addZone);
  } catch (e) { console.error(e); }
}

initThemeToggle();
