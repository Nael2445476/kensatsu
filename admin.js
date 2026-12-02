// =====================================================================
// admin.js — Direction de la Kensatsu de Sunagakure (réservé role='gerant')
// Dépend de common.js.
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

// Vérifie l'accès gérance pour un rôle donné, avec repli sur l'ancien
// modèle figé (co_gerant/gerant) si la table permissions est absente.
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
    if (ADMIN_ROLES.includes(currentUser.role) && !rows.some(r => r.action === 'acces_formations')) map.acces_formations = true;
    currentPermissions = map;
  } catch (e) {
    const fallback = { ...PERMISSION_DEFAULTS };
    if (ADMIN_ROLES.includes(currentUser.role)) { fallback.gerer_agents = true; fallback.acces_formations = true; fallback.acces_gerance = true; fallback.supprimer_infraction = true; }
    currentPermissions = fallback;
  }
}
function can(action) {
  if (currentUser && currentUser.role === 'gerant') return true;
  return !!(currentPermissions && currentPermissions[action]);
}

// --- Journal d'activité ---
const ACTION_LABELS = {
  'connexion': 'Connexion à la gérance',
  'agent.role_change': 'Changement de rôle',
  'agent.specialisation': 'Spécialisation enquêteur',
  'agent.formateur': 'Grade formateur',
  'agent.formateur_sup': 'Grade formateur supplémentaire',
  'agent.cours': 'Validation d\'un cours',
  'agent.promotion_bloquee': 'Promotion refusée (cours manquants)',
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
  'formation.creation': 'Formation créée',
  'formation.statut': 'Changement de statut de formation',
  'formation.resultat': 'Résultat de formation mis à jour',
  'formation.suppression': 'Suppression d\'une formation',
  'formation.type.creation': 'Type de formation créé',
  'formation.type.suppression': 'Suppression d\'un type de formation',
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
  loadFormationsAdmin();
}

document.querySelectorAll('.snav').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.group-panel').forEach(p => p.classList.toggle('active', p.dataset.group === b.dataset.group));
    document.querySelectorAll('.snav').forEach(x => x.classList.toggle('active', x === b));
  });
});

document.getElementById('logout-btn').addEventListener('click', () => {
  currentUser = null;
  clearSession(SESSION_KEY);
  document.getElementById('admin-screen').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
  document.getElementById('login-form').reset();
});

(async function restoreSession() {
  const saved = loadSession(SESSION_KEY);
  if (saved && (await checkAccesGerance(saved.role))) { currentUser = saved; showAdmin(); }
})();

// --- Statistiques ---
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
      const formations = await supaGet('formations', 'select=id');
      document.getElementById('stat-total-formations').textContent = formations.length;
    } catch (e) { document.getElementById('stat-total-formations').textContent = '—'; }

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

// --- Gestion des agents ---
async function loadAgents() {
  try {
    let agentsList;
    let coursDispo = true;
    try {
      agentsList = await supaGet('agents', 'select=id,nom,prenom,role,specialisations,actif,cours1,cours2&order=nom.asc,prenom.asc');
    } catch (e) {
      // Colonnes cours1/cours2 absentes (12_migration_cours.sql pas exécutée) : la gérance reste accessible
      console.error('Colonnes cours1/cours2 introuvables — exécute 12_migration_cours.sql. Le blocage de promotion est désactivé en attendant.', e);
      coursDispo = false;
      agentsList = await supaGet('agents', 'select=id,nom,prenom,role,specialisations,actif&order=nom.asc,prenom.asc');
    }
    const tbody = document.getElementById('agents-body');
    tbody.innerHTML = '';
    const editable = can('gerer_agents');
    agentsList.forEach(a => {
      const tr = document.createElement('tr');
      const options = ROLE_ORDER.map(r => `<option value="${r}"${a.role === r ? ' selected' : ''}>${ROLE_LABELS[r]}</option>`).join('');
      const isEnqueteur = Array.isArray(a.specialisations) && a.specialisations.includes('enquete');
      const isFormateur = Array.isArray(a.specialisations) && a.specialisations.includes('formateur');
      const isFormateurSup = Array.isArray(a.specialisations) && a.specialisations.includes('formateur_sup');
      const coursCell = (champ) => !coursDispo
        ? '<td style="text-align:center;color:var(--text-light);">—</td>'
        : editable
          ? `<td style="text-align:center;"><input type="checkbox" class="cours-check" data-id="${a.id}" data-cours="${champ}"${a[champ] ? ' checked' : ''}></td>`
          : `<td style="text-align:center;">${boolBadge(a[champ])}</td>`;
      tr.innerHTML = editable ? `
        <td>${agentChip(a.prenom, a.nom)}</td>
        <td><span class="role-badge ${a.role}">${ROLE_LABELS[a.role] || a.role}</span></td>
        <td><select class="role-select" data-id="${a.id}">${options}</select></td>
        <td style="text-align:center;"><input type="checkbox" class="specialisation-check" data-id="${a.id}"${isEnqueteur ? ' checked' : ''}></td>
        <td style="text-align:center;"><input type="checkbox" class="formateur-check" data-id="${a.id}"${isFormateur ? ' checked' : ''}></td>
        <td style="text-align:center;"><input type="checkbox" class="formateur-sup-check" data-id="${a.id}"${isFormateurSup ? ' checked' : ''}></td>
        ${coursCell('cours1')}
        ${coursCell('cours2')}
        <td><button class="btn-toggle-actif ${a.actif ? '' : 'inactif'}" data-id="${a.id}" data-actif="${a.actif}">${a.actif ? 'Actif' : 'Désactivé'}</button></td>
        <td><button class="btn-delete-agent" data-id="${a.id}" data-nom="${escapeHtml(a.prenom)} ${escapeHtml(a.nom)}">Supprimer</button></td>` : `
        <td>${agentChip(a.prenom, a.nom)}</td>
        <td><span class="role-badge ${a.role}">${ROLE_LABELS[a.role] || a.role}</span></td>
        <td colspan="4" style="color:var(--text-light);">Lecture seule — permission "Gérer les agents" requise</td>
        ${coursCell('cours1')}
        ${coursCell('cours2')}
        <td colspan="2"></td>`;
      tbody.appendChild(tr);
    });
    if (!editable) return;

    if (!coursDispo) {
      const warn = document.createElement('tr');
      warn.innerHTML = '<td colspan="10" style="color:var(--text-light);">Colonnes cours1/cours2 introuvables — exécute 12_migration_cours.sql. En attendant, les promotions ne sont pas bloquées.</td>';
      tbody.appendChild(warn);
    }

    tbody.querySelectorAll('.role-select').forEach(sel => {
      sel.addEventListener('change', async () => {
        const id = sel.dataset.id;
        const role = sel.value;
        const agent = agentsList.find(x => x.id === id);
        const nomAgent = agent ? `${agent.prenom} ${agent.nom}` : id;
        const ancienRole = agent ? agent.role : null;

        // Promotion = passage à un grade supérieur : Cours 1 ET Cours 2 doivent être validés
        const estPromotion = ancienRole && ROLE_ORDER.indexOf(role) > ROLE_ORDER.indexOf(ancienRole);
        if (coursDispo && estPromotion && !(agent && agent.cours1 && agent.cours2)) {
          const manquants = [!(agent && agent.cours1) && 'Cours 1', !(agent && agent.cours2) && 'Cours 2'].filter(Boolean).join(' + ');
          alert(`Promotion refusée : ${nomAgent} n'a pas validé tous les cours (manquant : ${manquants}).`);
          logAdmin('agent.promotion_bloquee', nomAgent, { de: ancienRole, vers: role, manquants });
          sel.value = ancienRole;
          return;
        }

        try {
          await supaPatch('agents', `id=eq.${id}`, { role }, true);
          logAdmin('agent.role_change', nomAgent, { ancien: ancienRole, nouveau: role });
          if (currentUser && id === currentUser.id) {
            currentUser.role = role;
            saveSession(SESSION_KEY, currentUser);
          }
          loadAgents();
        } catch (e) { console.error(e); sel.value = ancienRole; }
      });
    });

    tbody.querySelectorAll('.cours-check').forEach(chk => {
      chk.addEventListener('change', async () => {
        const agent = agentsList.find(x => x.id === chk.dataset.id);
        if (!agent) return;
        const champ = chk.dataset.cours;
        const maj = { [champ]: chk.checked, cours_maj_par: `${currentUser.prenom} ${currentUser.nom}`, cours_maj_at: new Date().toISOString() };
        try {
          await supaPatch('agents', `id=eq.${agent.id}`, maj, true);
          agent[champ] = chk.checked;
          logAdmin('agent.cours', `${agent.prenom} ${agent.nom}`, { cours: champ === 'cours1' ? 'Cours 1' : 'Cours 2', valide: chk.checked });
        } catch (e) { console.error(e); chk.checked = !chk.checked; }
      });
    });

    tbody.querySelectorAll('.specialisation-check').forEach(chk => {
      chk.addEventListener('change', async () => {
        const id = chk.dataset.id;
        const agent = agentsList.find(x => x.id === id);
        const nomAgent = agent ? `${agent.prenom} ${agent.nom}` : id;
        try {
          const autres = (agent && Array.isArray(agent.specialisations) ? agent.specialisations : []).filter(x => x !== 'enquete');
          const specs = chk.checked ? [...autres, 'enquete'] : autres;
          await supaPatch('agents', `id=eq.${id}`, { specialisations: specs }, true);
          if (agent) agent.specialisations = specs;
          logAdmin('agent.specialisation', nomAgent, { enqueteur: chk.checked });
        } catch (e) { console.error(e); }
      });
    });

    tbody.querySelectorAll('.formateur-check').forEach(chk => {
      chk.addEventListener('change', async () => {
        const id = chk.dataset.id;
        const agent = agentsList.find(x => x.id === id);
        const nomAgent = agent ? `${agent.prenom} ${agent.nom}` : id;
        try {
          const autres = (agent && Array.isArray(agent.specialisations) ? agent.specialisations : []).filter(x => x !== 'formateur');
          const specs = chk.checked ? [...autres, 'formateur'] : autres;
          await supaPatch('agents', `id=eq.${id}`, { specialisations: specs }, true);
          if (agent) agent.specialisations = specs;
          logAdmin('agent.formateur', nomAgent, { formateur: chk.checked });
        } catch (e) { console.error(e); chk.checked = !chk.checked; }
      });
    });

    tbody.querySelectorAll('.formateur-sup-check').forEach(chk => {
      chk.addEventListener('change', async () => {
        const id = chk.dataset.id;
        const agent = agentsList.find(x => x.id === id);
        const nomAgent = agent ? `${agent.prenom} ${agent.nom}` : id;
        try {
          const autres = (agent && Array.isArray(agent.specialisations) ? agent.specialisations : []).filter(x => x !== 'formateur_sup');
          const specs = chk.checked ? [...autres, 'formateur_sup'] : autres;
          await supaPatch('agents', `id=eq.${id}`, { specialisations: specs }, true);
          if (agent) agent.specialisations = specs;
          logAdmin('agent.formateur_sup', nomAgent, { formateur_sup: chk.checked });
        } catch (e) { console.error(e); chk.checked = !chk.checked; }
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
        if (!confirm(`Supprimer définitivement l'agent ${btn.dataset.nom} ? Ses amendes déjà émises seront conservées (sans agent associé).`)) return;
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

// --- Sélecteurs d'agent partagés (Comptabilité / Service) ---
async function populateAgentSelects() {
  try {
    const agentsList = await supaGet('agents', 'select=id,nom,prenom&order=nom.asc,prenom.asc');
    ['compta-agent', 'service-agent', 'log-agent'].forEach(id => {
      const sel = document.getElementById(id);
      sel.innerHTML = '<option value="all">Tous</option>';
      agentsList.forEach(a => {
        sel.insertAdjacentHTML('beforeend', `<option value="${a.id}">${escapeHtml(a.prenom)} ${escapeHtml(a.nom)}</option>`);
      });
    });
  } catch (e) { console.error(e); }
}

// --- Bornes de période partagées ---
function getPeriodRange(period) {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'today') return { start: startOfDay, end: null };
  if (period === 'week') {
    const dayIdx = (now.getDay() + 6) % 7; // lundi = 0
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

// --- Comptabilité ---
document.getElementById('compta-refresh').addEventListener('click', () => loadCompta());

async function loadCompta() {
  try {
    const { start, end } = getPeriodRange(document.getElementById('compta-periode').value);
    const agentFilter = document.getElementById('compta-agent').value;
    const categorieFilter = document.getElementById('compta-categorie').value;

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

    const CAT_LABELS = { mineur: 'Délits mineurs', majeur: 'Délits majeurs', crime: 'Crimes' };
    const parCategorie = {};
    rows.forEach(r => {
      const cat = (r.articles_code_penal && r.articles_code_penal.categorie) || 'inconnue';
      if (!parCategorie[cat]) parCategorie[cat] = { count: 0, collecte: 0, impaye: 0 };
      parCategorie[cat].count += 1;
      if (r.paye) parCategorie[cat].collecte += r.montant; else parCategorie[cat].impaye += r.montant;
    });
    const catBody = document.getElementById('compta-categories-body');
    catBody.innerHTML = '';
    Object.entries(parCategorie).forEach(([cat, row]) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${CAT_LABELS[cat] || cat}</td>
        <td>${row.count}</td>
        <td>${formatRyos(row.collecte)}</td>
        <td>${formatRyos(row.impaye)}</td>`;
      catBody.appendChild(tr);
    });
    if (Object.keys(parCategorie).length === 0) catBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-light);">Aucune donnée sur cette période</td></tr>';
  } catch (e) { console.error(e); }
}

// --- Historique des services ---
document.getElementById('service-refresh').addEventListener('click', () => loadServiceHistorique());

function formatDuree(ms) {
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h${m.toString().padStart(2, '0')}` : `${m} min`;
}

async function loadServiceHistorique() {
  try {
    const { start, end } = getPeriodRange(document.getElementById('service-periode').value);
    const agentFilter = document.getElementById('service-agent').value;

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
  } catch (e) { console.error(e); }

  await loadPostesGestion();
  await loadServiceDetail();
}

// --- Gestion en direct (mettre/retirer un agent du service, comme seimei) ---
async function loadPostesGestion() {
  const tbody = document.getElementById('postes-admin-body');
  if (!tbody) return;
  try {
    const agentsList = await supaGet('agents', 'select=id,nom,prenom&order=nom.asc,prenom.asc');
    const postesActifs = await supaGet('postes', 'actif=eq.true&select=id,agent_id,debut');
    const posteMap = {};
    postesActifs.forEach(p => { posteMap[p.agent_id] = p; });

    tbody.innerHTML = '';
    agentsList.forEach(a => {
      const poste = posteMap[a.id];
      const enPoste = !!poste;
      const depuis = enPoste ? new Date(poste.debut).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—';
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${agentChip(a.prenom, a.nom)}</td>
        <td>${enPoste ? '<span class="badge-actif en-cours">En service</span>' : '<span class="badge-actif termine">Hors service</span>'}</td>
        <td>${depuis}</td>
        <td>${enPoste
          ? `<button class="btn-action retirer-poste" data-poste-id="${poste.id}" data-nom="${escapeHtml(a.prenom)} ${escapeHtml(a.nom)}">Retirer du service</button>`
          : `<button class="btn-action mettre-poste" data-agent-id="${a.id}" data-nom="${escapeHtml(a.prenom)} ${escapeHtml(a.nom)}">Mettre en service</button>`}</td>`;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('.retirer-poste').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await supaPatch('postes', `id=eq.${btn.dataset.posteId}`, { actif: false, fin: new Date().toISOString(), force_par: currentUser.id }, true);
          logAdmin('service.retrait_force', btn.dataset.nom);
          await loadServiceHistorique();
        } catch (e) { console.error(e); btn.disabled = false; }
      });
    });

    tbody.querySelectorAll('.mettre-poste').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await supaPost('postes', { agent_id: btn.dataset.agentId, debut: new Date().toISOString(), actif: true, force_par: currentUser.id }, true);
          logAdmin('service.ajout_force', btn.dataset.nom);
          await loadServiceHistorique();
        } catch (e) { console.error(e); btn.disabled = false; }
      });
    });
  } catch (e) { console.error(e); }
}

// --- Détail des services (correction début/fin, suppression, comme seimei) ---
let serviceDetailCache = [];
let serviceDetailEditingId = null;

function toDatetimeLocal(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function loadServiceDetail() {
  const tbody = document.getElementById('service-detail-body');
  if (!tbody) return;
  try {
    const { start, end } = getPeriodRange(document.getElementById('service-periode').value);
    const agentFilter = document.getElementById('service-agent').value;
    let query = 'select=*,agents!postes_agent_id_fkey(nom,prenom)&order=debut.desc&limit=100';
    if (start) query += `&debut=gte.${start.toISOString()}`;
    if (end) query += `&debut=lt.${end.toISOString()}`;
    if (agentFilter !== 'all') query += `&agent_id=eq.${agentFilter}`;
    serviceDetailCache = await supaGet('postes', query);
    serviceDetailEditingId = null;
    renderServiceDetail();
  } catch (e) { console.error(e); }
}

function renderServiceDetail() {
  const tbody = document.getElementById('service-detail-body');
  const postes = serviceDetailCache;
  tbody.innerHTML = '';
  if (postes.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-row">Aucun service enregistré sur cette période</td></tr>';
    return;
  }

  postes.forEach(p => {
    const nomAgent = p.agents ? `${p.agents.prenom} ${p.agents.nom}` : 'Agent supprimé';
    const debut = new Date(p.debut);
    const fin = p.fin ? new Date(p.fin) : null;
    const dureeMin = Math.round(((fin || new Date()) - debut) / 60000);
    const tr = document.createElement('tr');

    if (serviceDetailEditingId === p.id) {
      tr.innerHTML = `
        <td>${escapeHtml(nomAgent)}</td>
        <td colspan="2"><input type="datetime-local" class="inline-input detail-edit-debut" value="${toDatetimeLocal(debut)}"></td>
        <td><input type="datetime-local" class="inline-input detail-edit-fin" value="${fin ? toDatetimeLocal(fin) : ''}"></td>
        <td colspan="2"><span class="info-text" style="margin:0">Vide = service en cours</span></td>
        <td>
          <button class="btn-sm btn-detail-valider" data-id="${p.id}">Valider</button>
          <button class="btn-sm btn-detail-annuler">Annuler</button>
        </td>`;
    } else {
      const date = debut.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' });
      const heureDebut = debut.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const heureFin = fin ? fin.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—';
      const duree = formatDuree(dureeMin * 60000);
      const statut = p.actif ? '<span class="badge-actif en-cours">En cours</span>' : '<span class="badge-actif termine">Terminé</span>';
      tr.innerHTML = `
        <td>${escapeHtml(nomAgent)}</td>
        <td>${date}</td>
        <td>${heureDebut}</td>
        <td>${heureFin}</td>
        <td>${duree}</td>
        <td>${statut}</td>
        <td>
          <button class="btn-sm btn-poste-modifier" data-id="${p.id}">Modifier</button>
          <button class="btn-sm btn-poste-delete" data-id="${p.id}" data-nom="${escapeHtml(nomAgent)}" data-duree="${duree}">Supprimer</button>
        </td>`;
    }
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll('.btn-poste-modifier').forEach(btn => {
    btn.addEventListener('click', () => { serviceDetailEditingId = btn.dataset.id; renderServiceDetail(); });
  });
  tbody.querySelectorAll('.btn-detail-annuler').forEach(btn => {
    btn.addEventListener('click', () => { serviceDetailEditingId = null; renderServiceDetail(); });
  });
  tbody.querySelectorAll('.btn-detail-valider').forEach(btn => {
    btn.addEventListener('click', async () => {
      const tr = btn.closest('tr');
      const debutVal = tr.querySelector('.detail-edit-debut').value;
      const finVal = tr.querySelector('.detail-edit-fin').value;
      if (!debutVal) { alert('La date de début est obligatoire.'); return; }
      const nouveauDebut = new Date(debutVal);
      const nouveauFin = finVal ? new Date(finVal) : null;
      if (nouveauFin && nouveauFin <= nouveauDebut) { alert('La fin doit être après le début.'); return; }
      const posteOriginal = serviceDetailCache.find(p => p.id === btn.dataset.id);
      const nomAgentEdit = posteOriginal && posteOriginal.agents ? `${posteOriginal.agents.prenom} ${posteOriginal.agents.nom}` : btn.dataset.id;
      btn.disabled = true;
      try {
        await supaPatch('postes', `id=eq.${btn.dataset.id}`, {
          debut: nouveauDebut.toISOString(),
          fin: nouveauFin ? nouveauFin.toISOString() : null,
          actif: !nouveauFin
        }, true);
        logAdmin('service.modification', nomAgentEdit, { debut: nouveauDebut.toISOString(), fin: nouveauFin ? nouveauFin.toISOString() : null });
        await loadServiceHistorique();
      } catch (e) { console.error(e); alert('Erreur lors de la modification du service.'); btn.disabled = false; }
    });
  });
  tbody.querySelectorAll('.btn-poste-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm(`Supprimer ce service de ${btn.dataset.nom} (${btn.dataset.duree}) ?\n\nAction définitive.`)) return;
      btn.disabled = true;
      try {
        await supaDelete('postes', `id=eq.${btn.dataset.id}`);
        logAdmin('service.suppression', btn.dataset.nom, { duree: btn.dataset.duree });
        await loadServiceHistorique();
      } catch (e) { console.error(e); btn.disabled = false; }
    });
  });
}

// --- Tableau des permissions (édition par grade) ---
async function loadPermissionsTable() {
  const head = document.getElementById('permissions-table-head');
  const body = document.getElementById('permissions-table-body');
  head.innerHTML = '<th>Action</th>' + ROLE_ORDER.map(r => `<th>${ROLE_LABELS[r]}</th>`).join('');

  let rows = [];
  let tableMissing = false;
  try {
    rows = await supaGet('permissions', 'select=*');
    if (rows.length === 0) tableMissing = true;
  } catch (e) { tableMissing = true; }

  const current = {};
  ROLE_ORDER.forEach(r => { current[r] = { ...PERMISSION_DEFAULTS }; });
  if (ADMIN_ROLES.includes('co_gerant')) { current.co_gerant.acces_formations = true; current.co_gerant.acces_gerance = true; current.co_gerant.gerer_agents = true; current.co_gerant.supprimer_infraction = true; }
  current.gerant = { emettre_amende: true, marquer_paye: true, supprimer_infraction: true, acces_dossiers: true, acces_formations: true, acces_gerance: true, gerer_agents: true };
  rows.forEach(r => { if (current[r.role]) current[r.role][r.action] = r.allowed; });

  body.innerHTML = '';
  if (tableMissing) {
    body.innerHTML = `<tr><td colspan="${ROLE_ORDER.length + 1}" style="color:var(--text-light);">Table "permissions" pas encore créée — exécute db_export/10_migration_permissions.sql. En attendant, l'ancien comportement figé est utilisé (co-gérant/gérant = accès complet).</td></tr>`;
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
        alert('Erreur : la table "permissions" n\'existe peut-être pas encore. Exécute db_export/10_migration_permissions.sql.');
      }
    });
  });
}

// --- Journal (affichage, table "logs") ---
document.getElementById('log-refresh').addEventListener('click', () => loadLogs());

function populateLogTypeSelect() {
  const sel = document.getElementById('log-type');
  if (sel.options.length > 1) return; // déjà rempli
  Object.entries(ACTION_LABELS).forEach(([key, label]) => {
    sel.insertAdjacentHTML('beforeend', `<option value="${key}">${escapeHtml(label)}</option>`);
  });
}

async function loadLogs() {
  const tbody = document.getElementById('logs-body');
  const hint = document.getElementById('logs-missing-hint');
  if (!tbody) return;
  populateLogTypeSelect();
  hint.style.display = 'none';

  try {
    const { start, end } = getPeriodRange(document.getElementById('log-periode').value);
    const agentFilter = document.getElementById('log-agent').value;
    const typeFilter = document.getElementById('log-type').value;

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
    hint.style.display = 'block';
    hint.textContent = `Erreur de chargement du journal : ${e.raw || e.message || e}. Vérifie que db_export/11_migration_logs.sql a bien été exécuté.`;
  }
}

// =====================================================================
// --- Gestion des formations (catalogue de types + répartition) ---
// =====================================================================
// Le catalogue des types se gère désormais depuis le registre (app.js,
// réservé aux formateurs haut gradés) — la gérance se contente de lire
// la table pour nommer les types dans les tableaux de répartition.
let formationTypesAdminCache = [];

async function loadFormationsAdmin() {
  const hint = document.getElementById('formation-types-missing-hint');
  try {
    const [types, formations] = await Promise.all([
      supaGet('formation_types', 'select=*&order=ordre.asc,nom.asc'),
      supaGet('formations', 'select=id,statut,type_id,participants,created_by,agents(nom,prenom)')
    ]);
    formationTypesAdminCache = types;
    hint.style.display = 'none';
    renderFormationStats(types, formations);
  } catch (e) {
    console.error('Module formations indisponible (migration_formations.sql pas encore exécutée ?)', e);
    hint.style.display = 'block';
  }
}

function renderFormationStats(types, formations) {
  const byStatut = { ouvert: 0, en_cours: 0, clos: 0, annule: 0 };
  let totalParticipations = 0;
  let totalValidations = 0;
  const parType = {};
  const parFormateur = {};
  const parAgent = {};

  formations.forEach(f => {
    byStatut[f.statut] = (byStatut[f.statut] || 0) + 1;

    const typeKey = f.type_id || '__sans_type__';
    if (!parType[typeKey]) {
      parType[typeKey] = { nom: f.type_id ? ((types.find(t => t.id === f.type_id) || {}).nom || 'Type supprimé') : 'Sans type', total: 0, ouvert: 0, en_cours: 0, clos: 0, annule: 0 };
    }
    parType[typeKey].total++;
    parType[typeKey][f.statut] = (parType[typeKey][f.statut] || 0) + 1;

    const formateurNom = f.agents ? `${f.agents.prenom} ${f.agents.nom}` : 'Agent supprimé';
    const formateurKey = f.created_by || formateurNom;
    if (!parFormateur[formateurKey]) parFormateur[formateurKey] = { nom: formateurNom, formations: 0, participants: 0 };
    parFormateur[formateurKey].formations++;

    const participants = Array.isArray(f.participants) ? f.participants : [];
    parFormateur[formateurKey].participants += participants.length;
    totalParticipations += participants.length;

    participants.forEach(p => {
      if (!parAgent[p.agent_id]) parAgent[p.agent_id] = { nom: p.nom_complet, suivies: 0, valide: 0, echoue: 0, en_attente: 0 };
      parAgent[p.agent_id].suivies++;
      const resultat = p.resultat || 'en_attente';
      parAgent[p.agent_id][resultat] = (parAgent[p.agent_id][resultat] || 0) + 1;
      if (resultat === 'valide') totalValidations++;
    });
  });

  document.getElementById('fstat-planifiees').textContent = byStatut.ouvert;
  document.getElementById('fstat-en-cours').textContent = byStatut.en_cours;
  document.getElementById('fstat-terminees').textContent = byStatut.clos;
  document.getElementById('fstat-annulees').textContent = byStatut.annule;
  document.getElementById('fstat-participations').textContent = totalParticipations;
  document.getElementById('fstat-validations').textContent = totalValidations;

  const typeBody = document.getElementById('formation-par-type-body');
  const typeRows = Object.values(parType).sort((a, b) => b.total - a.total);
  typeBody.innerHTML = typeRows.length === 0
    ? '<tr><td colspan="6" class="empty-row">Aucune formation pour le moment</td></tr>'
    : typeRows.map(t => `
      <tr>
        <td>${escapeHtml(t.nom)}</td>
        <td>${t.total}</td>
        <td>${t.ouvert || 0}</td>
        <td>${t.en_cours || 0}</td>
        <td>${t.clos || 0}</td>
        <td>${t.annule || 0}</td>
      </tr>`).join('');

  const formateurBody = document.getElementById('formation-par-formateur-body');
  const formateurRows = Object.values(parFormateur).sort((a, b) => b.formations - a.formations);
  formateurBody.innerHTML = formateurRows.length === 0
    ? '<tr><td colspan="3" class="empty-row">Aucune formation pour le moment</td></tr>'
    : formateurRows.map(f => `
      <tr>
        <td>${escapeHtml(f.nom)}</td>
        <td>${f.formations}</td>
        <td>${f.participants}</td>
      </tr>`).join('');

  const agentBody = document.getElementById('formation-par-agent-body');
  const agentRows = Object.values(parAgent).sort((a, b) => b.suivies - a.suivies);
  agentBody.innerHTML = agentRows.length === 0
    ? '<tr><td colspan="5" class="empty-row">Aucun participant renseigné pour le moment (ancien format de formations sans liste de participants)</td></tr>'
    : agentRows.map(a => `
      <tr>
        <td>${escapeHtml(a.nom)}</td>
        <td>${a.suivies}</td>
        <td>${a.valide || 0}</td>
        <td>${a.echoue || 0}</td>
        <td>${a.en_attente || 0}</td>
      </tr>`).join('');
}

initThemeToggle();
