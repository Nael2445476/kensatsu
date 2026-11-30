lementById('logout-btn').addEventListener('click', () => {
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
    const agentsList = await supaGet('agents', 'select=id,nom,prenom,role,specialisations,actif&order=nom.asc,prenom.asc');
    const tbody = document.getElementById('agents-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    const editable = can('gerer_agents');
    agentsList.forEach(a => {
      const tr = document.createElement('tr');
      const options = ROLE_ORDER.map(r => `<option value="${r}"${a.role === r ? ' selected' : ''}>${ROLE_LABELS[r]}</option>`).join('');
      const isEnqueteur = Array.isArray(a.specialisations) && a.specialisations.includes('enquete');
      tr.innerHTML = editable ? `
        <td>${agentChip(a.prenom, a.nom)}</td>
        <td><span class="role-badge ${a.role}">${ROLE_LABELS[a.role] || a.role}</span></td>
        <td><select class="role-select" data-id="${a.id}">${options}</select></td>
        <td style="text-align:center;"><input type="checkbox" class="specialisation-check" data-id="${a.id}"${isEnqueteur ? ' checked' : ''}></td>
        <td><button class="btn-toggle-actif ${a.actif ? '' : 'inactif'}" data-id="${a.id}" data-actif="${a.actif}">${a.actif ? 'Actif' : 'Désactivé'}</button></td>
        <td><button class="btn-delete-agent" data-id="${a.id}" data-nom="${escapeHtml(a.prenom)} ${escapeHtml(a.nom)}">Supprimer</button></td>` : `
        <td>${agentChip(a.prenom, a.nom)}</td>
        <td><span class="role-badge ${a.role}">${ROLE_LABELS[a.role] || a.role}</span></td>
        <td colspan="4" style="color:var(--text-light);">Lecture seule — permission "Gérer les agents" requise</td>`;
      tbody.appendChild(tr);
    });
    if (!editable) return;

    tbody.querySelectorAll('.role-select').forEach(sel => {
      sel.addEventListener('change', async () => {
        const id = sel.dataset.id;
        const role = sel.value;
        try {
          await supaPatch('agents', `id=eq.${id}`, { role }, true);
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
        try {
          await supaPatch('agents', `id=eq.${id}`, { specialisations: chk.checked ? ['enquete'] : [] }, true);
        } catch (e) { console.error(e); }
      });
    });

    tbody.querySelectorAll('.btn-toggle-actif').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const nowActif = btn.dataset.actif === 'true';
        try {
          await supaPatch('agents', `id=eq.${id}`, { actif: !nowActif }, true);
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
    ['compta-agent', 'service-agent'].forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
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
const comptaRefreshEl = document.getElementById('compta-refresh');
if (comptaRefreshEl) comptaRefreshEl.addEventListener('click', () => loadCompta());

async function loadCompta() {
  try {
    const periodeEl = document.getElementById('compta-periode');
    const agentEl = document.getElementById('compta-agent');
    const catEl = document.getElementById('compta-categorie');
    const { start, end } = getPeriodRange(periodeEl ? periodeEl.value : 'week');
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
    
    const totalEl = document.getElementById('compta-total');
    const collecteEl = document.getElementById('compta-collecte');
    const impayeEl = document.getElementById('compta-impaye');
    const emisEl = document.getElementById('compta-emis');

    if (totalEl) totalEl.textContent = rows.length;
    if (collecteEl) collecteEl.textContent = formatRyos(collecte);
    if (impayeEl) impayeEl.textContent = formatRyos(impaye);
    if (emisEl) emisEl.textContent = formatRyos(collecte + impaye);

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

    const CAT_LABELS = { mineur: 'Délits mineurs', majeur: 'Délits majeurs', crime: 'Crimes' };
    const parCategorie = {};
    rows.forEach(r => {
      const cat = (r.articles_code_penal && r.articles_code_penal.categorie) || 'inconnue';
      if (!parCategorie[cat]) parCategorie[cat] = { count: 0, collecte: 0, impaye: 0 };
      parCategorie[cat].count += 1;
      if (r.paye) parCategorie[cat].collecte += r.montant; else parCategorie[cat].impaye += r.montant;
    });
    const catBody = document.getElementById('compta-categories-body');
    if (catBody) {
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
    }
  } catch (e) { console.error(e); }
}

// --- Historique des services ---
const serviceRefreshEl = document.getElementById('service-refresh');
if (serviceRefreshEl) serviceRefreshEl.addEventListener('click', () => loadServiceHistorique());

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
    const { start, end } = getPeriodRange(periodeEl ? periodeEl.value : 'week');
    const agentFilter = agentEl ? agentEl.value : 'all';

    let query = 'select=*,agents!postes_agent_id_fkey(nom,prenom)&order=debut.desc';
    if (start) query += `&debut=gte.${start.toISOString()}`;
    if (end) query += `&debut=lt.${end.toISOString()}`;
    if (agentFilter !== 'all') query += `&agent_id=eq.${agentFilter}`;

    const rows = await supaGet('postes', query);
    const now = Date.now();

    const enCoursEl = document.getElementById('service-en-cours');
    const totalPostesEl = document.getElementById('service-total-postes');
    const totalTempsEl = document.getElementById('service-total-temps');

    if (enCoursEl) enCoursEl.textContent = rows.filter(r => r.actif).length;
    if (totalPostesEl) totalPostesEl.textContent = rows.length;
    const totalMs = rows.reduce((s, r) => s + ((r.fin ? new Date(r.fin).getTime() : now) - new Date(r.debut).getTime()), 0);
    if (totalTempsEl) totalTempsEl.textContent = formatDuree(totalMs);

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
