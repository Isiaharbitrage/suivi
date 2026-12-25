import { firebaseConfig, autoAuth, coachingConfig, COACH_EMAIL } from './firebase-config.js';
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, addDoc, updateDoc, deleteDoc, setDoc,
  onSnapshot, query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* ---------------- Firebase init ---------------- */
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

/* ---------------- State ---------------- */
let currentUser = null;
let matches = [];
let observations = [];
let finances = [];
let objectifs = { moyenne: ['', '', '', '', ''], resultat: ['', '', '', '', ''] };
let unsubMatches = null;
let unsubObs = null;
let unsubFinances = null;
let unsubObjectifs = null;
let currentView = 'dashboard';
let playByPlayMatchId = null;
let pbpReturnView = 'matches';
let pbpRows = [];
let pbpEvaluation = '';
let pbpSaveTimer = null;

const NIVEAUX = ["NM1", "LBWL", "CDF"];
const ROLES = ["CC", "Arbitre 2"];
const CDS_OPTIONS = ["CC", "IC", "INC", "CNC", "MC", "MEC", "G-CT-CJ", "SIMU"];
const TIMING_OPTIONS = ["QW", "PW", "CW", "IW"];
const NATURE_OPTIONS = ["Violation", "Faute"];
const VIOLATION_TYPES = ["REZ", "V-OUT", "V-MAR", "DRI", "E2", "LF", "GOAL", "24s", "8s", "3s", "AUTRE"];
const FAUTE_OFF_DEF = ["OFF", "DEF", "REB", "FT"];
const FAUTE_FT_TYPES = ["OFF", "DEF", "REB"];
const FAUTE_OFF_TYPES = ["ECR", "POU", "CHA-B", "CHA-S", "HEAD", "HOLD", "CROCH", "FL", "SIMU"];
const FAUTE_DEF_AOS = ["AOS", "nAOS"];
const FAUTE_DEF_TYPES = ["OBS", "POU", "HEAD", "HOLD", "CYL", "UIM", "HB", "DI", "FL"];
const INC_TYPES = ["R1", "R2"];
const MEC_TYPES = ["AK", "AT"];
const APPRECIATIONS = ["Performant", "Satisfaisant", "Insuffisant"];
const PBP_ROW_COUNT = 60;
const FINANCE_CATEGORIES = ["NM1", "LBWL", "CDF", "MA"];
const FINANCE_RECAP_ORDER = ["NM1", "LBWL", "MA", "CDF"];

/* ---------------- Connexion automatique en arrière-plan ---------------- */
const authScreen = document.getElementById('auth-screen');
const appRoot = document.getElementById('app');
const loadingText = document.getElementById('loading-text');

async function autoSignIn() {
  try {
    await signInWithEmailAndPassword(auth, autoAuth.email, autoAuth.password);
  } catch (err) {
    if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
      try {
        await createUserWithEmailAndPassword(auth, autoAuth.email, autoAuth.password);
      } catch (err2) {
        loadingText.textContent = "Erreur de connexion : " + err2.message;
      }
    } else {
      loadingText.textContent = "Erreur de connexion : " + err.message;
    }
  }
}
autoSignIn();

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (user) {
    authScreen.hidden = true;
    appRoot.hidden = false;
    subscribeData(user.uid);
  } else {
    authScreen.hidden = false;
    appRoot.hidden = true;
    if (unsubMatches) unsubMatches();
    if (unsubObs) unsubObs();
    if (unsubFinances) unsubFinances();
    if (unsubObjectifs) unsubObjectifs();
    matches = []; observations = []; finances = [];
    objectifs = { moyenne: ['', '', '', '', ''], resultat: ['', '', '', '', ''] };
  }
});

function subscribeData(uid) {
  const matchesQ = query(collection(db, 'users', uid, 'matches'), orderBy('date', 'desc'));
  unsubMatches = onSnapshot(matchesQ, (snap) => {
    matches = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderView();
  });
  const obsQ = query(collection(db, 'users', uid, 'observations'), orderBy('date', 'desc'));
  unsubObs = onSnapshot(obsQ, (snap) => {
    observations = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderView();
  });
  const financesQ = query(collection(db, 'users', uid, 'finances'), orderBy('date', 'desc'));
  unsubFinances = onSnapshot(financesQ, (snap) => {
    finances = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderView();
  });
  const objectifsRef = doc(db, 'users', uid, 'settings', 'objectifs');
  unsubObjectifs = onSnapshot(objectifsRef, (snap) => {
    if (snap.exists()) {
      const d = snap.data();
      objectifs = {
        moyenne: (d.moyenne && d.moyenne.length === 5) ? d.moyenne : ['', '', '', '', ''],
        resultat: (d.resultat && d.resultat.length === 5) ? d.resultat : ['', '', '', '', '']
      };
    }
    renderView();
  });
}

/* ---------------- Nav ---------------- */
document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    currentView = btn.dataset.view;
    setActiveNav(currentView);
    renderView();
  });
});

function setActiveNav(view) {
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
}

/* ---------------- Render dispatch ---------------- */
const viewRoot = document.getElementById('view-root');
function renderView() {
  if (!currentUser) return;
  if (currentView === 'dashboard') renderDashboard();
  else if (currentView === 'matches') renderMatches();
  else if (currentView === 'playbyplaylist') renderPlayByPlayList();
  else if (currentView === 'statanalytique') renderStatAnalytique();
  else if (currentView === 'observations') renderObservations();
  else if (currentView === 'stats') renderStats();
  else if (currentView === 'finance') renderFinance();
  // La vue 'playbyplay' (édition d'une fiche) n'est jamais re-rendue automatiquement :
  // elle utilise un état local (pbpRows) pour ne pas perdre la saisie en cours.
}

/* ---------------- Utils communs ---------------- */
function emptyPlayByPlayRows(n = PBP_ROW_COUNT) {
  return Array.from({ length: n }, () => ({
    clip: '', cds: '', timing: '', bonTiming: '', nature: '',
    violationType: '', fauteType: '', fauteOffType: '', fauteDefAos: '', fauteDefType: '',
    fauteFtType: '', gctcj: '', simu: '', incType: '', mecType: '', iotMeca: ''
  }));
}

function computePbpStats(rows) {
  const fautesSifflees = rows.filter(r => r.nature === 'Faute').length;
  const bons = rows.filter(r => r.cds === 'CC' || r.cds === 'CNC').length;
  const mauvais = rows.filter(r => r.cds === 'IC' || r.cds === 'MC' || (r.cds === 'INC' && r.incType !== 'R2')).length;
  const totalJuges = bons + mauvais;
  const pctBons = totalJuges ? Math.round((bons / totalJuges) * 100) : null;
  const timingsRenseignes = rows.filter(r => r.timing && r.bonTiming);
  const bonsTimings = timingsRenseignes.filter(r => r.bonTiming === 'Oui').length;
  const pctBonTiming = timingsRenseignes.length ? Math.round((bonsTimings / timingsRenseignes.length) * 100) : null;
  // Ratio CW : uniquement les CW dans le bon timing, puis CC (bon) contre IC/MC (mauvais)
  const cwBonTiming = rows.filter(r => r.timing === 'CW' && r.bonTiming === 'Oui');
  const bonsCW = cwBonTiming.filter(r => r.cds === 'CC').length;
  const mauvaisCW = cwBonTiming.filter(r => r.cds === 'IC' || r.cds === 'MC' || (r.cds === 'INC' && r.incType !== 'R2')).length;
  const totalCW = bonsCW + mauvaisCW;
  const pctBonCW = totalCW ? Math.round((bonsCW / totalCW) * 100) : null;
  const simuJuges = rows.filter(r => r.cds === 'SIMU' && r.simu);
  const goodSimu = simuJuges.filter(r => r.simu === 'GOOD').length;
  const badSimu = simuJuges.filter(r => r.simu === 'BAD').length;
  const pctGoodSimu = simuJuges.length ? Math.round((goodSimu / simuJuges.length) * 100) : null;
  return { fautesSifflees, bons, mauvais, pctBons, pctBonTiming, totalTimings: timingsRenseignes.length, bonsCW, mauvaisCW, pctBonCW, goodSimu, badSimu, pctGoodSimu };
}

function pbpDetailText(row) {
  if (row.cds === 'G-CT-CJ') return `G-CT-CJ${row.gctcj ? ' — ' + row.gctcj : ''}`;
  if (row.cds === 'SIMU') return `SIMU${row.simu ? ' — ' + row.simu : ''}`;
  if (row.cds === 'INC') return `INC${row.incType ? ' — ' + row.incType : ''}`;
  if (row.cds === 'MEC') return `MEC${row.mecType ? ' — ' + row.mecType : ''}`;
  if (row.nature === 'Violation') return `Violation${row.violationType ? ' — ' + row.violationType : ''}`;
  if (row.nature === 'Faute') {
    let s = 'Faute';
    if (row.fauteType) s += ' ' + row.fauteType;
    if (row.fauteType === 'FT' && row.fauteFtType) s += ' — ' + row.fauteFtType;
    if (row.fauteType === 'OFF' && row.fauteOffType) s += ' — ' + row.fauteOffType;
    if (row.fauteType === 'DEF') {
      if (row.fauteDefAos) s += ' ' + row.fauteDefAos;
      if (row.fauteDefType) s += ' — ' + row.fauteDefType;
    }
    return s;
  }
  return '';
}

function hasAnyData(row) {
  return !!(row.clip || row.cds || row.timing || row.nature || row.iotMeca);
}

/* ---------------- Dashboard ---------------- */
function renderDashboard() {
  const total = matches.length;
  const notes = matches.filter(m => m.note != null).map(m => Number(m.note));
  const avg = notes.length ? (notes.reduce((a, b) => a + b, 0) / notes.length) : null;
  const lastMatch = matches[0];

  const apprCounts = { Performant: 0, Satisfaisant: 0, Insuffisant: 0 };
  observations.forEach(o => { if (apprCounts[o.appreciation] != null) apprCounts[o.appreciation]++; });
  const preds = observations.filter(o => o.predictionNote != null).map(o => Number(o.predictionNote));
  const predAvg = preds.length ? (preds.reduce((a, b) => a + b, 0) / preds.length) : null;

  const travailItems = lastMatch
    ? [lastMatch.pointTravail1, lastMatch.pointTravail2, lastMatch.pointTravail3].filter(Boolean)
    : [];

  const ca = finances.reduce((sum, f) => sum + (Number(f.indemnites) || 0), 0);
  const chargesTotal = finances.reduce((sum, f) => sum + (Number(f.charges) || 0), 0);
  const benefice = ca - chargesTotal;

  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Tableau de bord</h2>
        <p class="view-sub">Vue d'ensemble de ta saison d'arbitrage.</p>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">Objectifs annuels</div>
      <div class="obj-frame" style="margin-bottom:20px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <span class="obs-section-label" style="margin:0;">Objectifs de moyen</span>
          <button class="btn-text" data-obj-cat="moyenne">Modifier</button>
        </div>
        <div class="obj-row" data-obj-cat="moyenne">${objectifsBoxesHtml('moyenne')}</div>
      </div>
      <div class="obj-frame">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <span class="obs-section-label" style="margin:0;">Objectifs de résultat</span>
          <button class="btn-text" data-obj-cat="resultat">Modifier</button>
        </div>
        <div class="obj-row" data-obj-cat="resultat">${objectifsBoxesHtml('resultat')}</div>
      </div>
    </div>

    <div class="stat-grid" style="grid-template-columns: repeat(3, 1fr);">
      <div class="stat-card">
        <div class="stat-label">Matchs arbitrés</div>
        <div class="stat-value">${total}</div>
        <div class="stat-sub">${total === 0 ? "aucun match enregistré" : "cette saison"}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Note moyenne</div>
        <div class="stat-value">${avg != null ? avg.toFixed(1) : '—'}<span style="font-size:14px;color:var(--text-faint)">/20</span></div>
        <div class="stat-sub">auto-évaluation</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Dernier match</div>
        <div class="stat-value" style="font-size:20px">${lastMatch ? formatDate(lastMatch.date) : '—'}</div>
        <div class="stat-sub">${lastMatch ? `${lastMatch.equipeA} – ${lastMatch.equipeB}` : "à venir"}</div>
      </div>
    </div>

    <div class="stat-grid" style="grid-template-columns: repeat(2, 1fr);">
      <div class="stat-card">
        <div class="stat-label">Chiffre d'affaires</div>
        <div class="stat-value" style="font-size:24px">${eur(ca)}</div>
        <div class="stat-sub">cette saison</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Bénéfice</div>
        <div class="stat-value" style="font-size:24px; color:${benefice >= 0 ? 'var(--positive)' : '#ff8f8f'}">${eur(benefice)}</div>
        <div class="stat-sub">chiffre d'affaires - charges</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">Évolution de ton auto-évaluation</div>
      ${renderChart(matches)}
    </div>

    <div class="panel">
      <div class="panel-title">Pistes de travail — dernier match rempli</div>
      ${lastMatch
        ? (travailItems.length
            ? `<p class="obs-text" style="margin-bottom:8px;">${escapeHtml(lastMatch.equipeA)} – ${escapeHtml(lastMatch.equipeB)} · ${formatDate(lastMatch.date)}</p>
               <ul style="margin:0; padding-left:18px; color:var(--text-muted); font-size:13.5px; line-height:1.8;">
                 ${travailItems.map(t => `<li>${escapeHtml(t)}</li>`).join('')}
               </ul>`
            : `<p class="obs-text">Aucun point à travailler renseigné sur ton dernier match.</p>`)
        : `<p class="obs-text">Ajoute un match pour voir apparaître tes pistes de travail ici.</p>`}
    </div>

    <div class="panel">
      <div class="panel-title">Répartition de tes observations</div>
      <div class="stat-grid" style="margin-bottom:0;">
        <div class="stat-card"><div class="stat-label">Performant</div><div class="stat-value" style="color:var(--positive)">${apprCounts.Performant}</div></div>
        <div class="stat-card"><div class="stat-label">Satisfaisant</div><div class="stat-value" style="color:var(--warning)">${apprCounts.Satisfaisant}</div></div>
        <div class="stat-card"><div class="stat-label">Insuffisant</div><div class="stat-value" style="color:#ff8f8f">${apprCounts.Insuffisant}</div></div>
        <div class="stat-card"><div class="stat-label">Prédiction moyenne</div><div class="stat-value">${predAvg != null ? predAvg.toFixed(1) : '—'}<span style="font-size:14px;color:var(--text-faint)">/20</span></div></div>
      </div>
    </div>
  `;
  document.querySelectorAll('[data-obj-cat]').forEach(el => {
    el.addEventListener('click', () => openObjectifsForm(el.dataset.objCat));
  });
}

function objectifsBoxesHtml(category) {
  const arr = objectifs[category];
  return arr.map((v, i) => `<div class="obj-box ${v ? 'filled' : ''}">${v ? escapeHtml(v) : `+ Objectif ${i + 1}`}</div>`).join('');
}

function openObjectifsForm(category) {
  const arr = objectifs[category];
  const label = category === 'moyenne' ? 'Objectifs de moyen' : 'Objectifs de résultat';
  const html = `
    <h3 class="modal-title">${label}</h3>
    <p class="modal-sub">Jusqu'à 5 objectifs pour la saison.</p>
    <form id="objectifs-form">
      <div class="form-grid">
        ${arr.map((v, i) => `<div class="form-field full"><label>Objectif ${i + 1}</label><input type="text" name="obj${i}" value="${escapeAttr(v)}"></div>`).join('')}
      </div>
      <div class="modal-actions">
        <div></div>
        <div class="modal-actions-right">
          <button type="button" class="btn btn-ghost" id="cancel-btn">Annuler</button>
          <button type="submit" class="btn btn-primary">Enregistrer</button>
        </div>
      </div>
    </form>
  `;
  openModal(html);
  document.getElementById('cancel-btn').addEventListener('click', closeModal);
  document.getElementById('objectifs-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const newArr = arr.map((_, i) => (fd.get('obj' + i) || '').trim());
    try {
      await setDoc(doc(db, 'users', currentUser.uid, 'settings', 'objectifs'), { ...objectifs, [category]: newArr }, { merge: true });
      showToast('Objectifs enregistrés.');
      closeModal();
    } catch (err) {
      alert("Erreur lors de l'enregistrement : " + err.message);
    }
  });
}

function renderChart(matchList) {
  const pts = matchList
    .filter(m => m.note != null)
    .slice()
    .sort((a, b) => (a.date > b.date ? 1 : -1));
  if (pts.length < 2) {
    return `<p class="obs-text">Renseigne une auto-évaluation sur au moins deux matchs pour voir ton évolution.</p>`;
  }
  const W = 900, H = 180, PAD = 20;
  const xs = pts.map((_, i) => PAD + (i * (W - PAD * 2)) / (pts.length - 1));
  const ys = pts.map(p => H - PAD - (Number(p.note) / 20) * (H - PAD * 2));
  const path = xs.map((x, i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${ys[i].toFixed(1)}`).join(' ');
  const dots = xs.map((x, i) => `<circle cx="${x.toFixed(1)}" cy="${ys[i].toFixed(1)}" r="3.5" fill="var(--accent)" />`).join('');
  return `
    <div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none">
        <line x1="${PAD}" y1="${H - PAD}" x2="${W - PAD}" y2="${H - PAD}" stroke="var(--border)" stroke-width="1"/>
        <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>
        ${dots}
      </svg>
      <div class="chart-caption"><span>${formatDate(pts[0].date)}</span><span>${formatDate(pts[pts.length - 1].date)}</span></div>
    </div>
  `;
}

/* ---------------- Matches view ---------------- */
function renderMatches() {
  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Mes matchs</h2>
        <p class="view-sub">${matches.length} match(s) enregistré(s).</p>
      </div>
      <button class="btn btn-primary" id="add-match-btn">Ajouter un match</button>
    </div>
    <div class="panel" style="padding:6px 16px;">
      ${matches.length ? matches.map(matchRowHtml).join('') : emptyState("Aucun match pour l'instant", "Ajoute ton premier match pour commencer le suivi de ta saison.")}
    </div>
  `;
  document.getElementById('add-match-btn').addEventListener('click', () => openMatchForm());
  document.querySelectorAll('.match-row').forEach(row => {
    row.addEventListener('click', () => openMatchForm(matches.find(m => m.id === row.dataset.id)));
  });
}

function matchRowHtml(m) {
  return `
    <div class="match-row" data-id="${m.id}">
      <div class="match-date">${formatDate(m.date)}</div>
      <div class="match-teams">${escapeHtml(m.equipeA)} – ${escapeHtml(m.equipeB)}<span class="lvl">${escapeHtml(m.niveau || '')} · ${escapeHtml(m.role || '')}</span></div>
      <div class="match-score">${m.scoreA ?? '–'} / ${m.scoreB ?? '–'}</div>
      <div class="badge-note">${m.note != null ? Number(m.note).toFixed(1) : '—'}<span style="font-size:9px;color:var(--text-faint)">/20</span></div>
      <div class="chev">›</div>
    </div>
  `;
}

function emptyState(title, sub) {
  return `<div class="empty"><strong>${title}</strong>${sub}</div>`;
}

function openMatchForm(existing) {
  const m = existing || {};
  const html = `
    <h3 class="modal-title">${existing ? 'Modifier le match' : 'Ajouter un match'}</h3>
    <p class="modal-sub">Détaille la rencontre pour pouvoir l'analyser ensuite.</p>
    <form id="match-form">
      <div class="form-grid">
        <div class="form-field"><label>Date</label><input type="date" name="date" required value="${m.date || ''}"></div>
        <div class="form-field"><label>Niveau</label>
          <select name="niveau" id="niveau-select">${NIVEAUX.map(n => `<option ${m.niveau === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </div>
        <div class="form-field"><label>Équipe A</label><input type="text" name="equipeA" required value="${m.equipeA || ''}"></div>
        <div class="form-field"><label>Équipe B</label><input type="text" name="equipeB" required value="${m.equipeB || ''}"></div>
        <div class="form-field"><label>Score A</label><input type="number" min="0" name="scoreA" value="${m.scoreA ?? ''}"></div>
        <div class="form-field"><label>Score B</label><input type="number" min="0" name="scoreB" value="${m.scoreB ?? ''}"></div>
        <div class="form-field"><label>Mon rôle</label>
          <select name="role">${ROLES.map(r => `<option ${m.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select>
        </div>
        <div class="form-field">
          <label>Auto-évaluation (0–20)</label>
          <div class="range-row">
            <input type="range" min="0" max="20" step="0.5" name="note" value="${m.note ?? 10}" id="note-range">
            <span class="range-value" id="note-range-value">${m.note ?? 10}</span>
          </div>
        </div>

        <div class="form-field"><label>Collègue</label><input type="text" name="collegue1" placeholder="Nom de l'arbitre" value="${m.collegue1 || ''}"></div>
        <div class="form-field" id="collegue2-field" ${(m.niveau === 'LBWL' || m.niveau === 'CDF') ? '' : 'style="display:none"'}>
          <label>Collègue 2</label><input type="text" name="collegue2" placeholder="Nom de l'arbitre" value="${m.collegue2 || ''}">
        </div>

        <div class="form-field full"><label>Point fort n°1</label><input type="text" name="pointFort1" value="${m.pointFort1 || ''}"></div>
        <div class="form-field full"><label>Point fort n°2</label><input type="text" name="pointFort2" value="${m.pointFort2 || ''}"></div>
        <div class="form-field full"><label>Point fort n°3</label><input type="text" name="pointFort3" value="${m.pointFort3 || ''}"></div>

        <div class="form-field full"><label>Point à travailler n°1</label><input type="text" name="pointTravail1" value="${m.pointTravail1 || ''}"></div>
        <div class="form-field full"><label>Point à travailler n°2</label><input type="text" name="pointTravail2" value="${m.pointTravail2 || ''}"></div>
        <div class="form-field full"><label>Point à travailler n°3</label><input type="text" name="pointTravail3" value="${m.pointTravail3 || ''}"></div>
      </div>

      ${existing ? `
        <button type="button" class="btn btn-block" id="open-pbp-btn" style="margin: 4px 0 18px; justify-content:center;">📋 Analyse play-by-play</button>
      ` : ''}

      <div class="modal-actions">
        <div>${existing ? `<button type="button" class="btn btn-ghost btn-danger" id="delete-match-btn">Supprimer</button>` : ''}</div>
        <div class="modal-actions-right">
          <button type="button" class="btn btn-ghost" id="cancel-btn">Annuler</button>
          <button type="submit" class="btn btn-primary">Enregistrer</button>
        </div>
      </div>
    </form>
  `;
  openModal(html);
  const rangeEl = document.getElementById('note-range');
  rangeEl.addEventListener('input', () => document.getElementById('note-range-value').textContent = rangeEl.value);
  document.getElementById('cancel-btn').addEventListener('click', closeModal);

  const niveauSelect = document.getElementById('niveau-select');
  niveauSelect.addEventListener('change', () => {
    document.getElementById('collegue2-field').style.display = (niveauSelect.value === 'LBWL' || niveauSelect.value === 'CDF') ? '' : 'none';
  });

  const pbpBtn = document.getElementById('open-pbp-btn');
  if (pbpBtn) pbpBtn.addEventListener('click', () => { closeModal(); openPlayByPlay(existing.id, 'matches'); });

  const delBtn = document.getElementById('delete-match-btn');
  if (delBtn) delBtn.addEventListener('click', async () => {
    if (confirm("Supprimer ce match ?")) {
      await deleteDoc(doc(db, 'users', currentUser.uid, 'matches', existing.id));
      closeModal(); showToast('Match supprimé.');
    }
  });
  document.getElementById('match-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const niveau = fd.get('niveau');
    const data = {
      date: fd.get('date'),
      niveau,
      equipeA: fd.get('equipeA').trim(),
      equipeB: fd.get('equipeB').trim(),
      scoreA: fd.get('scoreA') ? Number(fd.get('scoreA')) : null,
      scoreB: fd.get('scoreB') ? Number(fd.get('scoreB')) : null,
      role: fd.get('role'),
      note: Number(fd.get('note')),
      collegue1: (fd.get('collegue1') || '').trim(),
      collegue2: (niveau === 'LBWL' || niveau === 'CDF') ? (fd.get('collegue2') || '').trim() : '',
      pointFort1: fd.get('pointFort1').trim(),
      pointFort2: fd.get('pointFort2').trim(),
      pointFort3: fd.get('pointFort3').trim(),
      pointTravail1: fd.get('pointTravail1').trim(),
      pointTravail2: fd.get('pointTravail2').trim(),
      pointTravail3: fd.get('pointTravail3').trim(),
    };
    try {
      if (existing) {
        await updateDoc(doc(db, 'users', currentUser.uid, 'matches', existing.id), data);
        showToast('Match mis à jour.');
      } else {
        data.createdAt = serverTimestamp();
        data.playByPlay = emptyPlayByPlayRows();
        await addDoc(collection(db, 'users', currentUser.uid, 'matches'), data);
        showToast('Match ajouté.');
      }
      closeModal();
    } catch (err) {
      alert("Erreur lors de l'enregistrement : " + err.message);
    }
  });
}

/* ---------------- Liste play-by-play ---------------- */
function renderPlayByPlayList() {
  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Analyse play-by-play</h2>
        <p class="view-sub">Clique sur un match pour ouvrir sa fiche d'analyse.</p>
      </div>
    </div>
    <div class="panel" style="padding:6px 16px;">
      ${matches.length ? matches.map(pbpListRowHtml).join('') : emptyState("Aucun match pour l'instant", "Ajoute un match dans l'onglet « Mes matchs » pour pouvoir l'analyser ici.")}
    </div>
  `;
  document.querySelectorAll('.match-row').forEach(row => {
    row.addEventListener('click', () => openPlayByPlay(row.dataset.id, 'playbyplaylist'));
  });
}

function pbpListRowHtml(m) {
  const rows = m.playByPlay || [];
  const filledCount = rows.filter(hasAnyData).length;
  return `
    <div class="match-row" data-id="${m.id}" style="grid-template-columns: 84px 1fr 120px 28px;">
      <div class="match-date">${formatDate(m.date)}</div>
      <div class="match-teams">${escapeHtml(m.equipeA)} – ${escapeHtml(m.equipeB)}<span class="lvl">${escapeHtml(m.niveau || '')}</span></div>
      <div class="match-score" style="font-size:12.5px; color: var(--text-muted);">${filledCount > 0 ? `${filledCount} action(s)` : 'Vide'}</div>
      <div class="chev">›</div>
    </div>
  `;
}

/* ---------------- Play-by-play (édition d'une fiche) ---------------- */
function openPlayByPlay(matchId, returnView) {
  const m = matches.find(x => x.id === matchId);
  if (!m) return;
  playByPlayMatchId = matchId;
  pbpReturnView = returnView || 'matches';
  pbpRows = (m.playByPlay && m.playByPlay.length ? m.playByPlay : emptyPlayByPlayRows()).map(r => ({
    clip: '', cds: '', timing: '', bonTiming: '', nature: '', violationType: '', fauteType: '', fauteOffType: '', fauteDefAos: '', fauteDefType: '', fauteFtType: '', gctcj: '', simu: '', incType: '', mecType: '', iotMeca: '', ...r
  }));
  pbpEvaluation = (m.evaluation != null) ? m.evaluation : '';
  currentView = 'playbyplay';
  setActiveNav(pbpReturnView);
  renderPlayByPlayView();
}

function selHtml(rowIndex, field, options, value, placeholder) {
  return `<select data-i="${rowIndex}" data-f="${field}"><option value="">${placeholder || '—'}</option>${options.map(o => `<option value="${o}" ${value === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
}

function natureCascadeHtml(i, row) {
  if (row.nature === 'Violation') {
    return selHtml(i, 'violationType', VIOLATION_TYPES, row.violationType, 'Type');
  } else if (row.nature === 'Faute') {
    let html = selHtml(i, 'fauteType', FAUTE_OFF_DEF, row.fauteType, 'OFF / DEF');
    if (row.fauteType === 'FT') {
      html += selHtml(i, 'fauteFtType', FAUTE_FT_TYPES, row.fauteFtType, 'OFF / DEF / REB');
    } else if (row.fauteType === 'OFF') {
      html += selHtml(i, 'fauteOffType', FAUTE_OFF_TYPES, row.fauteOffType, 'Type');
    } else if (row.fauteType === 'DEF') {
      html += selHtml(i, 'fauteDefAos', FAUTE_DEF_AOS, row.fauteDefAos, 'AOS / nAOS');
      if (row.fauteDefAos) {
        html += selHtml(i, 'fauteDefType', FAUTE_DEF_TYPES, row.fauteDefType, 'Type');
      }
    }
    return html;
  }
  return '';
}

function pbpRowHtml(row, i) {
  const noWhistle = row.cds === 'CNC' || row.cds === 'INC' || row.cds === 'MEC';

  let detail = '';
  let natureCell = '';
  if (row.cds === 'G-CT-CJ') {
    detail = selHtml(i, 'gctcj', ['GOOD', 'BAD'], row.gctcj, 'Good / Bad');
    natureCell = selHtml(i, 'nature', NATURE_OPTIONS, row.nature, 'Nature');
  } else if (row.cds === 'SIMU') {
    detail = selHtml(i, 'simu', ['GOOD', 'BAD'], row.simu, 'Good / Bad');
    natureCell = `<span class="pbp-dash">—</span>`;
  } else if (row.cds === 'CNC') {
    detail = `<span class="pbp-dash">—</span>`;
    natureCell = `<span class="pbp-dash">—</span>`;
  } else if (row.cds === 'INC') {
    natureCell = selHtml(i, 'nature', NATURE_OPTIONS, row.nature, 'Nature');
    detail = selHtml(i, 'incType', INC_TYPES, row.incType, 'R1 / R2') + natureCascadeHtml(i, row);
  } else if (row.cds === 'MEC') {
    detail = selHtml(i, 'mecType', MEC_TYPES, row.mecType, 'AK / AT');
    natureCell = `<span class="pbp-dash">—</span>`;
  } else {
    natureCell = selHtml(i, 'nature', NATURE_OPTIONS, row.nature, 'Nature');
    detail = natureCascadeHtml(i, row) || `<span class="pbp-dash">—</span>`;
  }

  const timingCell = noWhistle
    ? `<span class="pbp-dash">—</span>`
    : selHtml(i, 'timing', TIMING_OPTIONS, row.timing, 'Timing');

  const bonTiming = (!noWhistle && row.timing)
    ? selHtml(i, 'bonTiming', ['Oui', 'Non'], row.bonTiming, 'Bon timing ?')
    : `<span class="pbp-dash">—</span>`;

  const clipLink = row.clip ? `<a href="${escapeAttr(row.clip)}" target="_blank" rel="noopener" class="pbp-clip-link" title="Ouvrir le clip">🔗</a>` : '';

  return `
    <tr id="pbp-row-${i}">
      <td data-label="Clip" class="c-clip"><div class="pbp-clip-cell"><input type="text" data-i="${i}" data-f="clip" value="${escapeAttr(row.clip)}" placeholder="Clip…">${clipLink}</div></td>
      <td class="pbp-num" data-label="Action n°${i + 1}">${i + 1}</td>
      <td data-label="CDS">${selHtml(i, 'cds', CDS_OPTIONS, row.cds, 'CDS')}</td>
      <td data-label="Timing">${timingCell}</td>
      <td data-label="Bon timing">${bonTiming}</td>
      <td data-label="Nature">${natureCell}</td>
      <td data-label="Détail" class="c-full"><div class="pbp-detail-stack">${detail}</div></td>
      <td data-label="IOT / MECA" class="c-full"><input type="text" data-i="${i}" data-f="iotMeca" value="${escapeAttr(row.iotMeca)}" placeholder="Remarque…"></td>
    </tr>
  `;
}

function pbpStatsHtml() {
  const s = computePbpStats(pbpRows);
  return `
    <div class="stat-card"><div class="stat-label">Fautes sifflées</div><div class="stat-value">${s.fautesSifflees}</div></div>
    <div class="stat-card"><div class="stat-label">Bons coups (CC/CNC)</div><div class="stat-value" style="color:var(--positive)">${s.bons}</div></div>
    <div class="stat-card"><div class="stat-label">Mauvais coups (IC/INC/MC)</div><div class="stat-value" style="color:#ff8f8f">${s.mauvais}</div></div>
    <div class="stat-card"><div class="stat-label">Ratio bons / mauvais</div><div class="stat-value">${s.pctBons != null ? s.pctBons + '%' : '—'}</div></div>
    <div class="stat-card"><div class="stat-label">% bon timing</div><div class="stat-value">${s.pctBonTiming != null ? s.pctBonTiming + '%' : '—'}</div><div class="stat-sub">${s.totalTimings} coup(s) jugé(s)</div></div>
    <div class="stat-card"><div class="stat-label">Ratio bon / mauvais CW</div><div class="stat-value">${s.pctBonCW != null ? s.pctBonCW + '%' : '—'}</div><div class="stat-sub">${s.bonsCW} bon / ${s.mauvaisCW} mauvais (bon timing)</div></div>
    <div class="stat-card"><div class="stat-label">Ratio GOOD / BAD SIMU</div><div class="stat-value">${s.pctGoodSimu != null ? s.pctGoodSimu + '%' : '—'}</div><div class="stat-sub">${s.goodSimu} good / ${s.badSimu} bad</div></div>
  `;
}

function updatePbpStatsBar() {
  const el = document.getElementById('pbp-stats');
  if (el) el.innerHTML = pbpStatsHtml();
}

function renderPlayByPlayView() {
  const m = matches.find(x => x.id === playByPlayMatchId);
  if (!m) { currentView = pbpReturnView; renderView(); return; }

  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Analyse play-by-play</h2>
        <p class="view-sub">${escapeHtml(m.equipeA)} – ${escapeHtml(m.equipeB)} · ${formatDate(m.date)}</p>
      </div>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <button class="btn btn-ghost" id="pbp-back-btn">← Retour</button>
        <button class="btn btn-ghost" id="pbp-pdf-btn">⬇ Télécharger en PDF</button>
        <button class="btn btn-ghost" id="pbp-publish-btn">📤 Publier au coaching</button>
        <button class="btn btn-primary" id="pbp-save-btn">Enregistrer</button>
      </div>
    </div>
    <div class="panel" style="display:flex; align-items:center; gap:14px; margin-bottom:20px;">
      <div class="panel-title" style="margin:0;">Évaluation globale du match</div>
      <input type="number" step="any" id="pbp-eval-input" value="${escapeAttr(pbpEvaluation)}" placeholder="Note…"
        style="width:100px; background:var(--bg); border:1px solid var(--border); border-radius:var(--radius); padding:9px 11px; color:var(--text); font-size:15px; font-family:var(--font-display);">
    </div>
    <div class="stat-grid" id="pbp-stats">${pbpStatsHtml()}</div>
    <div class="panel" style="overflow-x:auto;">
      <table class="pbp-table">
        <thead>
          <tr><th>Clip</th><th>#</th><th>CDS</th><th>Timing</th><th>Bon timing</th><th>Nature</th><th>Détail</th><th>IOT / MECA</th></tr>
        </thead>
        <tbody id="pbp-tbody">${pbpRows.map((r, i) => pbpRowHtml(r, i)).join('')}</tbody>
      </table>
    </div>
  `;

  document.getElementById('pbp-back-btn').addEventListener('click', () => {
    savePlayByPlay(false);
    currentView = pbpReturnView;
    setActiveNav(pbpReturnView);
    renderView();
  });
  document.getElementById('pbp-save-btn').addEventListener('click', () => savePlayByPlay(true));
  document.getElementById('pbp-pdf-btn').addEventListener('click', () => exportPbpPdf(m, pbpRows));
  document.getElementById('pbp-publish-btn').addEventListener('click', () => openPublishModal(m));
  document.getElementById('pbp-eval-input').addEventListener('input', (e) => {
    pbpEvaluation = e.target.value;
    scheduleAutosave();
  });

  const tbody = document.getElementById('pbp-tbody');
  tbody.addEventListener('change', (e) => {
    const el = e.target;
    if (el.tagName !== 'SELECT') return;
    const i = Number(el.dataset.i), f = el.dataset.f;
    pbpRows[i][f] = el.value;
    if (f === 'nature') { pbpRows[i].violationType = ''; pbpRows[i].fauteType = ''; pbpRows[i].fauteOffType = ''; pbpRows[i].fauteDefAos = ''; pbpRows[i].fauteDefType = ''; pbpRows[i].fauteFtType = ''; }
    if (f === 'fauteType') { pbpRows[i].fauteFtType = ''; pbpRows[i].fauteOffType = ''; pbpRows[i].fauteDefAos = ''; pbpRows[i].fauteDefType = ''; }
    if (f === 'fauteDefAos') { pbpRows[i].fauteDefType = ''; }
    if (f === 'timing') { pbpRows[i].bonTiming = ''; }
    if (f === 'cds') {
      pbpRows[i].nature = ''; pbpRows[i].violationType = ''; pbpRows[i].fauteType = ''; pbpRows[i].fauteOffType = '';
      pbpRows[i].fauteDefAos = ''; pbpRows[i].fauteDefType = ''; pbpRows[i].gctcj = ''; pbpRows[i].simu = ''; pbpRows[i].fauteFtType = ''; pbpRows[i].incType = ''; pbpRows[i].mecType = '';
      pbpRows[i].timing = ''; pbpRows[i].bonTiming = '';
    }
    const rowEl = document.getElementById(`pbp-row-${i}`);
    if (rowEl) rowEl.outerHTML = pbpRowHtml(pbpRows[i], i);
    updatePbpStatsBar();
    scheduleAutosave();
  });
  tbody.addEventListener('input', (e) => {
    const el = e.target;
    if (el.tagName !== 'INPUT') return;
    const i = Number(el.dataset.i), f = el.dataset.f;
    pbpRows[i][f] = el.value;
    scheduleAutosave();
  });
}

function scheduleAutosave() {
  clearTimeout(pbpSaveTimer);
  pbpSaveTimer = setTimeout(() => savePlayByPlay(false), 1000);
}

async function savePlayByPlay(manual) {
  if (!playByPlayMatchId) return;
  try {
    const evalValue = pbpEvaluation === '' ? null : Number(pbpEvaluation);
    await updateDoc(doc(db, 'users', currentUser.uid, 'matches', playByPlayMatchId), { playByPlay: pbpRows, evaluation: evalValue });
    if (manual) showToast('Analyse enregistrée.');
  } catch (err) {
    if (manual) alert("Erreur lors de l'enregistrement : " + err.message);
  }
}

function exportPbpPdf(match, rows) {
  if (!window.jspdf) { alert("Le générateur de PDF n'a pas pu se charger. Vérifie ta connexion internet et réessaie."); return; }
  const { jsPDF } = window.jspdf;
  const docPdf = new jsPDF();
  const s = computePbpStats(rows);

  docPdf.setFontSize(14);
  docPdf.text(`Analyse play-by-play — ${match.equipeA} vs ${match.equipeB}`, 14, 16);
  docPdf.setFontSize(10);
  docPdf.text(`${formatDate(match.date)}  ·  Niveau : ${match.niveau || '—'}  ·  Rôle : ${match.role || '—'}`, 14, 23);
  docPdf.text(`Fautes sifflées : ${s.fautesSifflees}   |   Bons coups (CC/CNC) : ${s.bons}   |   Mauvais coups (IC/INC/MC) : ${s.mauvais}`, 14, 30);
  docPdf.text(`Ratio bons/mauvais : ${s.pctBons != null ? s.pctBons + '%' : '—'}   |   % bon timing : ${s.pctBonTiming != null ? s.pctBonTiming + '%' : '—'} (${s.totalTimings} jugé(s))`, 14, 36);

  const filled = rows
    .map((r, idx) => ({ ...r, num: idx + 1 }))
    .filter(hasAnyData);

  const body = filled.map(r => [r.num, r.clip || '', r.cds || '', r.timing || '', r.bonTiming || '', r.nature || '', pbpDetailText(r), r.iotMeca || '']);

  docPdf.autoTable({
    startY: 42,
    head: [['#', 'Clip', 'CDS', 'Timing', 'Bon timing', 'Nature', 'Détail', 'IOT / MECA']],
    body,
    styles: { fontSize: 8, cellWidth: 'wrap' },
    columnStyles: { 1: { cellWidth: 40 }, 6: { cellWidth: 32 } },
    headStyles: { fillColor: [232, 96, 12] }
  });

  const fileName = `playbyplay_${match.equipeA}_${match.equipeB}_${match.date}.pdf`.replace(/\s+/g, '_');
  docPdf.save(fileName);
}

/* ---------------- Statistique analytique ---------------- */
function pctBonneFor(rows, predicate) {
  const matching = rows.filter(predicate);
  const cc = matching.filter(r => r.cds === 'CC').length;
  const ic = matching.filter(r => r.cds === 'IC' || (r.cds === 'INC' && r.incType !== 'R2')).length;
  const denom = cc + ic;
  return denom ? Math.round((cc / denom) * 100) : null;
}

function statCardPct(label, pct, sub) {
  return `<div class="stat-card"><div class="stat-label">${label}</div><div class="stat-value">${pct != null ? pct + '%' : '—'}</div>${sub ? `<div class="stat-sub">${sub}</div>` : ''}</div>`;
}

function renderStatAnalytique() {
  let allPbpRows = [];
  matches.forEach(m => (m.playByPlay || []).forEach(r => allPbpRows.push(r)));
  const s = computePbpStats(allPbpRows);

  const matchsAnalyses = matches.filter(m => (m.playByPlay || []).some(hasAnyData)).length;
  const fautesParMatch = matchsAnalyses ? (s.fautesSifflees / matchsAnalyses).toFixed(1) : null;
  const mcCount = allPbpRows.filter(r => r.cds === 'MC').length;
  const mcParMatch = matchsAnalyses ? (mcCount / matchsAnalyses).toFixed(1) : null;
  const evalValues = matches.map(m => m.evaluation).filter(v => v !== undefined && v !== null && v !== '').map(Number).filter(v => !isNaN(v));
  const avgEval = evalValues.length ? (evalValues.reduce((a, b) => a + b, 0) / evalValues.length).toFixed(1) : null;

  const pctDEF = pctBonneFor(allPbpRows, r => r.fauteType === 'DEF');
  const pctOFF = pctBonneFor(allPbpRows, r => r.fauteType === 'OFF');
  const pctAOS = pctBonneFor(allPbpRows, r => r.fauteDefAos === 'AOS');
  const pctECR = pctBonneFor(allPbpRows, r => r.fauteOffType === 'ECR');
  const pctCharge = pctBonneFor(allPbpRows, r => r.fauteOffType === 'CHA-B' || r.fauteOffType === 'CHA-S');
  const pctREB = pctBonneFor(allPbpRows, r => r.fauteType === 'REB');
  const pctHB = pctBonneFor(allPbpRows, r => r.fauteDefType === 'HB');
  const pctFL = pctBonneFor(allPbpRows, r => r.fauteOffType === 'FL');
  const pctDI = pctBonneFor(allPbpRows, r => r.fauteDefType === 'DI');
  const pctSIMU = pctBonneFor(allPbpRows, r => r.fauteOffType === 'SIMU');
  const pctVOUT = pctBonneFor(allPbpRows, r => r.violationType === 'V-OUT');
  const pctVMAR = pctBonneFor(allPbpRows, r => r.violationType === 'V-MAR');

  const totalGCT = allPbpRows.filter(r => r.cds === 'G-CT-CJ' && r.gctcj).length;
  const goodGCT = allPbpRows.filter(r => r.cds === 'G-CT-CJ' && r.gctcj === 'GOOD').length;
  const pctGCTGood = totalGCT ? Math.round((goodGCT / totalGCT) * 100) : null;

  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Statistique analytique</h2>
        <p class="view-sub">Analyse détaillée, agrégée sur toutes tes fiches play-by-play.</p>
      </div>
      ${allPbpRows.length ? '<button class="btn btn-primary" id="stat-pdf-btn">⬇ Télécharger le récap (PDF)</button>' : ''}
    </div>

    ${allPbpRows.length ? `
      <div class="panel">
        <div class="panel-title">Vue générale</div>
        <div class="stat-grid" style="margin-bottom:0;">
          <div class="stat-card"><div class="stat-label">Fautes sifflées / match</div><div class="stat-value">${fautesParMatch != null ? fautesParMatch : '—'}</div><div class="stat-sub">moyenne sur ${matchsAnalyses} match(s) analysé(s)</div></div>
          <div class="stat-card"><div class="stat-label">MC / match</div><div class="stat-value">${mcParMatch != null ? mcParMatch : '—'}</div><div class="stat-sub">moyenne sur ${matchsAnalyses} match(s) analysé(s)</div></div>
          <div class="stat-card"><div class="stat-label">Moyenne d'éval</div><div class="stat-value">${avgEval != null ? avgEval : '—'}</div><div class="stat-sub">${evalValues.length} évaluation(s) renseignée(s)</div></div>
          ${statCardPct('Bon coup de sifflet', s.pctBons)}
          ${statCardPct('Bon timing de CDS', s.pctBonTiming, `${s.totalTimings} coup(s) jugé(s)`)}
          ${statCardPct('Ratio bon / mauvais CW', s.pctBonCW, `${s.bonsCW} bon / ${s.mauvaisCW} mauvais (bon timing)`)}
          ${statCardPct('Ratio GOOD / BAD SIMU', s.pctGoodSimu, `${s.goodSimu} good / ${s.badSimu} bad`)}
          ${statCardPct('G-CT-CJ GOOD', pctGCTGood, `${totalGCT} G-CT-CJ jugé(s)`)}
        </div>
      </div>

      <div class="panel">
        <div class="panel-title">Justesse par type de faute</div>
        <div class="stat-grid" style="margin-bottom:0;">
          ${statCardPct('Bonne faute DEF', pctDEF)}
          ${statCardPct('Bonne faute OFF', pctOFF)}
          ${statCardPct('Bonne faute AOS', pctAOS)}
          ${statCardPct('Bonne faute ECR', pctECR)}
          ${statCardPct('Bonne charge', pctCharge)}
          ${statCardPct('Bonne faute REB', pctREB)}
          ${statCardPct('Bonne faute HB', pctHB)}
          ${statCardPct('Bonne FL', pctFL)}
          ${statCardPct('Bonne DI', pctDI)}
          ${statCardPct('Bonne SIMU', pctSIMU)}
        </div>
      </div>

      <div class="panel">
        <div class="panel-title">Justesse par type de violation</div>
        <div class="stat-grid" style="margin-bottom:0;">
          ${statCardPct('Bonne V-OUT', pctVOUT)}
          ${statCardPct('Bonne V-MAR', pctVMAR)}
        </div>
      </div>
    ` : `<div class="panel">${emptyState("Pas encore de données", "Remplis une analyse play-by-play sur au moins un match pour voir apparaître ces statistiques.")}</div>`}
  `;
  const pdfBtn = document.getElementById('stat-pdf-btn');
  if (pdfBtn) pdfBtn.addEventListener('click', exportStatAnalytiquePdf);
}

/* ---------------- Récap PDF de la statistique analytique ---------------- */
function themeStat(rows, pred) {
  const matching = rows.filter(pred);
  const cc = matching.filter(r => r.cds === 'CC').length;
  const ic = matching.filter(r => r.cds === 'IC' || (r.cds === 'INC' && r.incType !== 'R2')).length;
  const n = cc + ic;
  return { cc, ic, n, pct: n ? Math.round((cc / n) * 100) : null };
}

function exportStatAnalytiquePdf() {
  if (!window.jspdf) { alert("Le générateur de PDF n'a pas pu se charger. Vérifie ta connexion internet et réessaie."); return; }
  const rows = [];
  matches.forEach(m => (m.playByPlay || []).forEach(r => rows.push(r)));
  if (!rows.length) return;

  const s = computePbpStats(rows);
  const matchsAnalyses = matches.filter(m => (m.playByPlay || []).some(hasAnyData)).length;
  const evalValues = matches.map(m => m.evaluation).filter(v => v !== undefined && v !== null && v !== '').map(Number).filter(v => !isNaN(v));
  const avgEval = evalValues.length ? (evalValues.reduce((a, b) => a + b, 0) / evalValues.length).toFixed(1) : null;
  const mcCount = rows.filter(r => r.cds === 'MC').length;
  const totalGCT = rows.filter(r => r.cds === 'G-CT-CJ' && r.gctcj).length;
  const goodGCT = rows.filter(r => r.cds === 'G-CT-CJ' && r.gctcj === 'GOOD').length;
  const errCount = rows.filter(r => r.cds === 'IC' || (r.cds === 'INC' && r.incType !== 'R2')).length;
  const pct = (v) => v != null ? v + ' %' : '-';

  // Rubriques : faute (par thème) et violation (par thème)
  const groups = [
    { section: 'faute', title: 'Type de faute', ranked: false, items: [
      ['OFF', r => r.fauteType === 'OFF'], ['DEF', r => r.fauteType === 'DEF'], ['REB', r => r.fauteType === 'REB'],
      ['FT', r => r.fauteType === 'FT'], ['AOS', r => r.fauteDefAos === 'AOS'], ['nAOS', r => r.fauteDefAos === 'nAOS']] },
    { section: 'faute', title: 'Fautes défensives - thèmes', ranked: true,
      items: FAUTE_DEF_TYPES.map(t => [t, r => r.fauteDefType === t]) },
    { section: 'faute', title: 'Fautes offensives - thèmes', ranked: true,
      items: FAUTE_OFF_TYPES.map(t => [t, r => r.fauteOffType === t]) },
    { section: 'violation', title: 'Violations - thèmes', ranked: true,
      items: VIOLATION_TYPES.map(t => [t, r => r.violationType === t]) }
  ];
  groups.forEach(g => { g.stats = g.items.map(([label, pred]) => ({ label, group: g, ...themeStat(rows, pred) })); });

  // Classement : 2 thèmes les mieux arbitrés et 2 les moins bien arbitrés
  const all = groups.filter(g => g.ranked).flatMap(g => g.stats).filter(x => x.n > 0);
  const solid = all.filter(x => x.n >= 3);
  const pool = solid.length >= 4 ? solid : all;
  const sorted = [...pool].sort((a, b) => (b.pct - a.pct) || (b.n - a.n));
  const nBest = Math.min(2, Math.floor(sorted.length / 2));
  const best = sorted.slice(0, nBest);
  const worst = sorted.slice(sorted.length - nBest).reverse();
  const tagOf = new Map();
  best.forEach(x => tagOf.set(x, 'Point fort'));
  worst.forEach(x => tagOf.set(x, 'À travailler'));
  const nameOf = (x) => `${x.group.section === 'violation' ? 'Violation' : 'Faute'} ${x.label}${x.group.title.includes('défens') ? ' (déf.)' : x.group.title.includes('offens') ? ' (off.)' : ''}`;

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = 14;
  const GREEN = [22, 163, 74], RED = [220, 38, 38], ORANGE = [232, 96, 12], DARK = [30, 34, 48];

  // En-tête
  doc.setFillColor(...DARK); doc.rect(0, 0, W, 26, 'F');
  doc.setFillColor(...ORANGE); doc.rect(0, 26, W, 1.4, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
  doc.text('Statistique analytique', M, 13);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
  doc.text(`Récapitulatif arbitrage  -  ${matchsAnalyses} match${matchsAnalyses > 1 ? 's' : ''} analysé${matchsAnalyses > 1 ? 's' : ''}  -  édité le ${new Date().toLocaleDateString('fr-FR')}`, M, 20);
  doc.setTextColor(30, 30, 30);

  // Vue d'ensemble
  let y = 36;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.text("Vue d'ensemble", M, y);
  doc.autoTable({
    startY: y + 3, theme: 'grid', margin: { left: M, right: M },
    head: [['Indicateur', 'Résultat']],
    body: [
      ['Fautes sifflées par match', matchsAnalyses ? (s.fautesSifflees / matchsAnalyses).toFixed(1) : '-'],
      ['Erreurs (IC + INC) par match', matchsAnalyses ? (errCount / matchsAnalyses).toFixed(1) : '-'],
      ['MC par match', matchsAnalyses ? (mcCount / matchsAnalyses).toFixed(1) : '-'],
      ["Moyenne d'évaluation", avgEval != null ? avgEval : '-'],
      ['Bons coups de sifflet', pct(s.pctBons)],
      ['Bon timing', s.pctBonTiming != null ? `${s.pctBonTiming} %  (${s.totalTimings} coups jugés)` : '-'],
      ['Décisions justes sur CW (dans le bon timing)', s.pctBonCW != null ? `${s.pctBonCW} %  (${s.bonsCW} bonnes / ${s.mauvaisCW} mauvaises)` : '-'],
      ['G-CT-CJ : GOOD', totalGCT ? `${Math.round((goodGCT / totalGCT) * 100)} %  (${totalGCT} jugés)` : '-'],
      ['SIMU : GOOD', s.pctGoodSimu != null ? `${s.pctGoodSimu} %  (${s.goodSimu} good / ${s.badSimu} bad)` : '-']
    ],
    styles: { fontSize: 9.5, cellPadding: 2.4 },
    headStyles: { fillColor: DARK },
    columnStyles: { 0: { cellWidth: 100 }, 1: { fontStyle: 'bold' } },
    alternateRowStyles: { fillColor: [247, 247, 249] }
  });

  // Synthèse encadrée en vert
  y = doc.lastAutoTable.finalY + 9;
  const line = (x) => `${nameOf(x)}  -  ${x.pct} % (${x.cc}/${x.n})`;
  const boxH = 12 + Math.max(best.length, worst.length, 1) * 6.5 + 2;
  if (y + boxH > H - 20) { doc.addPage(); y = 20; }
  const halfW = (W - 2 * M) / 2 - 2;
  doc.setLineWidth(0.9);
  doc.setDrawColor(...GREEN); doc.roundedRect(M, y, halfW, boxH, 2, 2, 'S');
  doc.setDrawColor(...RED); doc.roundedRect(M + halfW + 4, y, halfW, boxH, 2, 2, 'S');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.setTextColor(...GREEN); doc.text('Les 2 mieux arbitrés', M + 4, y + 7);
  doc.setTextColor(...RED); doc.text('Les 2 moins bien arbitrés', M + halfW + 8, y + 7);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(30, 30, 30);
  if (!sorted.length) doc.text('Pas encore assez de données.', M + 4, y + 14);
  best.forEach((x, i) => doc.text(line(x), M + 4, y + 14 + i * 6.5, { maxWidth: halfW - 8 }));
  worst.forEach((x, i) => doc.text(line(x), M + halfW + 8, y + 14 + i * 6.5, { maxWidth: halfW - 8 }));
  y += boxH + 10;

  // Tableaux par rubrique
  const drawSection = (title, section) => {
    if (y > H - 50) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.setTextColor(30, 30, 30);
    doc.text(title, M, y);
    const body = [];
    groups.filter(g => g.section === section).forEach(g => {
      // Les thèmes jamais rencontrés ne sont pas listés (PDF plus lisible) ; les types généraux restent toujours affichés
      const list = g.ranked ? g.stats.filter(x => x.n > 0) : g.stats;
      if (!list.length) return;
      body.push([{ content: g.title, colSpan: 5, styles: { fillColor: [236, 238, 243], fontStyle: 'bold', textColor: [60, 64, 80] } }]);
      list.forEach(x => body.push([
        x.label, x.n ? x.cc : '-', x.n ? x.ic : '-', x.pct != null ? x.pct + ' %' : '-', tagOf.get(x) || ''
      ]));
    });
    if (!body.length) body.push([{ content: 'Aucune donnée pour cette rubrique.', colSpan: 5, styles: { textColor: [120, 120, 130] } }]);
    doc.autoTable({
      startY: y + 3, theme: 'plain', margin: { left: M, right: M },
      head: [['Thème', 'Bonnes (CC)', 'Incorrectes (IC + INC)', 'Justesse', '']],
      body,
      styles: { fontSize: 9.5, cellPadding: 2.2, lineColor: [225, 228, 235], lineWidth: { bottom: 0.2 } },
      headStyles: { fillColor: DARK, textColor: 255, lineWidth: 0 },
      columnStyles: { 0: { cellWidth: 46, fontStyle: 'bold' }, 1: { halign: 'center' }, 2: { halign: 'center' }, 3: { halign: 'center', fontStyle: 'bold' }, 4: { halign: 'right', fontStyle: 'bold' } },
      didParseCell: (d) => { if (d.section === 'body' && d.column.index === 4) { if (d.cell.raw === 'Point fort') d.cell.styles.textColor = GREEN; if (d.cell.raw === 'À travailler') d.cell.styles.textColor = RED; } },
      didDrawCell: (d) => {
        if (d.section !== 'body') return;
        const tag = d.row.raw && d.row.raw[4];
        if (tag !== 'Point fort' && tag !== 'À travailler') return;
        doc.setDrawColor(...(tag === 'Point fort' ? GREEN : RED)); doc.setLineWidth(0.7);
        const { x, y: cy, width, height } = d.cell;
        doc.line(x, cy, x + width, cy); doc.line(x, cy + height, x + width, cy + height);
        if (d.column.index === 0) doc.line(x, cy, x, cy + height);
        if (d.column.index === 4) doc.line(x + width, cy, x + width, cy + height);
      }
    });
    y = doc.lastAutoTable.finalY + 10;
  };
  drawSection('Fautes', 'faute');
  drawSection('Violations', 'violation');

  if (y > H - 28) { doc.addPage(); y = 20; }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 120, 130);
  doc.text(`Justesse = CC / (CC + IC + INC) sur chaque thème. Classement établi sur les thèmes jugés au moins 3 fois quand c'est possible. Cadre vert : les 2 thèmes les mieux arbitrés. Cadre rouge : les 2 thèmes à travailler. Erreurs = IC + INC (hors INC en R2).`, M, y, { maxWidth: W - 2 * M });

  // Pied de page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(150, 150, 160);
    doc.text(`Page ${i} / ${pages}`, W - M, H - 8, { align: 'right' });
  }
  doc.save(`statistique_analytique_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/* ---------------- Observations view ---------------- */
function renderObservations() {
  const apprCounts = { Performant: 0, Satisfaisant: 0, Insuffisant: 0 };
  observations.forEach(o => { if (apprCounts[o.appreciation] != null) apprCounts[o.appreciation]++; });
  const preds = observations.filter(o => o.predictionNote != null).map(o => Number(o.predictionNote));
  const predAvg = preds.length ? (preds.reduce((a, b) => a + b, 0) / preds.length) : null;

  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Observations</h2>
        <p class="view-sub">${observations.length} observation(s) reçue(s).</p>
      </div>
      <button class="btn btn-primary" id="add-obs-btn">Ajouter une observation</button>
    </div>

    <div class="stat-grid">
      <div class="stat-card"><div class="stat-label">Performant</div><div class="stat-value" style="color:var(--positive)">${apprCounts.Performant}</div></div>
      <div class="stat-card"><div class="stat-label">Satisfaisant</div><div class="stat-value" style="color:var(--warning)">${apprCounts.Satisfaisant}</div></div>
      <div class="stat-card"><div class="stat-label">Insuffisant</div><div class="stat-value" style="color:#ff8f8f">${apprCounts.Insuffisant}</div></div>
      <div class="stat-card"><div class="stat-label">Prédiction moyenne</div><div class="stat-value">${predAvg != null ? predAvg.toFixed(1) : '—'}<span style="font-size:14px;color:var(--text-faint)">/20</span></div></div>
    </div>

    ${observations.length ? observations.map(observationCardHtml).join('') : `<div class="panel">${emptyState("Aucune observation pour l'instant", "Note ici les retours reçus après tes matchs observés.")}</div>`}
  `;
  document.getElementById('add-obs-btn').addEventListener('click', () => openObsForm());
  document.querySelectorAll('.obs-card').forEach(card => {
    card.addEventListener('click', () => openObsForm(observations.find(o => o.id === card.dataset.id)));
  });
}

function apprBadgeClass(a) {
  if (a === 'Performant') return 'appr-badge appr-performant';
  if (a === 'Satisfaisant') return 'appr-badge appr-satisfaisant';
  if (a === 'Insuffisant') return 'appr-badge appr-insuffisant';
  return 'appr-badge';
}

function matchLabel(matchId) {
  const m = matches.find(x => x.id === matchId);
  if (!m) return null;
  return `${escapeHtml(m.equipeA)} – ${escapeHtml(m.equipeB)}`;
}

function observationCardHtml(o) {
  const lbl = matchLabel(o.matchId);
  return `
    <div class="obs-card" data-id="${o.id}" style="cursor:pointer">
      <div class="obs-card-head">
        <span class="obs-date">${formatDate(o.date)}${lbl ? ` · ${lbl}` : ''}</span>
        <span class="obs-meta">${escapeHtml(o.observateur || 'Observateur non précisé')}</span>
      </div>
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:6px;">
        ${o.appreciation ? `<span class="${apprBadgeClass(o.appreciation)}">${o.appreciation}</span>` : ''}
        ${o.predictionNote != null ? `<span class="obs-meta">Prédiction : ${o.predictionNote}/20</span>` : ''}
      </div>
      ${o.pointFort ? `<div class="obs-section-label">Point fort</div><div class="obs-text">${escapeHtml(o.pointFort)}</div>` : ''}
      ${o.pisteTravail ? `<div class="obs-section-label">Piste de travail</div><div class="obs-text">${escapeHtml(o.pisteTravail)}</div>` : ''}
    </div>
  `;
}

function openObsForm(existing) {
  const o = existing || {};
  const matchOptions = matches.slice().sort((a, b) => (a.date < b.date ? 1 : -1))
    .map(m => `<option value="${m.id}" ${o.matchId === m.id ? 'selected' : ''}>${formatDate(m.date)} — ${escapeHtml(m.equipeA)} vs ${escapeHtml(m.equipeB)}</option>`).join('');

  const html = `
    <h3 class="modal-title">${existing ? "Modifier l'observation" : 'Ajouter une observation'}</h3>
    <p class="modal-sub">Consigne les retours reçus après un match observé.</p>
    <form id="obs-form">
      <div class="form-grid">
        <div class="form-field"><label>Date</label><input type="date" name="date" required value="${o.date || ''}"></div>
        <div class="form-field"><label>Observateur</label><input type="text" name="observateur" placeholder="Nom" value="${o.observateur || ''}"></div>
        <div class="form-field full"><label>Match concerné</label>
          <select name="matchId"><option value="">— Aucun —</option>${matchOptions}</select>
        </div>
        <div class="form-field"><label>Appréciation</label>
          <select name="appreciation"><option value="">—</option>${APPRECIATIONS.map(a => `<option ${o.appreciation === a ? 'selected' : ''}>${a}</option>`).join('')}</select>
        </div>
        <div class="form-field"><label>Prédiction de note (0–20)</label><input type="number" min="0" max="20" step="0.5" name="predictionNote" value="${o.predictionNote ?? ''}"></div>
      </div>
      <div class="form-field full"><label>Point fort</label><textarea name="pointFort" placeholder="Ce qui a été relevé positivement…">${o.pointFort || ''}</textarea></div>
      <div class="form-field full"><label>Piste de travail</label><textarea name="pisteTravail" placeholder="Ce que l'observateur t'invite à travailler…">${o.pisteTravail || ''}</textarea></div>

      <div class="modal-actions">
        <div>${existing ? `<button type="button" class="btn btn-ghost btn-danger" id="delete-obs-btn">Supprimer</button>` : ''}</div>
        <div class="modal-actions-right">
          <button type="button" class="btn btn-ghost" id="cancel-btn">Annuler</button>
          <button type="submit" class="btn btn-primary">Enregistrer</button>
        </div>
      </div>
    </form>
  `;
  openModal(html);
  document.getElementById('cancel-btn').addEventListener('click', closeModal);
  const delBtn = document.getElementById('delete-obs-btn');
  if (delBtn) delBtn.addEventListener('click', async () => {
    if (confirm("Supprimer cette observation ?")) {
      await deleteDoc(doc(db, 'users', currentUser.uid, 'observations', existing.id));
      closeModal(); showToast('Observation supprimée.');
    }
  });

  document.getElementById('obs-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      date: fd.get('date'),
      observateur: fd.get('observateur').trim(),
      matchId: fd.get('matchId') || null,
      appreciation: fd.get('appreciation') || null,
      predictionNote: fd.get('predictionNote') ? Number(fd.get('predictionNote')) : null,
      pointFort: fd.get('pointFort').trim(),
      pisteTravail: fd.get('pisteTravail').trim(),
    };
    try {
      if (existing) {
        await updateDoc(doc(db, 'users', currentUser.uid, 'observations', existing.id), data);
        showToast('Observation mise à jour.');
      } else {
        data.createdAt = serverTimestamp();
        await addDoc(collection(db, 'users', currentUser.uid, 'observations'), data);
        showToast('Observation ajoutée.');
      }
      closeModal();
    } catch (err) {
      alert("Erreur lors de l'enregistrement : " + err.message);
    }
  });
}

/* ---------------- Statistiques view ---------------- */
function renderStats() {
  const totalMatches = matches.length;

  const clubSet = new Set();
  matches.forEach(m => {
    if (m.equipeA) clubSet.add(m.equipeA.trim());
    if (m.equipeB) clubSet.add(m.equipeB.trim());
  });

  const collegueSet = new Set();
  matches.forEach(m => {
    if (m.collegue1) collegueSet.add(m.collegue1.trim());
    if (m.collegue2) collegueSet.add(m.collegue2.trim());
  });

  let allPbpRows = [];
  matches.forEach(m => (m.playByPlay || []).forEach(r => allPbpRows.push(r)));
  const pbpStats = computePbpStats(allPbpRows);

  const ccCount = matches.filter(m => m.role === 'CC').length;
  const a2Count = matches.filter(m => m.role === 'Arbitre 2').length;
  const pctCC = totalMatches ? Math.round((ccCount / totalMatches) * 100) : null;
  const pctA2 = totalMatches ? Math.round((a2Count / totalMatches) * 100) : null;

  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Statistiques</h2>
        <p class="view-sub">Vue globale, agrégée sur toute la saison.</p>
      </div>
    </div>

    <div class="stat-grid">
      <div class="stat-card"><div class="stat-label">Matchs arbitrés</div><div class="stat-value">${totalMatches}</div></div>
      <div class="stat-card"><div class="stat-label">Clubs arbitrés</div><div class="stat-value">${clubSet.size}</div></div>
      <div class="stat-card"><div class="stat-label">Collègues différents</div><div class="stat-value">${collegueSet.size}</div></div>
      <div class="stat-card"><div class="stat-label">% en tant que CC</div><div class="stat-value">${pctCC != null ? pctCC + '%' : '—'}</div><div class="stat-sub">${pctA2 != null ? `${pctA2}% Arbitre 2` : ''}</div></div>
    </div>

    <div class="panel">
      <div class="panel-title">Coups de sifflet — toutes les fiches play-by-play</div>
      ${allPbpRows.length ? `
        <div class="stat-grid" style="margin-bottom:0;">
          <div class="stat-card"><div class="stat-label">Fautes sifflées</div><div class="stat-value">${pbpStats.fautesSifflees}</div></div>
          <div class="stat-card"><div class="stat-label">Bons coups (CC/CNC)</div><div class="stat-value" style="color:var(--positive)">${pbpStats.bons}</div></div>
          <div class="stat-card"><div class="stat-label">Mauvais coups (IC/INC/MC)</div><div class="stat-value" style="color:#ff8f8f">${pbpStats.mauvais}</div></div>
          <div class="stat-card"><div class="stat-label">Ratio bons / mauvais</div><div class="stat-value">${pbpStats.pctBons != null ? pbpStats.pctBons + '%' : '—'}</div></div>
          <div class="stat-card"><div class="stat-label">% bon timing</div><div class="stat-value">${pbpStats.pctBonTiming != null ? pbpStats.pctBonTiming + '%' : '—'}</div><div class="stat-sub">${pbpStats.totalTimings} coup(s) jugé(s)</div></div>
        </div>
      ` : `<p class="obs-text">Remplis une analyse play-by-play sur au moins un match pour voir ces statistiques.</p>`}
    </div>
  `;
}

/* ---------------- Finance view ---------------- */
function eur(n) {
  return (Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

function renderFinance() {
  const ca = finances.reduce((sum, f) => sum + (Number(f.indemnites) || 0), 0);
  const charges = finances.reduce((sum, f) => sum + (Number(f.charges) || 0), 0);
  const benefice = ca - charges;
  const distanceTotale = finances.reduce((sum, f) => sum + (Number(f.distanceKm) || 0), 0);
  const total = finances.length;

  const recapRows = FINANCE_RECAP_ORDER.map(cat => {
    const count = finances.filter(f => f.categorie === cat).length;
    const pct = total ? Math.round((count / total) * 100) : 0;
    return `<tr><td>${cat}</td><td>${count}</td><td>${pct}%</td></tr>`;
  }).join('');

  viewRoot.innerHTML = `
    <div class="view-header">
      <div>
        <h2 class="view-title">Finance</h2>
        <p class="view-sub">Suivi financier de ta saison.</p>
      </div>
      <div style="display:flex; gap:10px;">
        <button class="btn btn-ghost" id="monthly-revenue-btn">📅 Revenu mensuel</button>
        <button class="btn btn-primary" id="add-finance-btn">Ajouter une fiche</button>
      </div>
    </div>

    <div class="stat-grid" style="grid-template-columns: repeat(3, 1fr);">
      <div class="stat-card"><div class="stat-label">Chiffre d'affaires</div><div class="stat-value" style="font-size:24px">${eur(ca)}</div><div class="stat-sub">somme des indemnités</div></div>
      <div class="stat-card"><div class="stat-label">Bénéfice</div><div class="stat-value" style="font-size:24px; color:${benefice >= 0 ? 'var(--positive)' : '#ff8f8f'}">${eur(benefice)}</div><div class="stat-sub">chiffre d'affaires - charges</div></div>
      <div class="stat-card"><div class="stat-label">Distance totale</div><div class="stat-value" style="font-size:24px">${distanceTotale.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}<span style="font-size:14px;color:var(--text-faint)"> km</span></div></div>
    </div>

    <div class="panel">
      <div class="panel-title">Répartition par catégorie</div>
      ${total ? `
        <table class="recap-table">
          <thead><tr><th>Catégorie</th><th>Nombre de matchs</th><th>% du total</th></tr></thead>
          <tbody>${recapRows}</tbody>
        </table>
      ` : `<p class="obs-text">Ajoute une fiche pour voir apparaître la répartition par catégorie.</p>`}
    </div>

    <div class="panel" style="padding:6px 16px;">
      ${finances.length ? finances.map(financeRowHtml).join('') : emptyState("Aucune fiche pour l'instant", "Ajoute ta première fiche match pour démarrer le suivi financier.")}
    </div>
  `;
  document.getElementById('add-finance-btn').addEventListener('click', () => openFinanceForm());
  document.getElementById('monthly-revenue-btn').addEventListener('click', () => openMonthlyRevenueModal());
  document.querySelectorAll('.finance-row').forEach(row => {
    row.addEventListener('click', () => openFinanceForm(finances.find(f => f.id === row.dataset.id)));
  });
}

function financeRowHtml(f) {
  const net = (Number(f.indemnites) || 0) - (Number(f.charges) || 0);
  return `
    <div class="match-row finance-row" data-id="${f.id}" style="grid-template-columns: 84px 1fr 90px 70px 28px;">
      <div class="match-date">${formatDate(f.date)}</div>
      <div class="match-teams">${escapeHtml(f.lieu || '—')}<span class="lvl">${escapeHtml(f.categorie || '')} · ${(Number(f.distanceKm) || 0)} km</span></div>
      <div class="match-score">${eur(f.indemnites)}</div>
      <div class="badge-note" style="color:${net >= 0 ? 'var(--positive)' : '#ff8f8f'}">${net >= 0 ? '+' : ''}${net.toFixed(0)}€</div>
      <div class="chev">›</div>
    </div>
  `;
}

function monthlyRevenueTableHtml() {
  const byMonth = {};
  finances.forEach(f => {
    if (!f.date) return;
    const key = f.date.slice(0, 7);
    if (!byMonth[key]) byMonth[key] = { ca: 0, charges: 0, count: 0 };
    byMonth[key].ca += Number(f.indemnites) || 0;
    byMonth[key].charges += Number(f.charges) || 0;
    byMonth[key].count += 1;
  });
  const months = Object.keys(byMonth).sort().reverse();
  if (!months.length) return `<p class="obs-text">Aucune fiche enregistrée pour l'instant.</p>`;
  const rows = months.map(key => {
    const d = byMonth[key];
    const ben = d.ca - d.charges;
    const label = new Date(key + '-01T00:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return `<tr><td style="text-transform:capitalize">${label}</td><td>${d.count}</td><td>${eur(d.ca)}</td><td>${eur(d.charges)}</td><td style="color:${ben >= 0 ? 'var(--positive)' : '#ff8f8f'}">${eur(ben)}</td></tr>`;
  }).join('');
  return `
    <table class="recap-table">
      <thead><tr><th>Mois</th><th>Matchs</th><th>Chiffre d'affaires</th><th>Charges</th><th>Bénéfice</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function openMonthlyRevenueModal() {
  const html = `
    <h3 class="modal-title">Revenu mensuel</h3>
    <p class="modal-sub">Chiffre d'affaires et bénéfice, mois par mois.</p>
    ${monthlyRevenueTableHtml()}
    <div class="modal-actions" style="justify-content:flex-end;">
      <div class="modal-actions-right"><button type="button" class="btn btn-primary" id="close-monthly-btn">Fermer</button></div>
    </div>
  `;
  openModal(html);
  document.getElementById('close-monthly-btn').addEventListener('click', closeModal);
}

function openFinanceForm(existing) {
  const f = existing || {};
  const html = `
    <h3 class="modal-title">${existing ? 'Modifier la fiche' : 'Ajouter une fiche'}</h3>
    <p class="modal-sub">Renseigne les informations financières de ce match.</p>
    <form id="finance-form">
      <div class="form-grid">
        <div class="form-field"><label>Date</label><input type="date" name="date" required value="${f.date || ''}"></div>
        <div class="form-field"><label>Lieu</label><input type="text" name="lieu" value="${f.lieu || ''}"></div>
        <div class="form-field"><label>Catégorie</label>
          <select name="categorie">${FINANCE_CATEGORIES.map(c => `<option ${f.categorie === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        </div>
        <div class="form-field"><label>Distance (km)</label><input type="number" min="0" step="0.1" name="distanceKm" value="${f.distanceKm ?? ''}"></div>
        <div class="form-field"><label>Indemnités (€)</label><input type="number" min="0" step="0.01" name="indemnites" value="${f.indemnites ?? ''}"></div>
        <div class="form-field"><label>Charges (€)</label><input type="number" min="0" step="0.01" name="charges" value="${f.charges ?? ''}"></div>
      </div>
      <div class="modal-actions">
        <div>${existing ? `<button type="button" class="btn btn-ghost btn-danger" id="delete-finance-btn">Supprimer</button>` : ''}</div>
        <div class="modal-actions-right">
          <button type="button" class="btn btn-ghost" id="cancel-btn">Annuler</button>
          <button type="submit" class="btn btn-primary">Enregistrer</button>
        </div>
      </div>
    </form>
  `;
  openModal(html);
  document.getElementById('cancel-btn').addEventListener('click', closeModal);
  const delBtn = document.getElementById('delete-finance-btn');
  if (delBtn) delBtn.addEventListener('click', async () => {
    if (confirm("Supprimer cette fiche ?")) {
      await deleteDoc(doc(db, 'users', currentUser.uid, 'finances', existing.id));
      closeModal(); showToast('Fiche supprimée.');
    }
  });
  document.getElementById('finance-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      date: fd.get('date'),
      lieu: fd.get('lieu').trim(),
      categorie: fd.get('categorie'),
      distanceKm: fd.get('distanceKm') ? Number(fd.get('distanceKm')) : 0,
      indemnites: fd.get('indemnites') ? Number(fd.get('indemnites')) : 0,
      charges: fd.get('charges') ? Number(fd.get('charges')) : 0,
    };
    try {
      if (existing) {
        await updateDoc(doc(db, 'users', currentUser.uid, 'finances', existing.id), data);
        showToast('Fiche mise à jour.');
      } else {
        data.createdAt = serverTimestamp();
        await addDoc(collection(db, 'users', currentUser.uid, 'finances'), data);
        showToast('Fiche ajoutée.');
      }
      closeModal();
    } catch (err) {
      alert("Erreur lors de l'enregistrement : " + err.message);
    }
  });
}


/* ---------------- Publication vers l'espace coaching ---------------- */
function coachingReady() {
  return coachingConfig.apiKey && !coachingConfig.apiKey.startsWith('COLLE_') && !String(COACH_EMAIL).includes('exemple.com');
}
function getCoachingServices() {
  const capp = getApps().some(a => a.name === 'coaching') ? getApp('coaching') : initializeApp(coachingConfig, 'coaching');
  return { cauth: getAuth(capp), cdb: getFirestore(capp) };
}
function openPublishModal(m) {
  if (!coachingReady()) {
    showToast("L'espace coaching n'est pas encore configuré (voir firebase-config.js)");
    return;
  }
  let saved = '';
  try { saved = localStorage.getItem('coachingDriveLink') || ''; } catch (e) { /* ignore */ }
  openModal(`
    <h3 class="modal-title">Publier au coaching</h3>
    <p class="modal-sub">${escapeHtml(m.equipeA)} – ${escapeHtml(m.equipeB)} · ${formatDate(m.date)}. Seules les lignes INC, IC, MC et CC liés à une faute sont publiées (pas les statistiques ni l'évaluation).</p>
    <form id="publish-form">
      <div class="form-field"><label>Titre affiché aux arbitres</label>
        <input name="title" value="${escapeAttr(m.equipeA + ' – ' + m.equipeB)}" required></div>
      <div class="form-field"><label>Lien du dossier Google Drive des clips</label>
        <input name="driveLink" value="${escapeAttr(m.driveLink || saved)}" placeholder="https://drive.google.com/…"></div>
      <div class="form-field"><label>Ton mot de passe coach (non enregistré)</label>
        <input type="password" name="pwd" required autocomplete="current-password"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" id="publish-cancel">Annuler</button>
        <button type="submit" class="btn btn-primary" id="publish-submit">Publier</button>
      </div>
    </form>`);
  document.getElementById('publish-cancel').addEventListener('click', closeModal);
  document.getElementById('publish-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = document.getElementById('publish-submit');
    btn.disabled = true;
    try {
      const driveLink = String(fd.get('driveLink') || '').trim();
      if (driveLink && !/^https?:\/\//i.test(driveLink)) throw new Error('Le lien Drive doit commencer par http(s)://');
      const { cauth, cdb } = getCoachingServices();
      await cauth.authStateReady();
      await signInWithEmailAndPassword(cauth, COACH_EMAIL, String(fd.get('pwd')));
      // Seules les lignes utiles au debrief sont publiées : INC, IC, MC et les CC liés à une faute
      const keep = (r) => r.cds === 'INC' || r.cds === 'IC' || r.cds === 'MC' || (r.cds === 'CC' && r.nature === 'Faute');
      const rows = pbpRows.map((r, idx) => ({ r, idx })).filter(({ r }) => hasAnyData(r) && keep(r)).map(({ r, idx }) => ({
        num: idx + 1, clip: r.clip || '', cds: r.cds || '', timing: r.timing || '',
        bonTiming: r.bonTiming || '', nature: r.nature || '', detail: pbpDetailText(r), iotMeca: r.iotMeca || ''
      }));
      await setDoc(doc(cdb, 'debriefs', m.id), {
        title: String(fd.get('title')).trim(), date: m.date || '', niveau: m.niveau || '',
        driveLink, rows, publishedAt: serverTimestamp()
      });
      await signOut(cauth);
      try { if (driveLink) localStorage.setItem('coachingDriveLink', driveLink); } catch (err) { /* ignore */ }
      closeModal();
      showToast('Debrief publié au coaching ✓');
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      const c = (err && err.code) || '';
      showToast(c.includes('invalid-credential') || c.includes('wrong-password') ? 'Mot de passe coach incorrect' : 'Publication impossible : ' + (c || err.message));
    }
  });
}

/* ---------------- Modal / toast helpers ---------------- */
const modalBackdrop = document.getElementById('modal-backdrop');
const modalEl = document.getElementById('modal');
function openModal(html) {
  modalEl.innerHTML = html;
  modalBackdrop.hidden = false;
}
function closeModal() {
  modalBackdrop.hidden = true;
  modalEl.innerHTML = '';
}
modalBackdrop.addEventListener('click', (e) => { if (e.target === modalBackdrop) closeModal(); });

let toastTimer = null;
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidden = true, 2600);
}

/* ---------------- Utils ---------------- */
function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}
function escapeHtml(str) {
  if (str == null) return '';
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(str) {
  return escapeHtml(str);
}
