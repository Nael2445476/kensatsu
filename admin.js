// =====================================================================
// admin.js — Direction de la Kensatsu de Sunagakure (réservé role='gerant')
// =====================================================================

const SESSION_KEY = 'kensatsu_session';
const ROLE_ORDER = ['gardien_provisoire', 'gardien_confirme', 'sergent', 'lieutenant', 'capitaine', 'commandant', 'co_gerant', 'gerant'];
const ROLE_LABELS = {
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

const PERMISSION_ACTIONS = [
  { key: 'emettre_amende', label: 'Émettre une amende' },
  { key: 'marquer_paye', label: 'Marquer payé / impayé' },
  { key: 'supprimer_infraction', label: 'Supprimer une infraction / plainte' },
  { key: 'acces_dossiers', label: 'Créer / gérer les dossiers d\'enquête' },
  { key: 'acces_formations', label: 'Créer / gérer les formations' },
  { key: 'acces_gerance', label: 'Accéder à la gérance' },
  { key: 'gerer_agents', label: 'Gérer les agents (grades, activation, suppression)' }
];
const PERMISSION_DEFAULTS = {
  emettre_amende: true, marquer_paye: true, supprimer_infraction: false,
  acces_dossiers: false, acces_formations: false, acces_gerance: false, gerer_agents: false
};

async function checkAccesGerance(role) {
  if (role === 'gerant') return true;
  try {
    const rows = await supaGet('permissions', `role=eq.${role}&action=eq.acces_gerance`);
    if (rows.length === 0) throw new Error('vide');
    return !!rows[0].allowed;
  } catch (e) {
    return ADMIN_ROLES.includes(role);
  }
}

let currentPermissions = null;
async function loadMyPermissions() {
  if (currentUser.role === 'gerant') { currentPermissions = null; return; }
  try {
    const rows = await supaGet('permissions', `role=eq.${currentUser.role}`);
    if (rows.length === 0) throw new Error('vide');
    const map = { ...PERMISSION_DEFAULTS };
    rows.forEach(r => { map[r.action] = r.allowed; });
    currentPermissions = map;
  } catch (e) {
    const fallback = { ...PERMISSION_DEFAULTS };
    if (ADMIN_ROLES.includes(currentUser.role)) { 
      fallback.gerer_agents = true; 
      fallback.acces_gerance = true; 
      fallback.supprimer_infraction = true; 
      fallback.acces_formations = true;
    }
    currentPermissions = fallback;
  }
}

function can(action) {
  if (currentUser && currentUser.role === 'gerant') return true;
  return !!(currentPermissions && currentPermissions[action]);
}

const ACTION_LABELS = {
  'connexion': 'Connexion à la gérance',
  'agent.role_change': 'Changement de rôle',
  'agent.specialisation': 'Modification des spécialisations',
  'agent.statut': 'Activation / désactivation',
  'agent.suppression': 'Suppression d\'agent',
  'permission.modification': 'Modification d\'une permission',
  'service.ajout_force': 'Mise en service forcée',
  'service.retrait_force': 'Retrait de service forcé',
  'service.modification': 'Correction d\'un service',
  'service.suppression': 'Suppression d\'un service',
  'service.prise': 'Prise de service',
  'service.fin': 'Fin de service',
  'infraction.creation': 'Amende émise',
  'infraction.statut_paiement': 'Changement payé / impayé',
  'infraction.suppression': 'Suppression d\'une infraction',
  'plainte.creation': 'Plainte enregistrée',
  'plainte.statut': 'Changement de statut de plainte',
  'plainte.suppression': 'Suppression d\'une plainte',
  'dossier.creation': 'Dossier d\'enquête ouvert',
  'dossier.statut': 'Changement de statut de dossier',
  'dossier.suppression': 'Suppression d\'un dossier',
  'formation.creation': 'Formation ouverte',
  'formation.statut': 'Changement de statut de formation',
  'formation.suppression': 'Suppression d\'une formation',
  'agent.inscription': 'Inscription d\'un nouvel agent'
};

function logAdmin(action, cible, details) {
  return recordLog(action, {
    acteurId: currentUser ? currentUser.id : null,
    acteurNom: currentUser ? `${currentUser.prenom} ${currentUser.nom}` : 'Inconnu',
    acteurRole: currentUser ? currentUser.role : null,
    cible,
    details
  });
}

function agentChip(prenom, nom) {
  const initiale = (prenom || '?').charAt(0).toUpperCase();
  return `<span class="agent-chip"><span class="agent-avatar">${escapeHtml(initiale)}</span>${escapeHtml(prenom)} ${escapeHtml(nom)}</span>`;
}

let currentUser = null;
const loginThrottle = makeLoginThrottle('kensatsu_admin_throttle');

const loginFormAdmin = document.getElementById('login-form');
if (loginFormAdmin) {
  loginFormAdmin.addEventListener('submit', async (e) => {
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
      if (!(await checkAccesGerance(users[0].role))) {
        errEl.textContent = "Tu n'as pas la permission d'accéder à la gérance.";
        return;
      }
      loginThrottle.registerSuccess();
      currentUser = users[0];
      saveSession(SESSION_KEY, currentUser);
      logAdmin('connexion', null);
      showAdmin();
    } catch (err) {
      errEl.textContent = 'Erreur de connexion au registre.';
      console.error(err);
    } finally {
      submitBtn.disabled = false;
    }
  });
}

function showAdmin() {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('admin-screen').classList.remove('hidden');
  document.getElementById('user-name').textContent = `${currentUser.prenom} ${currentUser.nom}`;
  const badge = document.getElementById('user-role-badge');
  badge.textContent = ROLE_LABELS[currentUser.role] || currentUser.role;
  badge.className = `role-badge ${currentUser.role}`;
  loadMyPermissions().then(() => loadAgents());
  loadStats();
  populateAgentSelects();
  loadCompta();
  loadServiceHistorique();
  loadPermissionsTable();
  loadLogs();
}

document.querySelectorAll('.snav').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.group-panel').forEach(p => p.classList.toggle('active', p.dataset.group === b.dataset.group));
    document.querySelectorAll('.snav').forEach(x => x.classList.toggle('active', x === b));
  });
});

const logoutBtnAdmin = document.getElementById('logout-btn');
if (logoutBtnAdmin) {
  logoutBtnAdmin.addEventListener('click', () => {
    currentUser = null;
    clearSession(SESSION_KEY);
    document.getElementById('admin-screen').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('login-form').reset();
  });
}

// Bouton de retour vers l'espace agent sans détruire la session
const btnRetourAgent = document.getElementById('btn-retour-agent');
if (btnRetourAgent) {
  btnRetourAgent.addEventListener('click', () => {
    window.location.href = 'index.html';
  });
}

(async function restoreSession() {
  const saved = loadSession(SESSION_KEY);
  if (saved && (await checkAccesGerance(saved.role))) { currentUser = saved; showAdmin(); }
})();

async function loadStats() {
  try {
    const infractions = await supaGet('infractions', 'select=id,ninja_char_key');
    const agentsList = await supaGet('agents', 'select=id&actif=eq.true');

    document.getElementById('stat-total-infractions').textContent = infractions.length;
    document.getElementById('stat-total-agents').textContent = agentsList.length;

    const casiersUniques = new Set();
    infractions.forEach(i => casiersUniques.add(i.ninja_char_key));
    document.getElementById('stat-total-casiers').textContent = casiersUniques.size;

    try {
      const dossiers = await supaGet('dossiers_enquete', 'select=id');
      document.getElementById('stat-total-dossiers').textContent = dossiers.length;
    } catch (e) { document.getElementById('stat-total-dossiers').textContent = '—'; }

    try {
      const plaintes = await supaGet('plaintes', 'select=id');
      document.getElementById('stat-total-plaintes').textContent = plaintes.length;
    } catch (e) { document.getElementById('stat-total-plaintes').textContent = '—'; }

    try {
      const enService = await supaGet('postes', 'actif=eq.true&select=id');
      document.getElementById('stat-en-service').textContent = enService.length;
    } catch (e) { document.getElementById('stat-en-service').textContent = '—'; }
  } catch (e) { console.error(e); }
}

async function loadAgents() {
  try {
    const agentsList = await supaGet('agents', 'select=id,nom,prenom,role,specialisations,actif&order=nom.asc,prenom.asc');
    const tbody = document.getElementById('agents-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    const editable = can('gerer_agents');
    agentsList.forEach(a => {
      const tr = document.createElement('tr');
      const options = ROLE_ORDER.map(r => `<option value="${r}"${a.role === r ? ' selected' : ''}>${ROLE_LABELS[r]}</option>`).join('');
      const specs = Array.isArray(a.specialisations) ? a.specialisations : [];
      const isEnqueteur = specs.includes('enquete');
      const isFormateur = specs.includes('formateur');

      tr.innerHTML = editable ? `
        <td>${agentChip(a.prenom, a.nom)}</td>
        <td><span class="role-badge ${a.role}">${ROLE_LABELS[a.role] || a.role}</span></td>
        <td><select class="role-select" data-id="${a.id}">${options}</select></td>
        <td style="text-align:center;"><input type="checkbox" class="specialisation-check" data-id="${a.id}" data-spec="enquete"${isEnqueteur ? ' checked' : ''}></td>
        <td style="text-align:center;"><input type="checkbox" class="specialisation-check" data-id="${a.id}" data-spec="formateur"${isFormateur ? ' checked' : ''}></td>
        <td><button class="btn-toggle-actif ${a.actif ? '' : 'inactif'}" data-id="${a.id}" data-actif="${a.actif}">${a.actif ? 'Actif' : 'Désactivé'}</button></td>
        <td><button class="btn-delete-agent" data-id="${a.id}" data-nom="${escapeHtml(a.prenom)} ${escapeHtml(a.nom)}">Supprimer</button></td>` : `
        <td>${agentChip(a.prenom, a.nom)}</td>
        <td><span class="role-badge ${a.role}">${ROLE_LABELS[a.role] || a.role}</span></td>
        <td colspan="6" style="color:var(--text-light);">Lecture seule — permission "Gérer les agents" requise</td>`;
      tbody.appendChild(tr);
    });
    if (!editable) return;

    tbody.querySelectorAll('.role-select').forEach(sel => {
      sel.addEventListener('change', async () => {
        const id = sel.dataset.id;
        const role = sel.value;
        const agent = agentsList.find(x => x.id === id);
        const nomAgent = agent ? `${agent.prenom} ${agent.nom}` : id;
        try {
          const ancienRole = agent ? agent.role : null;
          await supaPatch('agents', `id=eq.${id}`, { role }, true);
          logAdmin('agent.role_change', nomAgent, { ancien: ancienRole, nouveau: role });
          if (currentUser && id === currentUser.id) {
            currentUser.role = role;
            saveSession(SESSION_KEY, currentUser);
          }
          loadAgents();
        } catch (e) { console.error(e); }
      });
    });

    tbody.querySelectorAll('.specialisation-check').forEach(chk => {
      chk.addEventListener('change', async () => {
        const id = chk.dataset.id;
        const specType = chk.dataset.spec;
        const agent = agentsList.find(x => x.id === id);
        let specs = Array.isArray(agent.specialisations) ? [...agent.specialisations] : [];
        
        if (chk.checked) {
          if (!specs.includes(specType)) specs.push(specType);
        } else {
          specs = specs.filter(s => s !== specType);
        }

        const nomAgent = agent ? `${agent.prenom} ${agent.nom}` : id;
        try {
          await supaPatch('agents', `id=eq.${id}`, { specialisations: specs }, true);
          agent.specialisations = specs;
          logAdmin('agent.specialisation', nomAgent, { [specType]: chk.checked });
        } catch (e) { console.error(e); }
      });
    });

    tbody.querySelectorAll('.btn-toggle-actif').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const nowActif = btn.dataset.actif === 'true';
        const agent = agentsList.find(x => x.id === id);
        const nomAgent = agent ? `${agent.prenom} ${agent.nom}` : id;
        try {
          await supaPatch('agents', `id=eq.${id}`, { actif: !nowActif }, true);
          logAdmin('agent.statut', nomAgent, { actif: !nowActif });
          loadAgents();
        } catch (e) { console.error(e); }
      });
    });

    tbody.querySelectorAll('.btn-delete-agent').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        if (!confirm(`Supprimer définitivement l'agent ${btn.dataset.nom} ? Ses amendes déjà émises seront conservées.`)) return;
        try {
          await supaDelete('agents', `id=eq.${id}`);
          logAdmin('agent.suppression', btn.dataset.nom);
          loadAgents();
          loadStats();
        } catch (e) { console.error(e); }
      });
    });
  } catch (e) { console.error(e); }
}

async function populateAgentSelects() {
  try {
    const agentsList = await supaGet('agents', 'select=id,nom,prenom&order=nom.asc,prenom.asc');
    ['compta-agent', 'service-agent', 'log-agent'].forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      sel.innerHTML = '<option value="all">Tous</option>';
      agentsList.forEach(a => {
        sel.insertAdjacentHTML('beforeend', `<option value="${a.id}">${escapeHtml(a.prenom)} ${escapeHtml(a.nom)}</option>`);
      });
    });
  } catch (e) { console.error(e); }
}

function getPeriodRange(period) {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'today') return { start: startOfDay, end: null };
  if (period === 'week') {
    const dayIdx = (now.getDay() + 6) % 7;
    const start = new Date(startOfDay); start.setDate(start.getDate() - dayIdx);
    return { start, end: null };
  }
  if (period === 'week-1') {
    const dayIdx = (now.getDay() + 6) % 7;
    const startThis = new Date(startOfDay); startThis.setDate(startThis.getDate() - dayIdx);
    const start = new Date(startThis); start.setDate(start.getDate() - 7);
    return { start, end: startThis };
  }
  if (period === 'month') {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: null };
  }
  return { start: null, end: null };
}

const comptaRefreshBtn = document.getElementById('compta-refresh');
if (comptaRefreshBtn) {
  comptaRefreshBtn.addEventListener('click', () => loadCompta());
}

async function loadCompta() {
  try {
    const periodeEl = document.getElementById('compta-periode');
    const agentEl = document.getElementById('compta-agent');
    const catEl = document.getElementById('compta-categorie');
    if (!periodeEl) return;

    const { start, end } = getPeriodRange(periodeEl.value);
    const agentFilter = agentEl ? agentEl.value : 'all';
    const categorieFilter = catEl ? catEl.value : '';

    let query = 'select=*,articles_code_penal(categorie),agents(nom,prenom)';
    if (start) query += `&created_at=gte.${start.toISOString()}`;
    if (end) query += `&created_at=lt.${end.toISOString()}`;
    if (agentFilter !== 'all') query += `&agent_id=eq.${agentFilter}`;

    let rows = await supaGet('infractions', query);
    if (categorieFilter) rows = rows.filter(r => r.articles_code_penal && r.articles_code_penal.categorie === categorieFilter);

    const collecte = rows.filter(r => r.paye).reduce((s, r) => s + r.montant, 0);
    const impaye = rows.filter(r => !r.paye).reduce((s, r) => s + r.montant, 0);
    document.getElementById('compta-total').textContent = rows.length;
    document.getElementById('compta-collecte').textContent = formatRyos(collecte);
    document.getElementById('compta-impaye').textContent = formatRyos(impaye);
    document.getElementById('compta-emis').textContent = formatRyos(collecte + impaye);

    const parAgent = {};
    rows.forEach(r => {
      const key = r.agent_id || 'inconnu';
      if (!parAgent[key]) parAgent[key] = { agent: r.agents, count: 0, collecte: 0, impaye: 0 };
      parAgent[key].count += 1;
      if (r.paye) parAgent[key].collecte += r.montant; else parAgent[key].impaye += r.montant;
    });
    const agentsBody = document.getElementById('compta-agents-body');
    if (agentsBody) {
      agentsBody.innerHTML = '';
      Object.values(parAgent).sort((a, b) => (b.collecte + b.impaye) - (a.collecte + a.impaye)).forEach(row => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>${row.agent ? agentChip(row.agent.prenom, row.agent.nom) : 'Agent supprimé'}</td>
          <td>${row.count}</td>
          <td>${formatRyos(row.collecte)}</td>
          <td>${formatRyos(row.impaye)}</td>`;
        agentsBody.appendChild(tr);
      });
      if (Object.keys(parAgent).length === 0) agentsBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-light);">Aucune donnée sur cette période</td></tr>';
    }
  } catch (e) { console.error(e); }
}

const serviceRefreshBtn = document.getElementById('service-refresh');
if (serviceRefreshBtn) {
  serviceRefreshBtn.addEventListener('click', () => loadServiceHistorique());
}

function formatDuree(ms) {
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h${m.toString().padStart(2, '0')}` : `${m} min`;
}

async function loadServiceHistorique() {
  try {
    const periodeEl = document.getElementById('service-periode');
    const agentEl = document.getElementById('service-agent');
    if (!periodeEl) return;

    const { start, end } = getPeriodRange(periodeEl.value);
    const agentFilter = agentEl ? agentEl.value : 'all';

    let query = 'select=*,agents!postes_agent_id_fkey(nom,prenom)&order=debut.desc';
    if (start) query += `&debut=gte.${start.toISOString()}`;
    if (end) query += `&debut=lt.${end.toISOString()}`;
    if (agentFilter !== 'all') query += `&agent_id=eq.${agentFilter}`;

    const rows = await supaGet('postes', query);
    const now = Date.now();

    document.getElementById('service-en-cours').textContent = rows.filter(r => r.actif).length;
    document.getElementById('service-total-postes').textContent = rows.length;
    const totalMs = rows.reduce((s, r) => s + ((r.fin ? new Date(r.fin).getTime() : now) - new Date(r.debut).getTime()), 0);
    document.getElementById('service-total-temps').textContent = formatDuree(totalMs);

    const parAgent = {};
    rows.forEach(r => {
      const key = r.agent_id || 'inconnu';
      if (!parAgent[key]) parAgent[key] = { agent: r.agents, count: 0, totalMs: 0, dernier: r.debut };
      parAgent[key].count += 1;
      parAgent[key].totalMs += (r.fin ? new Date(r.fin).getTime() : now) - new Date(r.debut).getTime();
      if (new Date(r.debut) > new Date(parAgent[key].dernier)) parAgent[key].dernier = r.debut;
    });
    const tbody = document.getElementById('service-recap-body');
    if (tbody) {
      tbody.innerHTML = '';
      Object.values(parAgent).sort((a, b) => b.totalMs - a.totalMs).forEach(row => {
        const tr = document.createElement('tr');
        const dernierDate = new Date(row.dernier).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        tr.innerHTML = `
          <td>${row.agent ? agentChip(row.agent.prenom, row.agent.nom) : 'Agent supprimé'}</td>
          <td>${row.count}</td>
          <td>${formatDuree(row.totalMs)}</td>
          <td>${formatDuree(row.totalMs / row.count)}</td>
          <td>${dernierDate}</td>`;
        tbody.appendChild(tr);
      });
      if (Object.keys(parAgent).length === 0) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-light);">Aucun service sur cette période</td></tr>';
    }
  } catch (e) { console.error(e); }
}

async function loadPermissionsTable() {
  const head = document.getElementById('permissions-table-head');
  const body = document.getElementById('permissions-table-body');
  if (!head || !body) return;
  head.innerHTML = '<th>Action</th>' + ROLE_ORDER.map(r => `<th>${ROLE_LABELS[r]}</th>`).join('');

  let rows = [];
  let tableMissing = false;
  try {
    rows = await supaGet('permissions', 'select=*');
    if (rows.length === 0) tableMissing = true;
  } catch (e) { tableMissing = true; }

  const current = {};
  ROLE_ORDER.forEach(r => { current[r] = { ...PERMISSION_DEFAULTS }; });
  if (ADMIN_ROLES.includes('co_gerant')) { 
    current.co_gerant.acces_gerance = true; 
    current.co_gerant.gerer_agents = true; 
    current.co_gerant.supprimer_infraction = true; 
    current.co_gerant.acces_formations = true;
  }
  current.gerant = { emettre_amende: true, marquer_paye: true, supprimer_infraction: true, acces_dossiers: true, acces_formations: true, acces_gerance: true, gerer_agents: true };
  rows.forEach(r => { if (current[r.role]) current[r.role][r.action] = r.allowed; });

  body.innerHTML = '';
  if (tableMissing) {
    body.innerHTML = `<tr><td colspan="${ROLE_ORDER.length + 1}" style="color:var(--text-light);">Table "permissions" absente.</td></tr>`;
  }

  PERMISSION_ACTIONS.forEach(action => {
    const tr = document.createElement('tr');
    let cells = `<td>${escapeHtml(action.label)}</td>`;
    ROLE_ORDER.forEach(role => {
      if (role === 'gerant') {
        cells += `<td style="text-align:center;color:var(--green);font-weight:700;">✅ Toujours</td>`;
      } else {
        const allowed = current[role][action.key];
        cells += `<td><select class="perm-select" data-role="${role}" data-action="${action.key}">
          <option value="true"${allowed ? ' selected' : ''}>Autorisé</option>
          <option value="false"${!allowed ? ' selected' : ''}>Interdit</option>
        </select></td>`;
      }
    });
    tr.innerHTML = cells;
    body.appendChild(tr);
  });

  body.querySelectorAll('.perm-select').forEach(sel => {
    sel.addEventListener('change', async () => {
      const role = sel.dataset.role;
      const action = sel.dataset.action;
      const allowed = sel.value === 'true';
      try {
        await supaUpsert('permissions', { role, action, allowed }, '?on_conflict=role,action');
        logAdmin('permission.modification', ROLE_LABELS[role] || role, { action, allowed });
        if (currentUser && role === currentUser.role) await loadMyPermissions();
      } catch (e) {
        console.error(e);
      }
    });
  });
}

const logRefreshBtn = document.getElementById('log-refresh');
if (logRefreshBtn) {
  logRefreshBtn.addEventListener('click', () => loadLogs());
}

async function loadLogs() {
  const tbody = document.getElementById('logs-body');
  const hint = document.getElementById('logs-missing-hint');
  if (!tbody) return;

  try {
    const periodeEl = document.getElementById('log-periode');
    const agentEl = document.getElementById('log-agent');
    const typeEl = document.getElementById('log-type');
    
    const { start, end } = getPeriodRange(periodeEl ? periodeEl.value : 'week');
    const agentFilter = agentEl ? agentEl.value : 'all';
    const typeFilter = typeEl ? typeEl.value : 'all';

    let query = 'select=*&order=created_at.desc&limit=200';
    if (start) query += `&created_at=gte.${start.toISOString()}`;
    if (end) query += `&created_at=lt.${end.toISOString()}`;
    if (agentFilter !== 'all') query += `&acteur_id=eq.${agentFilter}`;
    if (typeFilter !== 'all') query += `&action=eq.${typeFilter}`;

    const rows = await supaGet('logs', query);
    tbody.innerHTML = '';
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-row">Aucune entrée sur cette période</td></tr>';
      return;
    }
    rows.forEach(r => {
      const tr = document.createElement('tr');
      const date = new Date(r.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
      const label = ACTION_LABELS[r.action] || r.action;
      const details = r.details ? `<code style="font-size:.85em;">${escapeHtml(JSON.stringify(r.details))}</code>` : '—';
      tr.innerHTML = `
        <td>${date}</td>
        <td>${escapeHtml(r.acteur_nom)}${r.acteur_role ? ` <span class="role-badge ${r.acteur_role}" style="margin-left:4px;">${ROLE_LABELS[r.acteur_role] || r.acteur_role}</span>` : ''}</td>
        <td>${escapeHtml(label)}</td>
        <td>${escapeHtml(r.cible || '—')}</td>
        <td>${details}</td>`;
      tbody.appendChild(tr);
    });
  } catch (e) {
    console.error(e);
    tbody.innerHTML = '';
    if (hint) hint.style.display = 'block';
  }
}

initThemeToggle();
