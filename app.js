/* ===========================================================================
   Procédures de forage MRI — logique applicative (vanilla JS, sans build)
   =========================================================================== */
(function () {
  'use strict';

  var CFG   = window.SITE_CONFIG || {};
  var DEMO  = !!(CFG && CFG.demo);
  var DATA  = (window.PROCEDURES || []).slice();

  var CAT_COLORS = {
    'Forage': '#d22325', 'Alésage': '#3b82f6', 'Installation': '#10b981',
    'Maintenance': '#e11d1d', 'Manutention': '#8b5cf6', 'Démobilisation': '#ec4899',
    'Intervention': '#ef4444',
    'Carottage & tube': '#06b6d4', 'Installation & plancher': '#10b981',
    'Déplacement': '#ec4899', 'Cimentation': '#a16207', 'Sécurité': '#ef4444',
    'Équipements & véhicules': '#0d9488', 'Cadenassage': '#eab308'
  };
  function catColor(c) { return CAT_COLORS[c] || '#d22325'; }
  // teinte translucide de la couleur de tâche (fond du filtre sélectionné)
  function catTint(c) {
    var h = catColor(c).replace('#', '');
    return 'rgba(' + parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' +
      parseInt(h.slice(4, 6), 16) + ',.14)';
  }

  // index code -> procedure id (pour les liens du Code de sécurité)
  var CODE_TO_ID = {};
  DATA.forEach(function (p) { if (p.code) CODE_TO_ID[p.code.toUpperCase()] = p.id; });

  /* ---------- révisions : « constater une mise à jour » ----------
     À chaque lancement, la date_revision de chaque fiche est comparée à ce que
     CET APPAREIL avait vu au lancement précédent (localStorage). Toute fiche
     révisée (par la synchronisation Airtable ou à la main) ou ajoutée reçoit
     un badge « Mise à jour » / « Nouvelle » dans les listes, qui reste affiché
     jusqu'à l'ouverture de la fiche ; un toast au démarrage annonce le nombre.
     Rien au tout premier lancement (aucune référence) — pas de fausse alerte. */
  var updPending = {};        // id -> 'upd' | 'new' (persisté jusqu'à ouverture)
  var updFresh = 0;           // détectées à CE lancement (toast de démarrage)
  (function () {
    var cur = {};
    DATA.forEach(function (p) { cur[p.id] = String(p.date_revision || p.date_creation || ''); });
    var seen = null;
    try {
      seen = JSON.parse(localStorage.getItem('rev_seen') || 'null');
      updPending = JSON.parse(localStorage.getItem('rev_new') || '{}') || {};
    } catch (e) { seen = null; updPending = {}; }
    if (seen && typeof seen === 'object') {
      Object.keys(cur).forEach(function (id) {
        if (!(id in seen)) { updPending[id] = 'new'; updFresh++; }
        else if (seen[id] !== cur[id]) { updPending[id] = 'upd'; updFresh++; }
      });
      // fiches retirées du site : purge du reliquat
      Object.keys(updPending).forEach(function (id) { if (!(id in cur)) delete updPending[id]; });
    }
    try {
      localStorage.setItem('rev_seen', JSON.stringify(cur));
      localStorage.setItem('rev_new', JSON.stringify(updPending));
    } catch (e) {}
  })();
  function updBadge(p) {
    var k = updPending[p.id];
    if (!k) return '';
    var en = p.famille === 'english';
    return '<span class="pupd' + (k === 'new' ? ' add' : '') + '">' +
      (k === 'new' ? (en ? 'New' : 'Nouvelle') : (en ? 'Updated' : 'Mise à jour')) + '</span>';
  }
  function updMarkSeen(id) {
    if (!updPending[id]) return;
    delete updPending[id];
    try { localStorage.setItem('rev_new', JSON.stringify(updPending)); } catch (e) {}
  }

  /* ---------- utilitaires ---------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  /* ---------- profil travailleur (appareil partagé, changement d'appareil) ----
     Les données personnelles (scores de quiz, attestations vues, checklists,
     chronos) sont rangées PAR TRAVAILLEUR : clé « u:<nom normalisé>:<clé> ».
     Tant qu'aucun profil n'existe (premier usage), les clés restent nues ; au
     premier profil, elles sont adoptées dans son espace. CHANGER de profil ne
     supprime rien : chaque travailleur retrouve ses données en revenant — même
     hors ligne. La progression est aussi sauvegardée dans Airtable (dossier de
     l'employé) pour survivre à un changement d'appareil : voir progPush(). */
  var P_KEYS = /^(pq_|attest_hist_|attest_sent_|attest_pending_|attest_doc_|ck_|pt_read_|pt_quiz_|pt_doc_|prog_)/;
  function profName() { try { return localStorage.getItem('prof_name') || ''; } catch (e) { return ''; } }
  function profSlug(name) { return norm(name).replace(/\s+/g, ' ').trim(); }
  function pkeyFor(slug, base) { return slug ? 'u:' + slug + ':' + base : base; }
  function pkey(base) { return pkeyFor(profSlug(profName()), base); }
  function profSet(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim();
    if (!name) return;
    if (!profName()) migrateToProfile(profSlug(name));
    try { localStorage.setItem('prof_name', name); localStorage.setItem('suivi_name', name); } catch (e) {}
    updateWorkerChip();
  }
  /* Nom du travailleur actif affiché en permanence dans la barre (session) —
     touche le renvoie au suivi où il peut changer de profil. Vide → « Se
     connecter ». Rafraîchi au démarrage, à chaque navigation et au changement
     de profil (profSet / profAdopt via profSet). */
  function updateWorkerChip() {
    var chip = $('#workerChip'), lbl = $('#workerChipName');
    if (!chip || !lbl) return;
    var name = profName();
    if (name) {
      lbl.textContent = name;
      chip.classList.remove('anon');
      chip.title = 'Travailleur actif : ' + name + ' — touche pour changer';
    } else {
      lbl.textContent = 'Se connecter';
      chip.classList.add('anon');
      chip.title = 'Aucun travailleur actif — touche pour t\'identifier';
    }
  }
  /* Premier profil de l'appareil : les données déjà présentes (clés nues)
     appartiennent à cette personne — on les déplace dans son espace. */
  function migrateToProfile(slug) {
    if (!slug) return;
    try {
      var move = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (P_KEYS.test(k) || k === 'last_proc') move.push(k);
      }
      move.forEach(function (k) {
        localStorage.setItem('u:' + slug + ':' + k, localStorage.getItem(k));
        localStorage.removeItem(k);
      });
    } catch (e) {}
  }
  /* Attestation sous un AUTRE nom (appareil partagé) : le quiz qui vient d'être
     réussi appartient au nouveau nom — les données de CETTE fiche déménagent
     dans son espace, le reste de l'ancien profil ne bouge pas. */
  function profAdopt(pid, name) {
    var cur = profName();
    if (!cur || profSlug(cur) === profSlug(name)) { profSet(name); return; }
    var to = profSlug(name);
    ['pq_' + pid, 'pq_last_' + pid, 'pq_fail_' + pid, 'pt_read_' + pid, 'pt_quiz_' + pid, 'pt_doc_' + pid, 'pt_docx_' + pid, 'pt_doc_rev_' + pid].forEach(function (base) {
      try {
        var v = localStorage.getItem(pkey(base));
        if (v != null) { localStorage.setItem(pkeyFor(to, base), v); localStorage.removeItem(pkey(base)); }
      } catch (e) {}
    });
    profSet(name);
  }
  // NOTE : shuffle (mélange sur COPIE) est déclarée une seule fois, plus bas
  // avec les utilitaires du quiz éclair — une 2e déclaration ici créait deux
  // sémantiques concurrentes (en place vs copie) départagées par le hoisting.
  var ICON = {
    cube: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/></svg>',
    audio: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="2.5" y="14" width="5" height="7" rx="1.5"/><rect x="16.5" y="14" width="5" height="7" rx="1.5"/></svg>',
    play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>',
    arrow: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-6-6l6 6-6 6"/></svg>',
    back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5m6 6l-6-6 6-6"/></svg>',
    search: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/></svg>',
    warn: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
    check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    doc: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
    info: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-5"/><path d="M12 8h.01"/></svg>',
    open: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>',
    dl: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>',
    chev: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    question: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.1 9a3 3 0 1 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>',
    lock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    clock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    fwd: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-6-6l6 6-6 6"/></svg>',
    close: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    tool: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0 5 5l-7.6 7.6a2.1 2.1 0 0 1-3-3l7.6-7.6a4 4 0 0 0-2-2z"/><path d="M3 21l4-4"/></svg>',
    // pictogrammes de la bascule de classement (code / tâche / machine)
    hash: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/></svg>',
    clip: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>',
    gear: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0 5 5l-7.6 7.6a2.1 2.1 0 0 1-3-3l7.6-7.6a4 4 0 0 0-2-2z"/><path d="M3 21l4-4"/></svg>',
    // pouces d'évaluation des questions de quiz
    thumbUp: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>',
    thumbDown: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z"/><path d="M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"/></svg>'
  };
  // pictogrammes par type de point de la checklist
  var TYPE_ICON = {
    interdiction: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
    verification: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    danger: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
    epi: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17a9 9 0 0 1 18 0"/><path d="M2 17h20"/><path d="M9 9.5V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3.5"/></svg>',
    valeur: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l5-5 12 12-5 5z"/><path d="M8 9l1.5 1.5M11 6l1.5 1.5M14 9l1.5 1.5"/></svg>'
  };

  /* ---------- routage ---------- */
  // Position de défilement des listes, restaurée au retour d'une fiche
  // (sinon l'utilisateur repart toujours du haut de la liste).
  var listScroll = {};
  var prevHash = location.hash || '#/';
  var prevFiche3D = '';             // vue précédente (retour de l'outil 3D)
  function route() {
    var h = location.hash || '#/';
    var view = $('#view');
    view.removeAttribute('data-boot');   // le contenu réel remplace l'état « Chargement… »
    if (prevHash.indexOf('#/diamant') === 0) listScroll.diamant = window.scrollY;
    else if (prevHash.indexOf('#/english-dd') === 0) listScroll['english-dd'] = window.scrollY;
    else if (prevHash.indexOf('#/english') === 0) listScroll.english = window.scrollY;
    else if (prevHash.indexOf('#/procedures') === 0) listScroll[''] = window.scrollY;
    var fromFiche = prevHash.indexOf('#/p/') === 0;
    prevFiche3D = prevHash;
    prevHash = h;
    window.scrollTo(0, 0);
    if (h.indexOf('#/p/') !== 0) ptLeavePage();      // quitte une fiche → fige le temps de consultation
    if (h.indexOf('#/3d/') !== 0) fermer3D();
    if (h.indexOf('#/3d/') === 0) { render3D(view, h.slice(5)); setNav(''); }
    else if (h.indexOf('#/p/') === 0) { var pid = h.slice(4); renderProcedure(view, pid); var pp = DATA.filter(function (x) { return x.id === pid; })[0]; setNav(pp && pp.famille === 'diamant' ? 'diamant' : (pp && pp.famille === 'english' ? 'english' : 'procedures')); }
    else if (h.indexOf('#/quiz') === 0) { renderQuiz(view); setNav('quiz'); }
    else if (h.indexOf('#/suivi') === 0) { renderSuivi(view); setNav('suivi'); }
    else if (h.indexOf('#/medias') === 0) { renderMedias(view, decodeURIComponent(h.slice(9))); setNav(''); }
    // Code de sécurité : retiré du site (non publié) — anciens liens redirigés.
    else if (h.indexOf('#/code') === 0) { location.replace('#/procedures'); return; }
    else if (h.indexOf('#/diamant') === 0) { if (state.fam !== 'diamant') { state.fam = 'diamant'; state.cat = ''; state.mach = ''; state.q = ''; } renderHome(view); setNav('diamant'); if (fromFiche) window.scrollTo(0, listScroll.diamant || 0); }
    else if (h.indexOf('#/english-dd') === 0) { if (state.fam !== 'english-dd') { state.fam = 'english-dd'; state.cat = ''; state.mach = ''; state.q = ''; } renderHome(view); setNav('english'); if (fromFiche) window.scrollTo(0, listScroll['english-dd'] || 0); }
    else if (h.indexOf('#/english') === 0) { if (state.fam !== 'english') { state.fam = 'english'; state.cat = ''; state.mach = ''; state.q = ''; } renderHome(view); setNav('english'); if (fromFiche) window.scrollTo(0, listScroll.english || 0); }
    else if (h.indexOf('#/procedures') === 0) { if (state.fam !== '') { state.fam = ''; state.cat = ''; state.mach = ''; state.q = ''; } renderHome(view); setNav('procedures'); if (fromFiche) window.scrollTo(0, listScroll[''] || 0); }
    else { renderPortail(view); setNav(''); }
    updateWorkerChip();
    renderAqChip();      // « N à envoyer » : visible sur toutes les vues
  }
  function setNav(which) {
    document.querySelectorAll('.appbar nav a[data-nav]').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-nav') === which);
    });
  }

  /* ---------- chronométrage (consultation fiche + quiz) ----------
     Mesure le temps ACTIF (page visible) passé sur une fiche et sur son quiz.
     Destiné au suivi des GESTIONNAIRES : envoyé à Airtable avec l'attestation,
     non affiché au travailleur — SAUF le temps de lecture du DOCUMENT (PDF),
     qui lui est montré exprès (voir « temps de lecture du document » plus
     bas). Persisté par procédure (cumule les visites,
     tant que l'attestation n'a pas été envoyée). En pause quand l'app est
     masquée (téléphone verrouillé, autre onglet) pour ne pas gonfler le temps. */
  var PT = { pid: null, page: null, quiz: null, quizOpen: false, doc: null, docFs: false, docInline: false };
  function ptGet(k) { try { var v = parseInt(localStorage.getItem(k), 10); return (isFinite(v) && v > 0) ? v : 0; } catch (e) { return 0; } }
  function ptSet(k, ms) { try { localStorage.setItem(k, String(Math.round(ms))); } catch (e) {} }
  function mkClock(base) {
    return { acc: base || 0, t0: 0, on: false,
      start: function () { if (!this.on) { this.t0 = Date.now(); this.on = true; } },
      pause: function () { if (this.on) { this.acc += Date.now() - this.t0; this.on = false; } },
      ms: function () { return this.acc + (this.on ? Date.now() - this.t0 : 0); } };
  }
  function ptFlush() {
    if (!PT.pid) return;
    if (PT.page) ptSet(pkey('pt_read_' + PT.pid), PT.page.ms());
    if (PT.quiz) ptSet(pkey('pt_quiz_' + PT.pid), PT.quiz.ms());
    if (PT.doc) ptSet(pkey('pt_doc_' + PT.pid), PT.doc.ms());
  }
  function ptStartPage(id) {
    ptFlush();
    PT.pid = id; PT.quizOpen = false;
    PT.page = mkClock(ptGet(pkey('pt_read_' + id)));
    PT.quiz = mkClock(ptGet(pkey('pt_quiz_' + id)));
    ptDocRevCheck(id);
    PT.doc = mkClock(ptGet(pkey('pt_doc_' + id)));   // démarre à l'OUVERTURE du PDF (ptDocSync)
    PT.docFs = false; PT.docInline = false;
    if (!document.hidden) PT.page.start();      // le quiz démarre à l'ouverture du quiz
    ptDocSync();
  }
  function ptLeavePage() {
    ptFlush(); if (PT.page) PT.page.pause(); if (PT.quiz) PT.quiz.pause();
    PT.docFs = false; PT.docInline = false; ptDocSync();
    PT.pid = null; PT.quizOpen = false;
  }
  function ptQuizOpen(open) {
    PT.quizOpen = !!open;
    if (!PT.quiz) return;
    if (open && !document.hidden) PT.quiz.start();
    else { PT.quiz.pause(); ptFlush(); }
  }
  document.addEventListener('visibilitychange', function () {
    if (!PT.pid) return;
    if (document.hidden) { if (PT.page) PT.page.pause(); if (PT.quiz) PT.quiz.pause(); ptFlush(); }
    else { if (PT.page) PT.page.start(); if (PT.quizOpen && PT.quiz) PT.quiz.start(); }
    ptDocSync();
  });
  window.addEventListener('beforeunload', ptFlush);
  // Instantané (ms) sans arrêter les chronos — utilisé au moment d'attester.
  function ptSnapshot(id) {
    if (PT.pid === id) ptFlush();
    return { read: ptGet(pkey('pt_read_' + id)), quiz: ptGet(pkey('pt_quiz_' + id)), doc: ptGet(pkey('pt_doc_' + id)) };
  }
  // « 3 min 42 s », « 45 s », « 1 h 05 min ».
  function fmtDuration(ms) {
    var s = Math.round((ms || 0) / 1000);
    if (s < 60) return s + ' s';
    var m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return m + ' min' + (r ? ' ' + r + ' s' : '');
    var h = Math.floor(m / 60); m = m % 60;
    return h + ' h' + (m ? ' ' + ('0' + m).slice(-2) + ' min' : '');
  }

  /* ---------- temps de lecture du DOCUMENT officiel (PDF) ----------
     Le temps de lecture se compte À PARTIR DE L'OUVERTURE du PDF de la
     procédure, et il est montré au travailleur :
     • ESTIMÉ — d'après le texte du PDF : 180 mots/min (lecture attentive
       d'un document technique) + 15 s par page pour les photos et schémas ;
       sans texte extrait (PDF anglais, cadenassage…) : 76 s par page, soit
       la moyenne mesurée (184 mots/page). Affiché dès l'ouverture, dans la
       barre du lecteur : rien n'est posé sur les pages.
     • MESURÉ — chrono actif seulement quand le document est réellement à
       l'écran : lecteur plein écran ouvert, ou « Feuilleter » ouvert avec les
       pages au milieu de l'écran, et l'app visible. Cumulé par fiche et par
       travailleur (pt_doc_<fiche>), comme les autres chronos.
     Les deux sont rappelés avant l'attestation, qui exige ensuite de cocher
     « J'ai bien lu et compris ». Un PDF ouvert HORS de l'app (« Ouvrir »,
     « Télécharger ») compte aussi, de l'ouverture jusqu'au retour dans l'app
     (plafonné — voir ptExt), et figure à part sur le PDF signé. */
  var RT_WPM = 180, RT_PAGE_S = 15, RT_PAGE_NOTXT_S = 76, rtEstCache = {};
  function rtEstimateDoc(key) {
    if (rtEstCache[key] != null) return rtEstCache[key];
    var pages = ((window.PAGES && window.PAGES[key]) || []).length;
    var txt = window.PDFTEXT && window.PDFTEXT[key], words = 0;
    if (txt && txt.length) txt.forEach(function (x) {
      String((x && x.t) || '').split(/\s+/).forEach(function (w) { if (/[0-9A-Za-zÀ-ÿ]/.test(w)) words++; });
    });
    var sec = words ? Math.round(words / RT_WPM * 60 + pages * RT_PAGE_S) : pages * RT_PAGE_NOTXT_S;
    // Sans le texte (pdftext.js pas encore chargé), on ne fige pas l'estimation.
    if (words || (window.PDFTEXT && Object.keys(window.PDFTEXT).length)) rtEstCache[key] = sec;
    return sec;
  }
  // Documents officiels d'une fiche (ceux affichés par renderProcedure).
  function rtDocKeys(pid) {
    return (pid === 'centralisateur' ? ['centralisateur', 'centralisateur-dessin'] : [pid])
      .filter(function (k) { return ((window.PAGES && window.PAGES[k]) || []).length; });
  }
  function rtEstimateFiche(pid) {
    return rtDocKeys(pid).reduce(function (t, k) { return t + rtEstimateDoc(k); }, 0);
  }
  function rtFmtEst(sec) { return sec ? '≈ ' + Math.max(1, Math.round(sec / 60)) + ' min' : ''; }
  // Chrono affiché dans le lecteur : « 0:42 », « 12:05 », « 1:02:09 ».
  function rtClock(ms) {
    var s = Math.floor((ms || 0) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    s = s % 60;
    return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + s).slice(-2);
  }
  /* Le temps de lecture vaut pour UNE révision du document et UNE
     attestation : une nouvelle révision (date_revision changée) ou une
     attestation signée le remettent à zéro — sinon la prochaine attestation
     reprendrait un temps de lecture d'un autre document ou d'une autre fois. */
  function ptDocRevOf(id) {
    var p = DATA.filter(function (x) { return x.id === id; })[0];
    return p ? String(p.date_revision || p.date_creation || '') : '';
  }
  function ptDocRevCheck(id) {
    try {
      var rev = ptDocRevOf(id), k = pkey('pt_doc_rev_' + id), was = localStorage.getItem(k);
      if (was !== null && was !== rev) {
        localStorage.removeItem(pkey('pt_doc_' + id));
        localStorage.removeItem(pkey('pt_docx_' + id));
      }
      if (was !== rev) localStorage.setItem(k, rev);
    } catch (e) {}
  }
  function ptDocReset(id) {
    try {
      localStorage.removeItem(pkey('pt_doc_' + id));
      localStorage.removeItem(pkey('pt_docx_' + id));
    } catch (e) {}
    if (PT.pid === id && PT.doc) {
      var run = PT.doc.on;
      PT.doc = mkClock(0);
      if (run) PT.doc.start();
    }
    rtPaint();
  }
  /* Après une attestation, les temps de consultation de la fiche et du quiz
     repartent aussi de zéro (figés avec l'attestation, voir attest_doc_) :
     une NOUVELLE attestation — quiz refait — porte les temps de cette
     reprise, pas le cumul de toutes les visites depuis la première fois. */
  function ptAttestReset(id) {
    ptDocReset(id);
    try {
      localStorage.removeItem(pkey('pt_read_' + id));
      localStorage.removeItem(pkey('pt_quiz_' + id));
    } catch (e) {}
    if (PT.pid === id) {
      var pr = PT.page && PT.page.on, qr = PT.quiz && PT.quiz.on;
      PT.page = mkClock(0); PT.quiz = mkClock(0);
      if (pr) PT.page.start();
      if (qr) PT.quiz.start();
    }
  }
  var rtTimer = null;
  // Démarre / arrête le chrono du document selon ce qui est à l'écran.
  function ptDocSync() {
    var on = !!(PT.pid && PT.doc && !document.hidden && (PT.docFs || PT.docInline));
    if (PT.doc) {
      if (on) PT.doc.start();
      else if (PT.doc.on) { PT.doc.pause(); ptFlush(); }
    }
    if (on && !rtTimer) rtTimer = setInterval(rtPaint, 1000);
    if (!on && rtTimer) { clearInterval(rtTimer); rtTimer = null; }
    rtPaint();
  }
  // Met à jour tout ce qui affiche le temps mesuré (lecteur + attestation).
  function rtPaint() {
    var ms = (PT.doc && PT.pid) ? PT.doc.ms() : 0;
    [].forEach.call(document.querySelectorAll('.rt-live'), function (el) {
      if (el.getAttribute('data-pid') !== PT.pid) return;
      var t = el.getAttribute('data-fmt') === 'clock' ? rtClock(ms) : (ms >= 1000 ? fmtDuration(ms) : 'pas encore ouvert');
      if (el.textContent !== t) el.textContent = t;
    });
    [].forEach.call(document.querySelectorAll('.attestcf-rt[data-pid]'), function (box) {
      if (box.getAttribute('data-pid') !== PT.pid) return;
      var est = parseInt(box.getAttribute('data-est'), 10) || 0;
      box.setAttribute('data-state', ms < 1000 ? 'none' : (est && ms < est * 500 ? 'short' : 'ok'));
    });
    [].forEach.call(document.querySelectorAll('.rt-prog[data-pid]'), function (el) {
      if (el.getAttribute('data-pid') !== PT.pid) return;
      rtProgPaint(el, ms, parseInt(el.getAttribute('data-est'), 10) || 0);
    });
  }
  /* ---- PDF ouvert HORS de l'app (« Ouvrir », « Télécharger ») ----
     Le toucher note l'heure d'ouverture ; si l'app passe alors en arrière-plan
     (visionneuse PDF du téléphone, nouvel onglet), le temps jusqu'au RETOUR
     dans l'app est ajouté au temps de lecture du document. Plafonné par
     ouverture au double du temps estimé (10 min au moins) : un téléphone
     laissé de côté ne gonfle pas la lecture. Cumulé à part (pt_docx_<fiche>)
     pour que le PDF signé dise quelle part a été lue hors de l'app.
     Mémorisé dans localStorage : si Android ferme l'app pendant la lecture,
     le temps est repris au redémarrage. Pas de passage en arrière-plan dans
     les 5 s (simple téléchargement sur ordinateur) : rien n'est compté. */
  var PTX_KEY = 'pt_ext', PTX_WAIT = 5000, PTX_MIN_S = 600, PTX_MAX_AGE = 12 * 3600000;
  var ptx = null;
  function ptxSave() {
    try {
      if (ptx) localStorage.setItem(pkey(PTX_KEY), JSON.stringify(ptx));
      else localStorage.removeItem(pkey(PTX_KEY));
    } catch (e) {}
  }
  function ptxOpen(pid) {
    ptx = { pid: pid, t0: Date.now(), away: false };
    ptxSave();
    var mine = ptx;
    setTimeout(function () {
      if (ptx === mine && !ptx.away && !document.hidden) { ptx = null; ptxSave(); }
    }, PTX_WAIT);
  }
  function ptxCredit() {
    var x = ptx; ptx = null; ptxSave();
    if (!x || !x.pid) return;
    var el = Date.now() - x.t0;
    if (!(el >= 1000) || el > PTX_MAX_AGE) return;
    var ms = Math.min(el, Math.max(rtEstimateFiche(x.pid) * 2, PTX_MIN_S) * 1000);
    if (PT.pid === x.pid && PT.doc) { PT.doc.acc += ms; ptFlush(); }
    else ptSet(pkey('pt_doc_' + x.pid), ptGet(pkey('pt_doc_' + x.pid)) + ms);
    ptSet(pkey('pt_docx_' + x.pid), ptGet(pkey('pt_docx_' + x.pid)) + ms);
    rtPaint();
    toast('Lecture du PDF ajoutée à ton temps de lecture : ' + fmtDuration(ms) + '.');
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('#view .pdfbox a.dl');
    if (a && PT.pid) ptxOpen(PT.pid);
  });
  document.addEventListener('visibilitychange', function () {
    if (!ptx) return;
    if (document.hidden) { ptx.away = true; ptxSave(); }
    else if (ptx.away) ptxCredit();
  });
  // Au démarrage : l'app a été fermée pendant la lecture hors de l'app.
  function ptxResume() {
    try { ptx = JSON.parse(localStorage.getItem(pkey(PTX_KEY)) || 'null'); } catch (e) { ptx = null; }
    if (ptx) ptxCredit();
  }
  // Barre de progression de la lecture (lecteur plein écran et fenêtre
  // d'attestation) : temps mesuré sur temps estimé, plafonnée à 100 %
  // (data-done="1" une fois l'estimé atteint). Cachée sans estimation.
  function rtProgPaint(el, ms, est) {
    var pct = est ? Math.min(100, Math.round(ms / (est * 1000) * 100)) : 0;
    el.style.display = est ? '' : 'none';
    el.setAttribute('aria-valuenow', pct);
    el.setAttribute('data-done', pct >= 100 ? '1' : '0');
    var bar = el.firstElementChild;
    if (bar) bar.style.width = pct + '%';
  }

  /* ---------- vue : accueil ---------- */
  var state = { q: '', cat: '', mach: '', fam: '' };
  // fam '' = foreuses ITH/CUBEX/V-30 (par défaut) ; 'diamant' = forage au diamant ;
  // 'english' / 'english-dd' = procédures en anglais, séparées comme les
  // sections françaises (long-trou ITH vs forage au diamant), jamais mêlées.
  // Le secteur anglais est dérivé du code (segment « DD » : PRO-DD-ST, SS-DD…).
  function enDD(p) { return String(p.code || '').toUpperCase().split('-').indexOf('DD') >= 0; }
  // Appartenance d'une procédure à une section. famille 'commun' = ITH + diamant.
  function inSection(p, fam) {
    if (fam === 'english') return p.famille === 'english' && !enDD(p);
    if (fam === 'english-dd') return p.famille === 'english' && enDD(p);
    if (p.famille === 'english') return false;
    if (p.famille === 'commun') return true;
    return fam === 'diamant' ? p.famille === 'diamant' : p.famille !== 'diamant';
  }
  function famData() {
    return DATA.filter(function (p) { return inSection(p, state.fam); });
  }
  /* Tri par code de procédure (PRO-OP-ITH-002 → 002A → 004 → 012…) : les
     segments numériques sont comparés en NOMBRES (002 avant 012, pas l'ordre
     alphabétique). Les fiches sans code vont à la fin, triées par titre. */
  function cmpCode(a, b) {
    var ca = String(a.code || '').toUpperCase(), cb = String(b.code || '').toUpperCase();
    if (!ca && !cb) return String(a.titre || '').localeCompare(String(b.titre || ''), 'fr');
    if (!ca) return 1;
    if (!cb) return -1;
    var ra = ca.match(/\d+|\D+/g) || [], rb = cb.match(/\d+|\D+/g) || [];
    for (var i = 0; i < Math.max(ra.length, rb.length); i++) {
      var x = ra[i], y = rb[i];
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      var nx = /^\d/.test(x), ny = /^\d/.test(y);
      if (nx && ny) { var d = parseInt(x, 10) - parseInt(y, 10); if (d) return d; }
      else { var c = x.localeCompare(y, 'fr'); if (c) return c; }
    }
    return 0;
  }
  // Classement des filtres : catégories par flux de travail, machines regroupées
  var CAT_ORDER = ['Forage', 'Alésage', 'Carottage & tube', 'Cimentation', 'Installation', 'Installation & plancher',
    'Manutention', 'Maintenance', 'Intervention', 'Déplacement', 'Équipements & véhicules', 'Démobilisation', 'Sécurité', 'Cadenassage'];
  // 'Foreuse au diamant' est volontairement absent : il équivaut à toute la
  // section Diamant (redondant comme filtre). On le regroupe quand même (pour
  // ne pas le confondre avec ITH), mais il ne s'affiche pas comme chip.
  var MACH_ORDER = ['ITH', 'V-30', 'Centralisateur', 'Marteau', 'Compresseur', 'DR-600', 'STM-1500', 'STOPEMASTER', 'VKING'];
  function mainMachine(m) {
    var s = norm(m);
    if (s.indexOf('cubex') >= 0) return 'ITH';   // CUBEX = foreuse ITH (même chose)
    if (s.indexOf('diamant') >= 0) return 'Foreuse au diamant';   // foreuse au diamant ≠ ITH
    if (s.indexOf('dr-600') >= 0 || s.indexOf('dr600') >= 0) return 'DR-600';
    if (s.indexOf('stm') >= 0) return 'STM-1500';
    if (s.indexOf('v-30') >= 0 || s.indexOf('v30') >= 0 || s.indexOf('aleseuse') >= 0) return 'V-30';
    if (s.indexOf('centralisateur') >= 0) return 'Centralisateur';
    if (s.indexOf('marteau') >= 0) return 'Marteau';
    if (s.indexOf('compresseur') >= 0 || s.indexOf('booster') >= 0) return 'Compresseur';
    if (s.indexOf('stopemaster') >= 0) return 'STOPEMASTER';
    if (s.indexOf('vking') >= 0 || s.indexOf('v-king') >= 0) return 'VKING';
    if (s.indexOf('ith') >= 0 || s.indexOf('foreuse') >= 0) return 'ITH';
    return null;
  }
  function machinesOf(p) {
    var set = {};
    (p.machines || []).forEach(function (m) { var g = mainMachine(m); if (g) set[g] = true; });
    return Object.keys(set);
  }

  function renderHome(view) {
    var D = famData();
    var diamant = state.fam === 'diamant';
    var english = state.fam === 'english';
    var englishDD = state.fam === 'english-dd';
    var cats = {}, machs = {};
    D.forEach(function (p) {
      cats[p.categorie] = (cats[p.categorie] || 0) + 1;
      machinesOf(p).forEach(function (m) { machs[m] = (machs[m] || 0) + 1; });
    });
    var catChips = CAT_ORDER.filter(function (c) { return cats[c]; }).map(function (c) {
      return '<button class="chip" data-cat="' + esc(c) + '" style="--c:' + catColor(c) + ';--ct:' + catTint(c) + '">' +
        esc(c) + ' <span class="ct">' + cats[c] + '</span></button>';
    }).join('');
    var machChips = MACH_ORDER.filter(function (m) { return machs[m]; }).map(function (m) {
      return '<button class="chip" data-mach="' + esc(m) + '">' + esc(m) + ' <span class="ct">' + machs[m] + '</span></button>';
    }).join('');

    view.innerHTML =
      // Tout en haut, sous le bandeau : la mise en cache automatique / en
      // arrière-plan s'affiche ici en LIGNE MINCE (discrète), jamais en carte.
      '<div class="wrap"><div id="offTop"></div></div>' +
      '<section class="hero"><div class="wrap">' +
        '<span class="eyebrow">' + ((english || englishDD) ? 'Health &amp; Safety · Drilling' : diamant ? 'Santé-Sécurité · Forage au diamant' : 'Santé-Sécurité · Forage') + '</span>' +
        '<h1>' + (english ? 'English — <span class="hl">ITH / CUBEX</span>'
          : englishDD ? 'English — <span class="hl">Diamond drilling</span>'
          : diamant ? 'Forage au <span class="hl">diamant</span>' : 'Procédures de forage <span class="hl">ITH / CUBEX</span>') + '</h1>' +
        '<p class="lead">' + (english
          ? 'English-language procedures for ITH/CUBEX long-hole drilling, V-30 boring, Stopemaster and general safety. Each card contains the official PDF, available offline.'
          : englishDD
          ? 'English-language procedures for diamond drilling: core barrel, set-up, remote drilling and safety systems. Each card contains the official PDF, available offline.'
          : diamant
          ? 'Procédures de forage au diamant de Machines Roger International : carottage, planchers, déplacements, sécurité. Chaque fiche contient le PDF officiel de la procédure, consultable même sans réseau.'
          : 'Toutes les procédures de travail de Machines Roger International, sur ton téléphone, même sans réseau. Chaque fiche contient le PDF officiel de la procédure.') +
        // Les statistiques détaillées vivent sur « Mon suivi » ; ici, seul le
        // lien croisé de secteur subsiste, en fin de texte.
        (diamant ? ' <a class="lead-x" href="#/procedures">Foreuses ITH / CUBEX »</a>'
          : english ? ' <a class="lead-x" href="#/english-dd">Diamond drilling »</a>'
          : englishDD ? ' <a class="lead-x" href="#/english">ITH / CUBEX »</a>' : '') +
        '</p>' +
      '</div></section>' +
      // Recherche mise en évidence : juste sous le titre, agrandie, et
      // COLLANTE sous la barre d'app quand on défile (toujours accessible).
      '<div class="srchbar"><div class="wrap"><div class="search">' + ICON.search +
        '<input id="q" type="search" placeholder="Rechercher une procédure, un équipement, une consigne…" aria-label="Rechercher une procédure" autocomplete="off">' +
      '</div></div></div>' +
      '<div class="toolbar"><div class="wrap">' +
        '<div class="chips" id="catChips">' +
          '<button class="chip on" data-cat="">Toutes</button>' + catChips +
        '</div>' +
        '<div class="chips" id="machChips"></div>' +
      '</div></div>' +
      // Sous les filtres, en marge : la disponibilité hors-ligne (fine ligne
      // quand le pack est complet). « Ma progression » vit désormais dans le
      // bandeau du haut (pastille + filet) — voir renderSectionProgress().
      '<div class="wrap"><div class="offline" id="offline"></div><div id="resumeRow"></div><div class="lrow"><div class="count" id="count"></div><div class="lmodes" id="lmode"></div></div><div class="plist2" id="grid"></div></div>' +
      // Installation après le contenu ; le hors ligne est en haut (compact).
      '<div class="wrap"><div class="install" id="install"></div></div>';

    // ---- Ma progression dans la section : barre + palier sobre. Toujours
    // visible (0 % donne l'objectif) ; se met à jour au retour d'une fiche. ----
    renderSectionProgress(D, english || englishDD);

    var q = $('#q');
    q.value = state.q;
    var qTimer = null;      // léger debounce : la recherche plein-texte balaie tous les PDF
    q.addEventListener('input', function () {
      state.q = q.value;
      clearTimeout(qTimer);
      qTimer = setTimeout(drawList, state.q.trim() ? 160 : 0);
    });
    // « voir plus / voir moins » des passages cités dans les résultats
    $('#grid').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.srmore-b'); if (!b) return;
      e.preventDefault();
      var more = b.previousElementSibling;
      if (more && more.classList.contains('srmore')) {
        var on = more.classList.toggle('open');
        b.textContent = on ? 'Voir moins' : '+ ' + more.childElementCount + ' autre' +
          (more.childElementCount > 1 ? 's' : '') + ' passage' + (more.childElementCount > 1 ? 's' : '');
      }
    });
    $('#catChips').addEventListener('click', function (e) {
      var b = e.target.closest('.chip'); if (!b) return;
      state.cat = b.getAttribute('data-cat') || '';
      $('#catChips').querySelectorAll('.chip').forEach(function (c) { c.classList.remove('on'); });
      b.classList.add('on');
      state.mach = '';            // la machine dépend de la tâche : on réinitialise
      updateMachChips();
      drawList();
    });
    bindChips('#machChips', 'mach');
    updateMachChips();
    drawList();
    renderInstall();
    renderOffline();
    verifyOfflineCache();
  }
  // Filtre machine conditionnel à la tâche : visible seulement si une catégorie
  // est choisie ET qu'elle compte plusieurs machines pertinentes.
  function updateMachChips() {
    var box = $('#machChips'); if (!box) return;
    var machs = {};
    famData().forEach(function (p) {
      if (!state.cat || p.categorie === state.cat) machinesOf(p).forEach(function (m) { machs[m] = (machs[m] || 0) + 1; });
    });
    var keys = MACH_ORDER.filter(function (m) { return machs[m]; });
    if (keys.length < 2) { box.innerHTML = ''; box.style.display = 'none'; return; }
    var chips = keys.map(function (m) {
      return '<button class="chip' + (state.mach === m ? ' on' : '') + '" data-mach="' + esc(m) + '">' +
        esc(m) + ' <span class="ct">' + machs[m] + '</span></button>';
    }).join('');
    box.innerHTML = '<button class="chip' + (state.mach === '' ? ' on' : '') + '" data-mach="">Tous les équipements</button>' + chips;
    box.style.display = 'flex';
  }

  /* ---------- disponibilité hors-ligne (pré-téléchargement) ---------- */
  var DL_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>';
  var INSTALL_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M12 7v7m0 0l-3-3m3 3l3-3"/><line x1="11" y1="18.5" x2="13" y2="18.5"/></svg>';
  var SIZES = window.ASSET_SIZES || {};

  // Fichiers de l'application — doit refléter les <script> d'index.html.
  // (La liste CORE du service-worker.js doit rester synchronisée.)
  var APP_FILES = ['index.html', 'styles.css', 'manifest.webmanifest', 'config.js', 'data.js',
    'data-diamant.js', 'data-securite.js', 'data-ith-new.js', 'data-english.js', 'quiz.js', 'essentiel.js',
    'pages.js', 'quiz_proc.js', 'quiz-diamant.js', 'quiz-diamant2.js',
    'quiz-hard3.js', 'quiz-dd-equip.js', 'quiz-securite.js', 'quiz-ith-new.js', 'quiz-atelier-sec.js', 'quiz-cadenassage.js', 'quiz-english.js', 'quiz-types.js',
    'pdftext.js', 'llm.js', 'chatbot.js', 'medias.js', 'app.js', 'sizes.js'];
  var BRAND_FILES = ['images/logo_roger.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];

  /* Suffixe ?r=<révision> sur les URLs de médias : quand un PDF officiel est
     révisé (date_revision change), seule cette URL change — le service worker
     re-télécharge CE fichier et purge l'ancien, au lieu de garder à jamais la
     vieille version en cache. Hors-ligne, l'ancienne copie reste servie en
     secours tant que la nouvelle n'est pas descendue. */
  var MEDIA_CACHE = 'mri-media-v1';        // même nom que dans service-worker.js
  var precacheBusy = false;                // un seul téléchargement (auto ou manuel) à la fois
  var bgFetchActive = false;               // Background Fetch en cours (Android : continue app fermée)
  /* Progression du téléchargement premier plan, conservée HORS du DOM :
     renderOffline() est rappelé à chaque changement de route (renderHome), et
     sans cet état il repeignait une carte vide — barre figée à 0 %, plus de
     bouton — alors que le téléchargement continuait en coulisse. */
  var dlManual = false;                    // true = « Tout télécharger » / « Mettre à jour »
  var dlProg = null;                       // { done, total, bytes, totalBytes, cur, eta, force }
  var REV_BY_ID = null;
  function mediaRev(id) {
    if (!REV_BY_ID) {
      REV_BY_ID = {};
      DATA.forEach(function (p) { REV_BY_ID[p.id] = p.date_revision || p.date_creation || ''; });
    }
    return REV_BY_ID[id] || '';
  }
  function withRev(u, id) { var r = mediaRev(id); return r ? u + '?r=' + encodeURIComponent(r) : u; }
  function offlineGroups() {
    var pdfs = [], pages = [];
    DATA.forEach(function (p) { pdfs.push(withRev('pdf/' + encodeURIComponent(p.id) + '.pdf', p.id)); });
    pdfs.push('pdf/centralisateur-dessin.pdf');
    if (window.PAGES) {
      Object.keys(window.PAGES).forEach(function (key) {
        (window.PAGES[key] || []).forEach(function (src) { if (src) pages.push(withRev(src, key)); });
      });
    }
    return [
      { label: 'Application et fiches', files: APP_FILES },
      // Optionnel : chaque page des PDF est déjà incluse en image dans les
      // fiches — le fichier PDF lui-même ne sert qu'aux boutons Ouvrir /
      // Télécharger (et reste pré-téléchargé en arrière-plan par le service
      // worker quand le réseau le permet).
      { label: 'PDF officiels', files: pdfs, media: true, optional: true },
      { label: 'Pages des PDF (images)', files: pages, media: true },
      { label: 'Logo et icônes', files: BRAND_FILES }
    ];
  }
  // Par défaut, le pack hors-ligne inclut TOUT (y compris les PDF officiels) :
  // seul un décochage explicite (« 0 ») les exclut.
  function includePdfs() { try { return localStorage.getItem('offline_pdfs') !== '0'; } catch (e) { return true; } }
  function activeGroups() {
    return offlineGroups().filter(function (g) { return !g.optional || includePdfs(); });
  }
  function offlineAssets() {
    var u = [];
    activeGroups().forEach(function (g) { u = u.concat(g.files); });
    return u;
  }
  function sizeOf(u) { return SIZES[u.split('?')[0]] || 0; }
  function sumBytes(files) { var b = 0; files.forEach(function (u) { b += sizeOf(u); }); return b; }
  function fmtMo(bytes) {
    if (bytes >= 1048576) {
      var mo = bytes / 1048576;
      return String(mo >= 10 ? Math.round(mo) : Math.round(mo * 10) / 10).replace('.', ',') + ' Mo';
    }
    return Math.max(1, Math.round(bytes / 1024)) + ' Ko';
  }
  function fmtDur(secs) {
    if (secs < 50) return '~' + Math.max(5, Math.round(secs / 5) * 5) + ' s';
    var m = Math.round(secs / 60);
    if (m < 60) return '~' + Math.max(1, m) + ' min';
    return '~' + Math.floor(m / 60) + ' h ' + ('0' + (m % 60)).slice(-2);
  }
  /* Estimation du temps de téléchargement : débit réel de la connexion
     (navigator.connection.downlink, en Mbit/s) quand le navigateur l'expose,
     sinon hypothèse prudente de 10 Mbit/s ; + latence par requête (4 en parallèle). */
  function estimateSecs(bytes, nFiles) {
    var mbps = (navigator.connection && navigator.connection.downlink) || 0;
    if (!mbps || mbps <= 0) mbps = 10;
    return (bytes * 8) / (mbps * 1e6) + (nFiles * 0.09) / 4;
  }
  var PDF_CODE = null;
  function fileLabel(u) {
    if (!PDF_CODE) {
      PDF_CODE = {};
      DATA.forEach(function (p) { PDF_CODE[p.id] = p.code || p.titre || ''; });
    }
    var name = decodeURIComponent((u.split('?')[0].split('/').pop() || u));
    if (u.indexOf('pdf/') === 0) {
      var code = PDF_CODE[name.replace(/\.pdf$/, '')];
      if (code) return name + ' — ' + code;
    }
    return name;
  }
  // Liste complète des fichiers, groupée, repliée sous « Voir les fichiers ».
  function offlineListHTML() {
    var groups = activeGroups(), count = 0, total = 0;
    var inner = groups.map(function (g) {
      var b = sumBytes(g.files); count += g.files.length; total += b;
      return '<div class="offgrp"><b>' + esc(g.label) + '</b><span>' + g.files.length +
        ' fichiers · ' + fmtMo(b) + '</span></div><ul class="offul">' +
        g.files.map(function (u) {
          return '<li data-u="' + esc(u) + '"><span class="offname">' + esc(fileLabel(u)) +
            '</span><span class="offsize">' + fmtMo(sizeOf(u)) + '</span></li>';
        }).join('') + '</ul>';
    }).join('');
    return '<details class="offlist"><summary>Voir les ' + count + ' fichiers (' + fmtMo(total) +
      ')</summary><div class="offlist-body">' + inner + '</div></details>';
  }
  function offlineReady() { try { return localStorage.getItem('offline_ready') === '1'; } catch (e) { return false; } }
  function isMediaUrl(u) {
    return u.indexOf('pdf/') === 0 || u.indexOf('images/pages/') >= 0 || u.indexOf('images/figures/') >= 0;
  }
  /* Le pack est-il DÉJÀ sur l'appareil, fichier par fichier ?
     Les js/css sont mis en cache par le service worker SOUS LEUR URL VERSIONNÉE
     (« app.js?v=285 ») alors que la liste du pack les nomme sans ?v= : une
     correspondance exacte les déclarerait absents et re-téléchargerait ~1,6 Mo
     d'octets identiques À CHAQUE DÉPLOIEMENT, sur chaque appareil. Les MÉDIAS
     gardent la correspondance exacte : leur ?r= identifie la révision, et
     ignorer la requête servirait une vieille version comme si elle était à jour. */
  function packMatch(u) {
    return isMediaUrl(u) ? caches.match(u) : caches.match(u, { ignoreSearch: true });
  }
  // Supprime du cache les anciennes révisions (même chemin, ?r= différent).
  function purgeOldRevs(c, u) {
    var target = new URL(u, location.href);
    return c.keys().then(function (ks) {
      return Promise.all(ks.map(function (k) {
        var ku = new URL(k.url);
        if (ku.pathname === target.pathname && k.url !== target.href) return c.delete(k);
      }));
    }).catch(function () {});
  }
  // Tout est-il RÉELLEMENT sur l'appareil ? (médias exacts + coquille app)
  function verifyAll() {
    if (!('caches' in window)) return Promise.resolve(false);
    var media = [];
    activeGroups().forEach(function (g) { if (g.media) media = media.concat(g.files); });
    return Promise.all(media.map(function (u) {
      return caches.match(u).then(function (r) { return !!r; });
    })).then(function (found) {
      if (!found.every(Boolean)) return false;
      return caches.match('./index.html', { ignoreSearch: true }).then(function (ix) {
        return ix ? caches.match('app.js', { ignoreSearch: true }).then(function (a) { return !!a; }) : false;
      });
    }).catch(function () { return false; });
  }
  /* AUDIT du pack : le drapeau « offline_ready » ne vaut que si les fichiers
     sont ENCORE dans le Cache Storage. Android/Samsung peuvent purger le cache
     pour « libérer de l'espace » (surtout quand le stockage persistant est
     refusé) : sans ce contrôle, l'app affichait « Disponible hors ligne » alors
     que tout était parti — découvert une fois sous terre, trop tard. L'audit
     est local (deux lectures de clés, aucune requête réseau) ; s'il manque des
     fichiers, le drapeau tombe, la pastille passe au rouge et le téléchargement
     automatique reprend là où c'était rendu (ensureOfflinePack). Il sert aussi
     à détecter le pack complété par le service worker sans attendre un clic. */
  var packMissing = -1;              // -1 = pas encore audité ; 0 = complet ; n = fichiers absents
  var packAuditAt = 0;
  function auditPack() {
    if (window.IS_APK || DEMO || !('caches' in window)) return Promise.resolve();
    packAuditAt = Date.now();
    var media = [];
    activeGroups().forEach(function (g) { if (g.media) media = media.concat(g.files); });
    if (!media.length) return Promise.resolve();
    return caches.open(MEDIA_CACHE).then(function (c) { return c.keys(); }).then(function (ks) {
      var have = {};
      ks.forEach(function (k) { have[k.url] = 1; });
      var missing = 0;
      media.forEach(function (u) { if (!have[new URL(u, location.href).href]) missing++; });
      // Coquille de l'app (cache versionné) : les deux fichiers vitaux suffisent.
      return Promise.all([
        caches.match('./index.html', { ignoreSearch: true }),
        caches.match('app.js', { ignoreSearch: true })
      ]).then(function (shell) {
        if (!shell[0] || !shell[1]) missing++;
        var wasReady = offlineReady();
        packMissing = missing;
        if (!missing && !wasReady) {
          try { localStorage.setItem('offline_ready', '1'); } catch (e) {}
          renderOffline();
        } else if (missing && wasReady) {
          // Des fichiers ont disparu depuis la dernière vérification : on
          // l'assume, on l'affiche, et on répare TOUT DE SUITE si on a du
          // réseau — pas au prochain événement 'online', qui ne viendra
          // jamais si on est resté en ligne pendant la purge.
          try { localStorage.removeItem('offline_ready'); } catch (e) {}
          renderOffline();
          ensureOfflinePack();
        }
        renderPackBadge();
      });
    }).catch(function () {});
  }
  // Version bon marché pour les rendus fréquents : audite au plus une fois par minute.
  function verifyOfflineCache() {
    if (Date.now() - packAuditAt > 60 * 1000) auditPack();
    else renderPackBadge();
  }
  /* Pastille d'état hors-ligne dans la barre du haut — visible en tout temps,
     sur toutes les pages : le foreur voit AVANT de descendre si le contenu est
     complet (vert), en cours de téléchargement (orange) ou incomplet (rouge). */
  function renderPackBadge() {
    var b = document.getElementById('packChip'); if (!b) return;
    var noNames = 'La liste des employés (choisir ton nom à l\'attestation) n\'est pas encore sur cet appareil — ' +
      'reste sur un réseau Internet quelques secondes, elle se télécharge toute seule';
    if (window.IS_APK) {
      // App Android : le contenu est embarqué à l'installation ; seule la
      // liste des employés doit venir du serveur.
      var ok = rosterReady();
      b.className = 'packchip ' + (ok ? 'ok' : 'warn'); b.textContent = ok ? 'Hors-ligne ✓' : 'Hors-ligne ?';
      b.title = ok ? 'Tout le contenu est intégré dans l\'app — fonctionne sous terre' : noNames;
      b.style.display = '';
      return;
    }
    if (DEMO || !('caches' in window) || !('serviceWorker' in navigator)) { b.style.display = 'none'; return; }
    var cls = 'packchip', txt = '', title = '';
    if (precacheBusy || bgFetchActive) {
      var pct = dlPct();
      if (!pct && bgSeen && bgSeen.total) pct = Math.min(100, Math.round(bgSeen.got / bgSeen.total * 100));
      cls += ' busy'; txt = '↓ ' + (pct ? pct + ' %' : '…');
      title = 'Téléchargement du contenu hors-ligne en cours — laisse l\'app ouverte avec du réseau';
    } else if (offlineReady()) {
      // Le drapeau prime sur un packMissing périmé : il n'est posé qu'après
      // vérification réelle (verifyAll ou audit) et l'audit le retire dès
      // qu'un fichier manque — alors que packMissing, lui, n'est rafraîchi
      // que par l'audit et peut dater d'avant une réparation réussie.
      if (rosterReady()) {
        cls += ' ok'; txt = 'Hors-ligne ✓';
        title = 'Tout le contenu est sur cet appareil — l\'app fonctionne sous terre';
      } else { cls += ' warn'; txt = 'Hors-ligne ?'; title = noNames; }
    } else if (packMissing > 0) {
      cls += ' warn'; txt = packMissing + ' manquant' + (packMissing > 1 ? 's' : '');
      title = packMissing + ' fichier(s) absent(s) de l\'appareil — reste sur le réseau, le téléchargement reprend tout seul';
    } else {
      cls += ' warn'; txt = 'Hors-ligne ?';
      title = 'Contenu hors-ligne pas encore téléchargé';
    }
    b.className = cls; b.textContent = txt; b.title = title;
    b.style.display = '';
  }
  /* Cartes de progression reconstruites À PARTIR de dlProg : renderOffline() est
     rappelé à chaque changement de route, il doit donc pouvoir repeindre une
     progression déjà en cours au lieu d'une carte vide. */
  function dlPct() {
    var p = dlProg;
    if (!p || !p.totalBytes) return 0;
    return Math.min(100, Math.round(p.bytes / p.totalBytes * 100));
  }
  function dlCardHTML(withList) {
    var p = dlProg || { done: 0, total: 0, bytes: 0, totalBytes: 0, cur: '', eta: '', force: false };
    return '<div class="offcard"><span class="offic">' + DL_ICON + '</span>' +
      '<div class="offtxt" style="flex:1"><b>' + (p.force ? 'Mise à jour' : 'Téléchargement') + ' en cours…</b>' +
      '<div class="offbar"><i id="offbar" style="width:' + dlPct() + '%"></i></div>' +
      '<span id="offcur" class="offcur" aria-live="polite">' + esc(p.cur || '') + '</span>' +
      '<span id="offstat">' + p.done + ' / ' + p.total + ' fichiers · ' + fmtMo(p.bytes) + ' / ' + fmtMo(p.totalBytes) + '</span>' +
      '<span id="offeta" class="offeta">' + esc(p.eta || 'Temps restant : calcul en cours…') + '</span>' +
      (withList ? offlineListHTML() : '') + '</div></div>';
  }
  /* Mise en cache automatique : LIGNE MINCE tout en haut de la page (#offTop),
     pas une carte — le détail complet reste dans l'infobulle. */
  function autoCardHTML() {
    var p = dlProg, pct = dlPct();
    return '<div class="dl-line" title="Laisse l\'app ouverte avec du réseau — le contenu se met en cache une seule fois.">' +
      '<span class="dl-ic" aria-hidden="true">' + DL_ICON + '</span>' +
      '<span class="dl-txt"><b>Préparation hors-ligne</b> · <span id="offautotxt" aria-live="polite">' +
      (p && p.totalBytes ? pct + ' % · ' + fmtMo(p.bytes) + ' / ' + fmtMo(p.totalBytes) : '…') + '</span></span>' +
      '<span class="dl-bar"><i id="offauto" style="width:' + pct + '%"></i></span></div>';
  }
  function renderOffline() {
    renderPackBadge();                       // la pastille du haut suit chaque changement d'état
    var box = $('#offline'); if (!box) return;
    /* Les téléchargements PASSIFS (automatique, arrière-plan) s'affichent en
       ligne mince tout en haut de la page (#offTop) ; les cartes détaillées
       (téléchargement manuel, invitation initiale) restent dans #offline. */
    var top = $('#offTop');
    if (top) top.innerHTML = '';
    if (window.IS_APK) {
      // App Android : rien à télécharger, carte informative seule. Le bouton
      // « Partager l'app » a été retiré.
      var vName = (window.__APK_OVERRIDE && window.__APK_OVERRIDE.name) ||
        (window.APK_BUILD && window.APK_BUILD.name) || '';
      box.innerHTML = '<div class="offline-line"><span class="ol-chk" aria-hidden="true">' + ICON.check + '</span>' +
        '<span><b>Disponible hors ligne</b> — tout le contenu est intégré dans l\'app' +
        (vName ? ' (contenu ' + esc(vName) + ')' : '') +
        ' et se met à jour tout seul quand il y a du réseau.</span></div>' + rosterLineHTML();
      initRosterLine(box);
      return;
    }
    if (DEMO || !('serviceWorker' in navigator)) { box.innerHTML = ''; return; }
    var files = offlineAssets(), totalBytes = sumBytes(files), nPdf = DATA.length + 1;
    /* Un téléchargement en cours PRIME sur « disponible hors ligne » : sinon la
       carte « Mettre à jour » s'affiche pendant une mise à jour forcée et son
       bouton ne fait rien (startPrecache sort tout de suite si un
       téléchargement tourne déjà). */
    if (precacheBusy) {
      if (dlManual) {
        box.innerHTML = dlCardHTML(false);
      } else {
        box.innerHTML = '';
        (top || box).innerHTML = autoCardHTML();
        if (!rosterReady()) { box.insertAdjacentHTML('beforeend', rosterLineHTML()); initRosterLine(box); }
      }
      return;
    }
    if (bgFetchActive) {
      // Téléchargement en arrière-plan (Background Fetch) : continue app fermée.
      // Ligne mince discrète en haut de page ; le bouton reste offert : si le
      // système gèle le téléchargement, l'utilisateur doit pouvoir reprendre
      // la main ici et maintenant.
      var bpc = (bgSeen && bgSeen.total) ? Math.min(100, Math.round(bgSeen.got / bgSeen.total * 100)) : 0;
      var seen = (bgSeen && bgSeen.total)
        ? fmtMo(bgSeen.got) + ' / ' + fmtMo(bgSeen.total) + ' · ' + bpc + ' %'
        : 'en cours…';
      box.innerHTML = '';
      (top || box).innerHTML = '<div class="dl-line" title="Le téléchargement se poursuit même si tu fermes l\'app ; une notification t\'avertit à la fin.">' +
        '<span class="dl-ic" aria-hidden="true">' + DL_ICON + '</span>' +
        '<span class="dl-txt"><b>Mise en cache hors-ligne</b> en arrière-plan · <span>' + seen + '</span></span>' +
        '<span class="dl-bar"><i style="width:' + bpc + '%"></i></span>' +
        '<button type="button" class="ol-btn" id="offNow" title="Annuler l\'arrière-plan et télécharger maintenant, app ouverte — sinon le téléchargement continue même app fermée ; une notification t\'avertit à la fin">Télécharger ici</button></div>';
      if (!rosterReady()) { box.insertAdjacentHTML('beforeend', rosterLineHTML()); initRosterLine(box); }
      var nowBtn = $('#offNow');
      if (nowBtn) nowBtn.onclick = function () { bgAbortThenForeground(); };
      return;
    }
    if (offlineReady()) {
      // Pack complet : simple ligne en marge sous les filtres (pas de carte).
      box.innerHTML = '<div class="offline-line"><span class="ol-chk" aria-hidden="true">' + ICON.check + '</span>' +
        '<span><b>Disponible hors ligne</b> — toutes les fiches' +
        (includePdfs() ? ', les ' + nPdf + ' PDF' : '') + ' et les figures (' + fmtMo(totalBytes) +
        ') sont sur cet appareil.</span>' +
        '<button type="button" class="ol-btn" id="offBtn">Mettre à jour</button></div>' + rosterLineHTML();
    } else {
      box.innerHTML = '<div class="offcard slim"><span class="offic">' + DL_ICON + '</span>' +
        '<div class="offtxt"><b>Consulter sans réseau (sous terre)</b>' +
        '<span>' + files.length + ' fichiers · ' + fmtMo(totalBytes) + ' · ' +
          fmtDur(estimateSecs(totalBytes, files.length)) + ' sur cette connexion</span>' +
        '<details class="offlist offmore"><summary>Options et liste des fichiers</summary>' +
          '<label class="offopt"><input type="checkbox" id="offPdf"' + (includePdfs() ? ' checked' : '') + '> ' +
          'Inclure aussi les ' + nPdf + ' fichiers PDF officiels (chaque page est déjà incluse en image)</label>' +
        '</details>' +
        offlineListHTML() + '</div>' +
        '<button class="btn" id="offBtn">Tout télécharger</button></div>' + rosterLineHTML();
      var pdfCb = $('#offPdf');
      if (pdfCb) pdfCb.onchange = function () {
        try { localStorage.setItem('offline_pdfs', pdfCb.checked ? '1' : '0'); } catch (e) {}
        renderOffline();
      };
    }
    $('#offBtn').onclick = function () { startPrecache(offlineReady()); };
    initRosterLine(box);
  }
  /* État de la liste des employés sous la carte hors-ligne : prête (N noms),
     ou manquante avec « Réessayer » — c'est elle qui permet de choisir son nom
     à l'attestation sous terre. */
  function rosterLineHTML() {
    if (!attestEndpoint()) return '';
    var n = rosterList().length;
    if (n) return '<div class="offline-line roster-line"><span class="ol-chk" aria-hidden="true">' + ICON.check + '</span>' +
      '<span><b>Liste des employés</b> — ' + n + ' noms sur cet appareil : ton nom se choisit aussi sous terre.</span></div>';
    return '<div class="offline-line roster-line warn"><span class="ol-chk" aria-hidden="true">!</span>' +
      '<span><b>Liste des employés pas encore sur cet appareil</b> — ' +
      (navigator.onLine ? (rosterBusy ? 'téléchargement en cours…' : 'le serveur des attestations ne répond pas depuis ce réseau.')
        : 'connecte-toi à Internet avant de descendre.') +
      ' Sans elle, sous terre, il faudra écrire ton nom au complet.</span>' +
      (navigator.onLine && !rosterBusy ? '<button type="button" class="ol-btn" id="rosterRetry">Réessayer</button>' : '') + '</div>';
  }
  function initRosterLine(box) {
    var r = box.querySelector('#rosterRetry');
    if (r) r.onclick = function () { rosterEnsure(true); renderOffline(); };
  }
  /* Téléchargement : 4 fichiers en parallèle ; les fichiers déjà sur
     l'appareil sont sautés (reprise après interruption) sauf en mode
     « Mettre à jour » (force=true) qui re-télécharge tout. Progression en
     fichiers ET en Mo, vitesse mesurée et temps restant réel. */
  function startPrecache(force) {
    if (window.IS_APK) return;
    var box = $('#offline'); if (!box) return;
    if (precacheBusy) {                       // un pré-chargement (auto) tourne déjà
      toast('Un téléchargement est déjà en cours — laisse-le finir.');
      return;
    }
    if (!navigator.onLine) {
      toast('Pas de réseau : lance le téléchargement quand tu as du Wi-Fi ou du signal.');
      return;
    }
    var urls = ['./'].concat(offlineAssets());
    var total = urls.length, totalBytes = sumBytes(urls);
    /* « Mettre à jour » re-télécharge TOUT (cache:'reload'), y compris les
       fichiers déjà à jour : sur un forfait cellulaire partagé, ça se demande. */
    if (force && typeof window.confirm === 'function' &&
        !window.confirm('Re-télécharger tout le contenu (' + fmtMo(totalBytes) + ') ?\n\n' +
          'Les fiches révisées se mettent déjà à jour toutes seules. Utilise plutôt le Wi-Fi.')) {
      return;
    }
    precacheBusy = true;
    dlManual = true;
    dlProg = { done: 0, total: total, bytes: 0, totalBytes: totalBytes, cur: '', eta: '', force: !!force };
    // Stockage persistant (au mieux) : évite que le système purge le pack.
    persistStorage();
    packHeartOn();          // le service worker ne doit pas télécharger le même pack en parallèle
    var topLine = $('#offTop'); if (topLine) topLine.innerHTML = '';   // la ligne mince du haut cède la place
    box.innerHTML = dlCardHTML(true);
    var done = 0, failed = 0, bytesDone = 0, netBytes = 0, netStart = Date.now(), i = 0, active = 0;
    var listEls = {};
    [].forEach.call(box.querySelectorAll('.offul li'), function (li) { listEls[li.getAttribute('data-u')] = li; });
    function mark(u, cls) { var li = listEls[u]; if (li) li.className = cls; }
    function refresh(u) {
      var pct = totalBytes ? Math.min(100, Math.round(bytesDone / totalBytes * 100)) : Math.round(done / total * 100);
      // L'état vit dans dlProg : renderOffline() peut ainsi repeindre la carte
      // à l'identique après un changement de route, sans perdre la progression.
      if (dlProg) { dlProg.done = done; dlProg.bytes = bytesDone; }
      var bar = $('#offbar'); if (bar) bar.style.width = pct + '%';
      var st = $('#offstat'); if (st) st.textContent = done + ' / ' + total + ' fichiers · ' + fmtMo(bytesDone) + ' / ' + fmtMo(totalBytes);
      var elapsed = (Date.now() - netStart) / 1000;
      if (elapsed > 3 && netBytes > 0) {
        var speed = netBytes / elapsed;
        var txt = 'Temps restant : ' + fmtDur(Math.max(0, totalBytes - bytesDone) / speed) + ' (' + fmtMo(speed) + '/s)';
        if (dlProg) dlProg.eta = txt;
        var eta = $('#offeta');
        if (eta) eta.textContent = txt;
      }
      var curTxt = u ? 'Télécharge : ' + fileLabel(u) : '';
      if (dlProg) dlProg.cur = curTxt;
      var cur = $('#offcur'); if (cur) cur.textContent = curTxt;
      renderPackBadge();
    }
    function finish() {
      // « Prêt hors ligne » seulement après VÉRIFICATION réelle du Cache
      // Storage (médias présents + coquille de l'app en cache) — plus de faux
      // « tout est enregistré ».
      verifyAll().then(function (ok) {
        precacheBusy = false;
        dlProg = null; dlManual = false;
        if (!failed && ok) { bgSetTries(0); packMissing = 0; try { localStorage.setItem('offline_ready', '1'); } catch (e) {} }
        renderOffline();
        if (!failed && !ok) {
          toast('Téléchargement terminé, mais la vérification est incomplète — rouvre l\'app puis réessaie « Tout télécharger ».');
          return;
        }
        toast(failed
        ? (failed > 1
          ? failed + ' fichiers n\'ont pas été téléchargés. Appuie encore sur « Tout télécharger » pour compléter — ce qui est déjà sur l\'appareil est conservé.'
          : 'Un fichier n\'a pas été téléchargé. Appuie encore sur « Tout télécharger » pour compléter — ce qui est déjà sur l\'appareil est conservé.')
        : 'Terminé : tout est disponible hors ligne (' + fmtMo(bytesDone) + ').');
        if (failed) storageFullCheck();
      });
    }
    function next() {
      if (i >= urls.length) { if (active === 0) finish(); return; }
      var u = urls[i++]; active++;
      var precheck = (!force && 'caches' in window) ? packMatch(u) : Promise.resolve(null);
      precheck.then(function (hit) {
        if (hit) { bytesDone += sizeOf(u); mark(u, 'ok'); return; }   // déjà sur l'appareil
        return fetch(u, force ? { cache: 'reload' } : {}).then(function (r) {
          if (!r || r.status !== 200) { failed++; mark(u, 'ko'); return; }
          // Refuse une réponse de repli du service worker (ancienne révision
          // servie via ignoreSearch) : la révision de r.url doit être celle
          // demandée, sinon on marquerait du périmé comme à jour.
          var wantQ = (u.indexOf('?') >= 0) ? u.slice(u.indexOf('?')) : '';
          if (r.url) {
            var gotQ = '';
            try { gotQ = new URL(r.url).search; } catch (e2) {}
            if (wantQ && gotQ !== wantQ) { failed++; mark(u, 'ko'); return; }
          }
          // Mise en cache EXPLICITE des médias (sans dépendre de l'interception
          // par le service worker, absente au tout premier chargement) + purge
          // des anciennes révisions du même fichier. Un échec de cache.put
          // (stockage plein) compte comme un ÉCHEC : le fichier téléchargé mais
          // pas rangé n'existera pas sous terre.
          // putP est TOUJOURS résolue (échec mémorisé dans putFailed) : un
          // c.put qui rejette pendant que blob() télécharge encore — ou après
          // que blob() a échoué — ne doit pas rester un rejet non géré.
          var putFailed = false;
          var putP = Promise.resolve();
          var isMedia = isMediaUrl(u);
          if (isMedia && 'caches' in window) {
            var copy = r.clone();
            putP = caches.open(MEDIA_CACHE).then(function (c) {
              return c.put(u, copy).then(function () { return purgeOldRevs(c, u); });
            }).catch(function () { putFailed = true; });
          }
          return r.blob().then(function (b) {           // attend le fichier COMPLET
            var n = (b && b.size) || sizeOf(u);
            return putP.then(function () {
              if (putFailed) { failed++; mark(u, 'ko'); }
              else { bytesDone += n; netBytes += n; mark(u, 'ok'); }
            });
          });
        });
      }).catch(function () { failed++; mark(u, 'ko'); })
        .then(function () { done++; active--; refresh(urls[i]); next(); });
    }
    refresh(urls[0]);
    for (var k = 0; k < 4; k++) next();
  }
  /* Rend le stockage PERSISTANT : sans lui, Android/Samsung peuvent effacer le
     pack hors-ligne pour « libérer de l'espace ». persist() est accordé
     d'office quand l'app est installée sur l'écran d'accueil ; s'il est refusé
     (app utilisée dans le navigateur), on le dit UNE fois, avec le remède. */
  var persistHinted = false;
  function persistStorage() {
    try {
      if (window.IS_APK) return;             // stockage natif : rien à demander
      if (!navigator.storage || !navigator.storage.persist) return;
      navigator.storage.persist().then(function (granted) {
        if (granted || persistHinted) return;
        persistHinted = true;
        var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || !!window.navigator.standalone;
        if (standalone) return;
        var seen = '';
        try { seen = localStorage.getItem('persist_hint') || ''; } catch (e) {}
        if (seen === '1') return;
        try { localStorage.setItem('persist_hint', '1'); } catch (e) {}
        // Marche à suivre selon la plateforme — pas de « bouton en haut à
        // droite » : sur iOS il n'existe pas, et sur Android il peut ne pas
        // être encore affiché (beforeinstallprompt pas encore émis).
        toast(isIOS()
          ? 'Conseil : ajoute l\'app à l\'écran d\'accueil (Partager → « Sur l\'écran d\'accueil ») — le contenu hors-ligne sera protégé contre le nettoyage automatique.'
          : 'Conseil : installe l\'app sur l\'écran d\'accueil — le téléphone protégera alors le contenu hors-ligne contre le nettoyage automatique du stockage.');
      }).catch(function () {});
    } catch (e) {}
  }
  // Stockage presque plein : la cause silencieuse d'un pack qui ne complète jamais.
  function storageFullCheck() {
    try {
      if (!navigator.storage || !navigator.storage.estimate) return;
      navigator.storage.estimate().then(function (est) {
        if (est && est.quota && (est.quota - (est.usage || 0)) < 20 * 1048576) {
          // Après le toast d'échec déjà affiché (5 s) : toast() n'a pas de
          // file d'attente, appeler tout de suite écraserait le message.
          setTimeout(function () {
            toast('Le stockage de l\'appareil est presque plein : libère de l\'espace pour garder toutes les procédures hors-ligne.');
          }, 5300);
        }
      }).catch(function () {});
    } catch (e) {}
  }
  /* ---------- pré-chargement AUTOMATIQUE du pack hors-ligne complet ----------
     Objectif : après la 1re ouverture AVEC réseau, TOUT le contenu (fiches,
     images, schémas ET PDF) se met en cache tout seul, en reprenant là où
     c'était rendu — sans consulter chaque fiche ni bouton à presser, et UNE
     SEULE FOIS (offline_ready coupe ensuite). Repris à chaque ouverture / au
     retour du réseau tant que ce n'est pas complet ; 3 fichiers en parallèle
     pour ne pas saturer la connexion. */
  function autoPrecache() {
    if (window.IS_APK || DEMO || !('caches' in window) || !navigator.onLine || offlineReady() || precacheBusy) return;
    precacheBusy = true;
    dlManual = false;
    persistStorage();
    packHeartOn();          // le service worker ne doit pas télécharger le même pack en parallèle
    var urls = ['./'].concat(offlineAssets());
    var totalBytes = sumBytes(urls);
    dlProg = { done: 0, total: urls.length, bytes: 0, totalBytes: totalBytes, cur: '', eta: '', force: false };
    renderOffline();                      // montre l'état « préparation » si la carte est à l'écran
    var done = 0, failed = 0, bytesDone = 0, fetched = 0, i = 0, active = 0;
    function tick() {
      if (dlProg) { dlProg.done = done; dlProg.bytes = bytesDone; }
      renderPackBadge();
      var bar = $('#offauto'); if (!bar) return;
      var pct = totalBytes ? Math.min(100, Math.round(bytesDone / totalBytes * 100)) : 0;
      bar.style.width = pct + '%';
      var t = $('#offautotxt'); if (t) t.textContent = pct + ' % · ' + fmtMo(bytesDone) + ' / ' + fmtMo(totalBytes);
    }
    function finish() {
      verifyAll().then(function (ok) {
        precacheBusy = false;
        dlProg = null;
        if (!failed && ok) { bgSetTries(0); packMissing = 0; try { localStorage.setItem('offline_ready', '1'); } catch (e) {} }
        renderOffline();
        if (!failed && ok && fetched > 0) toast('Application prête hors ligne (' + fmtMo(bytesDone) + ') — même sans réseau au fond.');
        // Échecs (réseau coupé en route) : on retentera à la prochaine ouverture / au retour du réseau.
        if (failed) storageFullCheck();
      });
    }
    function step() {
      if (i >= urls.length) { if (active === 0) finish(); return; }
      var u = urls[i++]; active++;
      packMatch(u).then(function (hit) {
        if (hit) { bytesDone += sizeOf(u); return; }             // déjà sur l'appareil (repris)
        return fetch(u, {}).then(function (r) {
          if (!r || r.status !== 200) { failed++; return; }
          var wantQ = (u.indexOf('?') >= 0) ? u.slice(u.indexOf('?')) : '';
          if (r.url && wantQ) { var gotQ = ''; try { gotQ = new URL(r.url).search; } catch (e) {} if (gotQ !== wantQ) { failed++; return; } }
          var isMedia = isMediaUrl(u);
          // Échec de rangement (stockage plein) = échec : sinon le pack serait
          // déclaré « prêt » avec des fichiers jamais mis en cache. putP est
          // TOUJOURS résolue (échec mémorisé) pour éviter un rejet non géré.
          var putFailed = false;
          var putP = Promise.resolve();
          if (isMedia) {
            var copy = r.clone();
            putP = caches.open(MEDIA_CACHE).then(function (c) { return c.put(u, copy).then(function () { return purgeOldRevs(c, u); }); })
              .catch(function () { putFailed = true; });
          }
          return r.blob().then(function (b) {
            var n = (b && b.size) || sizeOf(u);
            return putP.then(function () {
              if (putFailed) { failed++; } else { bytesDone += n; fetched++; }
            });
          });
        });
      }).catch(function () { failed++; })
        .then(function () { done++; active--; tick(); step(); });
    }
    tick();
    for (var k = 0; k < 3; k++) step();
  }
  /* Background Fetch (Android/Chrome) : télécharge le pack MÊME app fermée, avec
     une notification système. On ne passe que les fichiers MANQUANTS (reprise
     incrémentale). Le service worker range les réponses en cache et prévient la
     page (message « offline-pack-done »). Renvoie une promesse : true si le
     Background Fetch prend le relais, false sinon (iOS, quota refusé, ou essais
     épuisés) — l'appelant retombe alors sur le pré-chargement premier plan. */
  var BG_ID = 'mri-offline-pack';
  var BG_MAX_TRIES = 2;      // filet : au-delà, premier plan seulement (voir bgTries)
  var bgStarting = null;     // démarrage en vol, partagé par tous les déclencheurs
  /* Compteur d'essais Background Fetch. Si le service worker ne parvient pas à
     ranger les réponses en cache (appareil capricieux), rien n'arrive et on
     redemanderait 169 Mo à chaque ouverture : après BG_MAX_TRIES essais sans
     succès on bascule définitivement sur le pré-chargement premier plan, qui
     lui est vérifiable fichier par fichier. Remis à zéro dès que le pack est
     complet, et à chaque nouveau déploiement. */
  function bgTries() { try { return parseInt(localStorage.getItem('bg_tries') || '0', 10) || 0; } catch (e) { return 0; } }
  function bgSetTries(n) { try { localStorage.setItem('bg_tries', String(Math.max(0, n))); } catch (e) {} }
  /* L'utilisateur a appuyé sur « Télécharger ici » : il a explicitement choisi le
     premier plan. Distinct de bg_tries (budget de reprises automatiques) — un
     essai épuisé ne doit pas faire tuer un téléchargement qui avance bien. */
  function bgOptedOut() { try { return localStorage.getItem('bg_off') === '1'; } catch (e) { return false; } }
  function bgSetOptedOut() { try { localStorage.setItem('bg_off', '1'); } catch (e) {} }
  var bgSeen = null;                  // { got, total } de la dernière inspection, pour l'affichage
  var BG_POLL_MS = 60 * 1000;         // ré-inspection de la registration pendant le téléchargement
  var bgLastCheck = 0;
  var bgPoll = null;
  /* Le contrôle « le téléchargement avance-t-il ? » doit tourner PENDANT la
     session : une PWA installée reste ouverte des heures et ne redéclenche pas
     DOMContentLoaded. Sans ce battement, un téléchargement gelé par le système
     n'était détecté qu'au prochain démarrage à froid — c'est-à-dire jamais,
     pour l'utilisateur qui garde l'app en tâche de fond. */
  function bgPollStop() { if (bgPoll) { clearInterval(bgPoll); bgPoll = null; } }
  function bgSetActive(on) {
    bgFetchActive = !!on;
    if (!on) { bgPollStop(); bgSeen = null; return; }
    packHeartOn();
    if (bgPoll) return;
    bgPoll = setInterval(function () {
      if (!bgFetchActive) { bgPollStop(); return; }
      ensureOfflinePack();
    }, BG_POLL_MS);
  }
  /* Revendication du pack auprès du service worker. Lui aussi pré-télécharge les
     médias à son activation (precacheMedia) avec EXACTEMENT les mêmes URLs : sans
     ce signal, les deux boucles tiraient les ~162 Mo en parallèle à la première
     installation — double facture de données sur le forfait du foreur. */
  var packHeart = null;
  function packClaim() {
    if (!('serviceWorker' in navigator)) return;
    try {
      navigator.serviceWorker.ready.then(function (reg) {
        if (reg && reg.active) reg.active.postMessage({ type: 'pack-claim' });
      }).catch(function () {});
    } catch (e) {}
  }
  function packHeartOn() {
    packClaim();
    if (packHeart) return;
    packHeart = setInterval(function () {
      if (!precacheBusy && !bgFetchActive) { clearInterval(packHeart); packHeart = null; return; }
      packClaim();
    }, 20000);
  }
  var BG_STALL_MS = 10 * 60 * 1000;   // figé plus de 10 min entre deux inspections = gelé
  function bgClearWatch() { try { localStorage.removeItem('bg_watch'); } catch (e) {} }
  /* Le téléchargement d'arrière-plan AVANCE-t-il vraiment ? Certains Android
     (économiseur de batterie agressif, économiseur de données) suspendent le
     service de téléchargement de Chrome sans jamais émettre d'événement : la
     registration reste « en cours » pour toujours. Sans ce contrôle, la page
     la verrait à chaque ouverture, se croirait en bon chemin, et ne
     basculerait JAMAIS sur le pré-chargement premier plan — l'utilisateur
     serait alors plus mal loti qu'avant l'ajout du Background Fetch.
     On compare donc les octets reçus d'une observation à l'autre : tant que ça
     monte, on laisse faire ; figé trop longtemps, on tranche. */
  function bgProgressing(reg) {
    var got = reg.downloaded || 0, now = Date.now(), w = null;
    try { w = JSON.parse(localStorage.getItem('bg_watch') || 'null'); } catch (e) { w = null; }
    if (!w || typeof w.d !== 'number' || got > w.d) {     // 1re observation, ou ça progresse
      try { localStorage.setItem('bg_watch', JSON.stringify({ d: got, t: now })); } catch (e) {}
      return true;
    }
    return (now - w.t) < BG_STALL_MS;                     // pas encore concluant / gelé
  }
  /* navigator.serviceWorker.ready ne se résout JAMAIS si l'enregistrement du
     service worker échoue : sans borne, le repli premier plan ne partirait pas. */
  function swReady(ms) {
    return new Promise(function (resolve) {
      var settled = false;
      function done(v) { if (!settled) { settled = true; resolve(v); } }
      setTimeout(function () { done(null); }, ms);
      navigator.serviceWorker.ready.then(done, function () { done(null); });
    });
  }
  function startBackgroundFetch() {
    // iOS/Safari : l'API n'existe pas → false, la page retombe sur le premier plan.
    if (!('serviceWorker' in navigator) || !('BackgroundFetchManager' in window) || !window.BackgroundFetchManager) {
      return Promise.resolve(false);
    }
    if (bgStarting) return bgStarting;        // un seul démarrage à la fois (voir ensureOfflinePack)
    // Essais épuisés : on ne lance plus rien, mais on passe quand même vérifier
    // qu'aucune registration fantôme ne traîne (elle bloquerait le premier plan).
    var giveUp = bgTries() >= BG_MAX_TRIES, optedOut = bgOptedOut();
    bgLastCheck = Date.now();
    bgStarting = swReady(8000).then(function (reg) {
      if (!reg || !reg.backgroundFetch) return false;
      return reg.backgroundFetch.get(BG_ID).then(function (existing) {
        if (existing) {
          /* result vide = en cours… ou gelé par le système (voir bgProgressing).
             Le budget d'essais (giveUp) ne doit PAS entrer ici : il limite les
             LANCEMENTS, pas l'adoption. Tuer un téléchargement qui avance bien
             sous prétexte que le compteur est au maximum ferait perdre les
             octets en vol et retirerait le « continue app fermée ». */
          if (!existing.result && !optedOut && bgProgressing(existing)) {
            bgSeen = { got: existing.downloaded || 0, total: existing.downloadTotal || 0 };
            bgSetActive(true); renderOffline(); return true;
          }
          // Gelé, terminé, échoué, ou refusé par l'utilisateur : on libère l'id.
          var frozen = !existing.result && !optedOut;
          if (frozen) bgSetTries(bgTries() + 1);   // un blocage compte comme un essai raté
          try { if (existing.abort) existing.abort(); } catch (e) {}   // octets reçus conservés (backgroundfetchabort)
          bgClearWatch();
          bgSetActive(false);
          if (frozen) return false;                // → repli premier plan tout de suite
        }
        if (giveUp || optedOut) return false;
        var urls = ['./'].concat(offlineAssets());
        return Promise.all(urls.map(function (u) {
          return packMatch(u).then(function (r) { return r ? null : u; }).catch(function () { return u; });
        })).then(function (res) {
          var missing = res.filter(Boolean);
          if (!missing.length) {                          // déjà tout en cache
            bgSetTries(0); bgClearWatch(); packMissing = 0;
            try { localStorage.setItem('offline_ready', '1'); } catch (e) {}
            renderOffline(); return true;
          }
          /* Marge sur downloadTotal : dépasser le total annoncé fait AVORTER le
             téléchargement (spec Background Fetch), et sizes.js ne connaît pas
             './' et peut dater d'un fichier près. */
          var total = Math.round(sumBytes(missing) * 1.05) + 2 * 1024 * 1024;
          bgSetTries(bgTries() + 1);
          return reg.backgroundFetch.fetch(BG_ID, missing, {
            title: 'Procédures de forage — mise en cache hors-ligne',
            downloadTotal: total,
            icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }]
          }).then(function (r) {
            bgClearWatch();
            bgSeen = { got: (r && r.downloaded) || 0, total: (r && r.downloadTotal) || total };
            bgSetActive(true); renderOffline(); return true;
          }, function () {
            /* Refus au lancement. Si c'est parce qu'un fetch du même id vient de
               démarrer ailleurs, on le laisse vivre (sinon on lancerait EN PLUS
               un téléchargement premier plan des mêmes 169 Mo). */
            return reg.backgroundFetch.get(BG_ID).then(function (now) {
              if (now && !now.result) {
                bgSeen = { got: now.downloaded || 0, total: now.downloadTotal || 0 };
                bgClearWatch();               // registration adoptée : repartir d'une observation fraîche
                bgSetActive(true); renderOffline(); return true;
              }
              bgSetTries(bgTries() - 1);        // rien n'est parti : l'essai ne compte pas
              return false;
            }).catch(function () { bgSetTries(bgTries() - 1); return false; });
          });
        });
      });
    }).catch(function () { return false; })
      .then(function (used) { bgStarting = null; return used; });
    return bgStarting;
  }
  /* Assure la disponibilité hors-ligne : Background Fetch si dispo (Android,
     continue app fermée), sinon pré-chargement premier-plan (iOS, tant que
     l'app est ouverte). Ne fait rien si déjà prêt, hors-ligne, ou déjà en cours. */
  function ensureOfflinePack() {
    if (window.IS_APK || DEMO || !('caches' in window) || offlineReady() || !navigator.onLine) return;
    if (precacheBusy || bgStarting) return;   // jamais deux téléchargements à la fois
    /* Un téléchargement d'arrière-plan tourne : on ne relance rien, mais on
       RE-INSPECTE périodiquement la registration. C'est le seul moyen de voir
       qu'elle est gelée sans attendre un redémarrage complet de l'app —
       startBackgroundFetch décide ensuite (progresse → on laisse faire ; figée
       → on l'annule et on bascule au premier plan). */
    if (bgFetchActive && (Date.now() - bgLastCheck) < BG_POLL_MS) return;
    persistStorage();
    packHeartOn();
    startBackgroundFetch().then(function (used) { if (!used) autoPrecache(); });
  }
  /* Échappatoire manuelle pendant un téléchargement d'arrière-plan : l'utilisateur
     ne doit jamais rester coincé à regarder une barre qui n'avance pas. On annule
     l'arrière-plan (le service worker conserve les octets déjà reçus via
     backgroundfetchabort) puis on télécharge au premier plan, visible et
     vérifiable fichier par fichier. */
  function bgAbortThenForeground() {
    bgSetActive(false);
    bgClearWatch();
    bgSetOptedOut();                   // l'utilisateur a tranché : on reste au premier plan
    function go() { startPrecache(false); }
    if (!('serviceWorker' in navigator) || !('BackgroundFetchManager' in window)) { go(); return; }
    swReady(4000).then(function (reg) {
      if (!reg || !reg.backgroundFetch) return null;
      return reg.backgroundFetch.get(BG_ID).then(function (r) {
        if (r && r.abort) { try { return r.abort(); } catch (e) {} }
        return null;
      }).catch(function () { return null; });
    }).catch(function () { return null; }).then(go, go);
  }
  function bindChips(sel, key) {
    var box = $(sel);
    box.addEventListener('click', function (e) {
      var b = e.target.closest('.chip'); if (!b) return;
      state[key] = b.getAttribute('data-' + key) || '';
      box.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('on'); });
      b.classList.add('on');
      drawList();
    });
  }
  function matches(p) {
    if (!inSection(p, state.fam)) return false;
    if (state.cat && p.categorie !== state.cat) return false;
    if (state.mach && machinesOf(p).indexOf(state.mach) < 0) return false;
    if (state.q) {
      var hay = norm([p.titre, p.code, p.resume, p.categorie, (p.machines || []).join(' '),
        (p.consignes_securite || []).map(function (c) { return c.regle; }).join(' ')].join(' '));
      var ok = norm(state.q).split(/\s+/).every(function (t) { return hay.indexOf(t) >= 0; });
      if (!ok) return false;
    }
    return true;
  }
  function drawList() {
    var grid = $('#grid'), count = $('#count');
    if (!grid) return;
    var qStr = (state.q || '').trim();
    // Recherche « comme l'assistant » : dès qu'on tape 2 caractères et que
    // l'index plein-texte des PDF est prêt, on utilise le même moteur que la
    // bulle de conversation (chatbot.js) — synonymes, radicaux, tolérance aux
    // fautes, score par passage — et on affiche les passages cités.
    var S = window.MRI_SEARCH;
    if (qStr.length >= 2 && S && S.ready()) { grid.classList.add('srmode'); drawSearch(qStr, S, grid, count); return; }
    grid.classList.remove('srmode');
    renderListMode();
    // « Reprendre » : dernière fiche consultée de cette section (navigation seulement)
    var rr = $('#resumeRow');
    if (rr) {
      var lp = '';
      try { lp = localStorage.getItem(pkey('last_proc')) || ''; } catch (e) {}
      var p0 = lp ? DATA.filter(function (x) { return x.id === lp; })[0] : null;
      rr.innerHTML = (p0 && inSection(p0, state.fam))
        ? '<a class="resume-l" href="#/p/' + esc(p0.id) + '"><span>Reprendre</span><b>' + esc(p0.titre) + '</b>' + ICON.arrow + '</a>'
        : '';
    }
    var list = DATA.filter(matches).sort(cmpCode);
    count.textContent = list.length + (list.length > 1 ? ' procédures' : ' procédure');
    if (!list.length) { grid.innerHTML = '<div class="empty">Aucune procédure ne correspond à votre recherche.</div>'; return; }
    // Sections par TÂCHE (ordre du flux de travail) ou par MACHINE, au choix ;
    // à l'intérieur de chaque section, l'ordre reste celui des codes.
    var groupsHTML = function (items) {
      return buildGroups(items).map(function (g) {
        return '<div class="lgrp' + (g.code ? ' bycode' : '') + '">' +
          '<h3 class="lgrp-h">' + esc(g.label) +
            (g.sub ? '<span class="lgrp-sub">' + esc(g.sub) + '</span>' : '') +
            ' <span class="ct">' + g.items.length + '</span></h3>' +
          '<div class="lgrp-rows">' + g.items.map(card).join('') + '</div></div>';
      }).join('');
    };
    grid.innerHTML = pstLegend(list) + groupsHTML(list);
  }
  // Classement : 'code' (DÉFAUT) = annuaire par famille de codes,
  // 'cat' = sections par tâche, 'mach' = sections par machine — au choix,
  // mémorisé sur l'appareil.
  function listMode() {
    try {
      var v = localStorage.getItem('list_mode');
      return (v === 'mach' || v === 'cat') ? v : 'code';
    } catch (e) { return 'code'; }
  }
  function renderListMode() {
    var box = $('#lmode'); if (!box) return;
    var m = listMode();
    var mb = function (val, on, label, aria) {
      return '<button type="button" class="lmode-b' + (on ? ' on' : '') + '" data-m="' + val + '"' +
        ' aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + aria + '" title="' + aria + '">' +
        label + '</button>';
    };
    box.innerHTML =
      '<span class="lmode-t" id="lmodeT">Classer par&nbsp;:</span>' +
      '<div class="lmode" role="group" aria-labelledby="lmodeT">' +
        mb('code', m === 'code', ICON.hash + ' Code', 'Classer par code') +
        mb('cat', m === 'cat', ICON.clip + ' Tâche', 'Classer par tâche') +
        mb('mach', m === 'mach', ICON.gear + ' Machine', 'Classer par machine') +
      '</div>';
    [].forEach.call(box.querySelectorAll('.lmode-b'), function (b) {
      b.onclick = function () {
        try { localStorage.setItem('list_mode', b.getAttribute('data-m')); } catch (e) {}
        drawList();
      };
    });
  }
  // Signification des familles de codes — affichée à côté du préfixe dans
  // l'annuaire « Par code ». Ajouter ici toute nouvelle famille de codes.
  var CODE_FAMILY = {
    'PRO-DD-ST': 'Procédure de forage au diamant sous terre',
    'PRO-OP-DD': 'Procédure d\'opération — foreuse au diamant',
    'PRO-OP-ITH': 'Procédure d\'opération — foreuse ITH / CUBEX',
    'PRO-OP-SM': 'Procédure d\'opération — STOPEMASTER',
    'PRO-OP-BT3': 'Procédure d\'opération — camion-flèche BT-3',
    'PRO-OP-BU': 'Procédure d\'opération — foreuse VKING',
    'PRO-OP-CAT': 'Procédure d\'opération — tracteur Caterpillar',
    'PRO-OP-CIM': 'Procédure d\'opération — cimentation',
    'PRO-OP': 'Procédure d\'opération',
    'PRO-ITH': 'Procédure — foreuse ITH',
    'PRO-MEC': 'Procédure mécanique',
    'PRO-PT': 'Procédure — PIPETUB',
    'PRO-SEC': 'Procédure de sécurité',
    'SAN-SEC': 'Santé-sécurité',
    'SS-DD-ST': 'Santé-sécurité — forage au diamant sous terre',
    'STD-DD': 'Standard — forage au diamant',
    'DR-600-OP': 'Opération de la foreuse DR-600',
    'ATELIER-MEC': 'Procédure — atelier mécanique',
    'ATELIER-TRANSPORT': 'Procédure — transport atelier',
    'GES-SAN-SEC': 'Gestion santé-sécurité',
    'PRO-MEC-SM': 'Mechanical procedure — Stopemaster',
    'SS-DD': 'Health & safety — diamond drilling'
  };
  function buildGroups(list) {
    if (listMode() === 'code') {
      // Par code : annuaire par FAMILLE de codes (PRO-OP-ITH, PRO-DD-ST…) —
      // le préfixe sans les numéros de fin. La liste étant déjà triée par
      // cmpCode, les familles et leurs fiches sortent en ordre. La section
      // nomme la famille, chaque entrée rappelle donc sa tâche (g.code).
      var byPre = {}, order = [], sans = [];
      list.forEach(function (p) {
        if (!p.code) { sans.push(p); return; }
        var pre = String(p.code).toUpperCase().replace(/(-\d+[A-Z]?)+$/, '');
        if (!byPre[pre]) { byPre[pre] = []; order.push(pre); }
        byPre[pre].push(p);
      });
      var groups = order.map(function (pre) {
        return { label: pre, sub: CODE_FAMILY[pre] || '', items: byPre[pre], code: true };
      });
      if (sans.length) groups.push({ label: state.fam.indexOf('english') === 0 ? 'No code' : 'Sans code', items: sans, code: true });
      return groups;
    }
    if (listMode() === 'mach') {
      // Par machine : une procédure utilisée avec plusieurs machines apparaît
      // sous chacune (c'est comme ça qu'on la cherche sur le terrain).
      var by = {}, autres = [];
      list.forEach(function (p) {
        var ms = machinesOf(p);
        var extra = (p.machines || []).some(function (m) { return norm(m).indexOf('diamant') >= 0; }) ? ['Foreuse au diamant'] : [];
        var all = ms.concat(extra.filter(function (m) { return ms.indexOf(m) < 0; }));
        if (!all.length) { autres.push(p); return; }
        all.forEach(function (m) { (by[m] = by[m] || []).push(p); });
      });
      var groups = MACH_ORDER.filter(function (m) { return by[m]; })
        .map(function (m) { return { label: m, items: by[m] }; });
      Object.keys(by).forEach(function (m) {
        if (MACH_ORDER.indexOf(m) < 0) groups.push({ label: m, items: by[m] });
      });
      if (autres.length) groups.push({ label: state.fam.indexOf('english') === 0 ? 'Others' : 'Autres', items: autres });
      return groups;
    }
    var byCat = {};
    list.forEach(function (p) { (byCat[p.categorie] = byCat[p.categorie] || []).push(p); });
    return CAT_ORDER.filter(function (c) { return byCat[c]; })
      .concat(Object.keys(byCat).filter(function (c) { return CAT_ORDER.indexOf(c) < 0; }))
      .map(function (c) { return { label: c, items: byCat[c] }; });
  }
  function passageHTML(r, terms) {
    var it = r.item;
    return '<div class="srp"><div class="srp-t">« ' + window.MRI_SEARCH.highlight(it.text, terms) + ' »</div>' +
      '<a class="srp-src" href="#/p/' + esc(it.pid) + '">Ouvrir la fiche' + (it.source ? ' · ' + esc(it.source) : '') + ' →</a></div>';
  }
  function drawSearch(qStr, S, grid, count) {
    var eq = S.expandQuery(qStr);
    var res = S.search(qStr, eq, { noCut: true });
    // Portée = section courante + filtres actifs (catégorie, équipement).
    var inScope = {};
    DATA.forEach(function (p) {
      if (inSection(p, state.fam) &&
          (!state.cat || p.categorie === state.cat) &&
          (!state.mach || machinesOf(p).indexOf(state.mach) >= 0)) inScope[p.id] = p;
    });
    // Coupe de la traîne faible APRÈS filtrage (mêmes seuils que l'assistant :
    // ≥ 45 % du meilleur score de la portée, au moins les 3 meilleurs gardés).
    res = res.filter(function (r) { return !!inScope[r.item.pid]; });
    if (res.length) {
      var top = res[0].score, MINKEEP = 3;
      res = res.filter(function (r, idx) { return idx < MINKEEP || r.score >= top * 0.45; });
    }
    // Passages regroupés par procédure, groupes ordonnés par pertinence
    // (même logique que la bulle de conversation).
    var groups = [], gmap = {};
    res.forEach(function (r) {
      var p = inScope[r.item.pid];
      var g = gmap[p.id];
      if (!g) { g = gmap[p.id] = { p: p, best: r.score, items: [] }; groups.push(g); }
      g.items.push(r);
      if (r.score > g.best) g.best = r.score;
    });
    groups.sort(function (a, b) { return b.best - a.best; });
    // Procédures qui correspondent par leur fiche (titre, code, résumé,
    // consignes) via les mêmes variantes (radical, faute, synonyme) : chaque
    // mot tapé doit matcher par au moins une de ses variantes. Ajoutées après
    // les procédures citées.
    Object.keys(inScope).forEach(function (id) {
      if (gmap[id]) return;
      var p = inScope[id];
      var hay = norm([p.titre, p.code, p.resume, p.categorie, (p.machines || []).join(' '),
        (p.consignes_securite || []).map(function (c) { return c.regle; }).join(' ')].join(' '));
      var ok = eq.coreSets.length && eq.coreSets.every(function (set) {
        return set.some(function (w) { return hay.indexOf(w) >= 0; });
      });
      if (ok) groups.push({ p: p, best: 0, items: [] });
    });
    var nPass = groups.reduce(function (a, g) { return a + g.items.length; }, 0);
    if (!groups.length) {
      count.textContent = '0 procédure';
      grid.innerHTML = '<div class="empty">Aucune procédure ne correspond à votre recherche.<br>' +
        '<span class="srhint">Essaie d\'autres mots — ex. « bris de tige », « cadenassage », « distance surcompresseur ».</span></div>';
      return;
    }
    count.textContent = groups.length + (groups.length > 1 ? ' procédures' : ' procédure') +
      (nPass ? ' · ' + nPass + ' passage' + (nPass > 1 ? 's' : '') + ' cité' + (nPass > 1 ? 's' : '') + ' des PDF officiels' : '');
    var PER_GROUP = 3;   // passages visibles par procédure (le reste derrière « voir plus »)
    grid.innerHTML = groups.map(function (g, gi) {
      var h = card(g.p);
      if (g.items.length) {
        var head = g.items.slice(0, PER_GROUP), rest = g.items.slice(PER_GROUP);
        var inner = head.map(function (r) { return passageHTML(r, eq.terms); }).join('');
        if (rest.length) {
          inner += '<div class="srmore">' + rest.map(function (r) { return passageHTML(r, eq.terms); }).join('') + '</div>' +
            '<button type="button" class="srmore-b">+ ' + rest.length + ' autre' + (rest.length > 1 ? 's' : '') +
            ' passage' + (rest.length > 1 ? 's' : '') + '</button>';
        }
        h += '<details class="srdet"' + (gi === 0 ? ' open' : '') + '>' +
          '<summary>' + g.items.length + ' passage' + (g.items.length > 1 ? 's' : '') + ' du PDF officiel</summary>' +
          '<div class="srpass">' + inner + '</div></details>';
      }
      return '<div class="srgrp">' + h + '</div>';
    }).join('');
  }
  /* ---------- progression de section (engagement, ton sobre) ----------
     Affichée DANS LE BANDEAU du haut : pastille « n/N · % » (mini-barre) à
     côté du profil + filet vert au ras du bandeau qui se remplit. La phrase
     de palier vit dans l'infobulle de la pastille. Aucune animation, aucun
     badge — le sentiment d'avancement vient du remplissage du filet et des
     états sur les rangées. */
  function renderSectionProgress(P, inEnglish) {
    var chip = $('#prgChip'); if (!chip) return;
    var att = 0, quizOk = 0;
    P.forEach(function (p) {
      if (attestInfo(p.id)) { att++; return; }
      var t = (window.QUIZ_PROC && window.QUIZ_PROC[p.id] || []).length;
      var b = pqGetBest(p.id);
      if (b && t && b.n === t) quizOk++;
    });
    var pct = P.length ? Math.round(att / P.length * 100) : 0;
    var left = P.length - att;
    var msg;
    if (inEnglish) {
      msg = pct === 100 ? 'Section complete — every procedure is certified.'
        : pct >= 75 ? 'Almost there — ' + left + ' left to certify.'
        : pct >= 50 ? 'Good progress — more than half certified.'
        : pct >= 25 ? 'Well underway.'
        : att > 0 ? 'Good start — keep going one card at a time.'
        : 'Start with one card — read, take the quiz, certify.';
    } else {
      msg = pct === 100 ? 'Section complète — toutes les procédures sont attestées.'
        : pct >= 75 ? 'Presque au bout — encore ' + left + ' à attester.'
        : pct >= 50 ? 'Bonne progression — plus de la moitié est attestée.'
        : pct >= 25 ? 'En bonne voie.'
        : att > 0 ? 'Départ pris — une fiche à la fois.'
        : 'Commence par une fiche : lecture, quiz, attestation.';
    }
    chip.className = 'prgchip' + (pct === 100 ? ' done' : '');
    chip.style.display = '';
    // Sur petit écran, la pastille remplace le lien « Suivi » (voir CSS).
    var bar = $('#appbar'); if (bar) bar.classList.add('has-prg');
    chip.title = (inEnglish ? 'My progress: ' : 'Ma progression : ') +
      att + ' / ' + P.length + (inEnglish ? ' certified' : ' attestées') +
      (quizOk ? ' · ' + quizOk + (inEnglish ? ' quiz done, to certify' : ' quiz à attester') : '') +
      ' — ' + msg;
    // « · % » masqué sur petit écran (.pc-p) : la mini-barre le montre déjà.
    var t = $('#prgChipTxt'); if (t) t.innerHTML = att + '/' + P.length + '<span class="pc-p"> · ' + pct + ' %</span>';
    var b = $('#prgChipBar'); if (b) b.style.width = pct + '%';
    var f = $('#appbarPrgBar'); if (f) f.style.width = pct + '%';
  }

  function card(p) {
    var col = catColor(p.categorie);
    // Rangée compacte : tout tient sur une ligne quand la place le permet
    // (code, titre, état) et passe à la ligne sinon — rien n'est tronqué.
    // Pas d'étiquette de tâche sur la rangée (liste épurée, demande du
    // propriétaire) : la tâche se lit au liséré gauche, à sa couleur, et en
    // titre de section dans le classement « Par tâche ».
    return '<a class="prow" href="#/p/' + esc(p.id) + '" style="--cat:' + col + '">' +
      '<div class="prow-main">' +
        (p.code ? '<span class="pcode">' + esc(p.code) + '</span>' : '') +
        '<span class="ptitle">' + esc(p.titre) + '</span>' +
        updBadge(p) +
      '</div>' +
      procState(p) +
      '<span class="parrow">' + ICON.arrow + '</span></a>';
  }
  /* ---------- aperçu au survol d'une rangée (souris seulement) ----------
     Après un court délai, une infobulle montre le RÉSUMÉ de la procédure —
     rien d'autre. Les écrans tactiles ne sont pas concernés. */
  var hoverTimer = null;
  function hoverHTML(p) {
    return '<p>' + esc(p.resume) + '</p>';
  }
  function initHoverCard() {
    // seulement les appareils avec un vrai curseur (pas les téléphones)
    if (!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches)) return;
    var el = document.createElement('div');
    el.className = 'hovercard';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    function hide() { clearTimeout(hoverTimer); el.classList.remove('on'); }
    document.addEventListener('mouseover', function (e) {
      var row = e.target && e.target.closest && e.target.closest('.prow');
      if (!row) { hide(); return; }
      var href = row.getAttribute('href') || '';
      if (href.indexOf('#/p/') !== 0) { hide(); return; }
      var pid = href.slice(4);
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(function () {
        var p = DATA.filter(function (x) { return x.id === pid; })[0];
        if (!p || !p.resume || !document.body.contains(row)) return;
        el.innerHTML = hoverHTML(p);
        el.style.borderTopColor = catColor(p.categorie);
        var r = row.getBoundingClientRect();
        el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 12)) + 'px';
        // sous la rangée si la place le permet, sinon au-dessus
        var h = el.offsetHeight;
        el.style.top = (r.bottom + 8 + h <= window.innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + 'px';
        el.classList.add('on');
      }, 250);
    });
    window.addEventListener('scroll', hide, true);
    window.addEventListener('hashchange', hide);
    document.addEventListener('click', hide, true);
  }

  // État de formation en toutes lettres (mêmes données locales que Mon suivi) :
  // vert = attestée ; ambre = quiz complété, il ne manque que l'attestation ;
  // gris = quiz commencé mais pas terminé. Rien = pas commencé.
  // Légende des pastilles d'état, pour qu'un premier utilisateur les
  // comprenne : seulement les états présents dans la liste affichée, et
  // rien du tout tant qu'aucune procédure n'a d'état.
  var PST_PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  function pstLegend(list) {
    var seen = {};
    list.forEach(function (p) { var m = /class="pst (\w+)"/.exec(procState(p)); if (m) seen[m[1]] = 1; });
    var items = [['ok', ICON.check, 'Complétée'], ['todo', PST_PEN, 'Attestation à signer'], ['mid', '', 'Quiz en cours']]
      .filter(function (x) { return seen[x[0]]; });
    if (!items.length) return '';
    return '<div class="pst-leg" aria-hidden="true">' + items.map(function (x) {
      return '<span><span class="pst ' + x[0] + '">' + x[1] + '</span>' + x[2] + '</span>';
    }).join('') + '</div>';
  }
  function procState(p) {
    var hasQuiz = !!(window.QUIZ_PROC && (window.QUIZ_PROC[p.id] || []).length);
    // Indicateur DISCRET (demande du propriétaire) : une petite pastille à
    // droite de la rangée au lieu des mots « Complétée / Pas complétée ».
    // Le sens reste dans l'infobulle et pour les lecteurs d'écran.
    // Icônes choisies pour se comprendre sans légende : coche = fait,
    // stylo = il reste à signer, anneau qui se remplit = progression du quiz.
    var dot = function (cls, lbl, inner, sty) {
      return '<span class="pst ' + cls + '" title="' + lbl + '" aria-label="' + lbl + '" role="img"' + (sty ? ' style="' + sty + '"' : '') + '>' + (inner || '') + '</span>';
    };
    if (attestInfo(p.id)) return dot('ok', 'Complétée (lecture attestée)', ICON.check);
    if (hasQuiz && pqCompleted(p)) return dot('todo', 'Quiz réussi, attestation à signer', PST_PEN);
    var b = pqGetBest(p.id);
    if (b) return dot('mid', 'Quiz en cours (' + b.s + '/' + b.n + ')', '', '--p:' + Math.max(8, Math.round(100 * b.s / (b.n || 1))) + '%');
    return '';
  }

  /* ---------- vue : procédure ---------- */
  function renderProcedure(view, id) {
    var p = DATA.filter(function (x) { return x.id === id; })[0];
    if (!p) { view.innerHTML = '<div class="wrap"><a class="back" href="#/procedures">' + ICON.back + ' Retour aux procédures</a><div class="empty">Procédure introuvable.</div></div>'; return; }
    updMarkSeen(id);            // fiche ouverte : le badge « Mise à jour » s'éteint
    var col = catColor(p.categorie);
    // Pour une procédure 'commun', le retour suit la section d'où l'on vient.
    var viaDiamant = (p.famille === 'commun') ? (state.fam === 'diamant') : (p.famille === 'diamant');
    var viaEnglish = p.famille === 'english';
    var backHref = viaEnglish ? (enDD(p) ? '#/english-dd' : '#/english') : viaDiamant ? '#/diamant' : '#/procedures';
    /* Libellé d'ACTION, le même dans toutes les sections : le bouton rouge
       affichait le nom de la section (« Forage au diamant », « Procédures de
       forage ITH / CUBEX »), qui se lisait comme un titre et non comme un
       retour. La destination, elle, reste la liste de la section d'origine. */
    var backLbl = viaEnglish ? ' Back to procedures' : ' Retour aux procédures';
    var metaItems = (p.machines || []).slice();
    if (p.date_creation) metaItems.push(p.date_creation);
    if (p.date_revision) metaItems.push('Rév. ' + p.date_revision);
    // Bouton de retour COLLANT et mis en évidence : la fiche est une longue page
    // (fiche, PDF, quiz, attestation) et le simple lien du haut disparaissait
    // dès qu'on descendait. Voir .back.backpill dans styles.css.
    var h = '<div class="wrap" style="--cat:' + col + '"><a class="back backpill" href="' + backHref + '">' + ICON.back +
      '<span class="bk-t">' + esc(backLbl.trim()) + '</span></a>' +
      '<div class="phead">' +
        '<h1>' + esc(p.titre) + '</h1>' +
        '<div class="tags" style="margin-top:.55rem">' +
          (p.code ? '<span class="code-tag">' + esc(p.code) + '</span>' : '') +
          '<span class="cat-tag" style="--cat:' + col + '">' + esc(p.categorie) + '</span></div>' +
        '<div class="meta">' +
          metaItems.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('<span class="dot"></span>') +
        '</div>' +
      '</div>';

    if (p.resume) h += '<div class="sec"><div class="lead2"><p>' + esc(p.resume) + '</p></div></div>';

    // Document officiel (PDF) — AU DÉBUT de la fiche
    if (DEMO) {
      h += '<div class="sec"><h2>Document officiel (PDF)</h2>' +
        '<div class="pdfcue"><span class="offic">' + ICON.doc + '</span><div class="cuetxt"><b>PDF non inclus dans cette démonstration publique</b>' +
        '<span>Les documents officiels (PDF) sont réservés à la version interne de Machines Roger International.</span></div></div></div>';
    } else {
      // Visionneuse in-page : pages du PDF rendues en images (fiable sur
      // mobile et hors-ligne, contrairement aux <iframe> de PDF). Repli sur
      // une <iframe> si les images de pages ne sont pas disponibles.
      var pdfBox = function (key, label) {
        var pdf = withRev('pdf/' + encodeURIComponent(key) + '.pdf', key);
        var pages = (window.PAGES && window.PAGES[key]) || [];
        var body = pages.length
          ? '<div class="pdfpages">' + pages.map(function (src, i) {
              return '<img src="' + esc(withRev(src, key)) + '" alt="' + esc(label) + ' — page ' + (i + 1) + '" loading="lazy">';
            }).join('') + '</div>'
          : '<iframe src="' + pdf + '#view=FitH" title="' + esc(label) + '" loading="lazy"></iframe>';
        // Visionneuse repliée par défaut : la fiche reste courte sur téléphone
        // (plus de bloc gris de 78vh) et les images de pages ne se chargent
        // qu'à l'ouverture. Un APERÇU (première page, rognée) reste visible
        // sous le pli : le toucher ouvre le document en PLEIN ÉCRAN
        // (visionneuse #docfs — voir initDocViewer).
        var est = rtFmtEst(rtEstimateDoc(key));   // temps de lecture estimé
        var thumb = pages.length
          ? '<button type="button" class="pv-thumb" data-doc="' + esc(key) + '" data-label="' + esc(label) + '">' +
            '<img src="' + esc(withRev(pages[0], key)) + '" alt="Aperçu : ' + esc(label) + ', page 1" loading="lazy">' +
            '<span class="pv-more">Aperçu — toucher pour lire en plein écran (' + pages.length + ' page' + (pages.length > 1 ? 's' : '') +
            (est ? ' · lecture ' + est : '') + ')</span></button>'
          : '';
        return '<div class="pdfbox">' +
          '<div class="bar"><b>' + esc(label) + '</b><span class="sp"></span>' +
            '<a class="dl" href="' + pdf + '" target="_blank" rel="noopener">' + ICON.open + 'Ouvrir</a>' +
            '<a class="dl" href="' + pdf + '" download>' + ICON.dl + 'Télécharger</a></div>' +
          '<details class="pdfview"><summary><span class="pv-chev" aria-hidden="true">' + ICON.chev + '</span>Feuilleter le document ici' +
            (pages.length ? '<span class="pv-n">' + pages.length + ' page' + (pages.length > 1 ? 's' : '') +
              (est ? ' · ' + est : '') + '</span>' : '') +
          '</summary>' + body + '</details>' +
          thumb + '</div>';
      };
      var pdfInner = pdfBox(p.id, p.code || p.titre);
      if (p.id === 'centralisateur') {
        pdfInner += '<div style="margin-top:1rem">' + pdfBox('centralisateur-dessin', 'Dessin technique du centralisateur') + '</div>';
      }
      h += '<div class="sec"><h2><span class="h2ic h2ic-doc" aria-hidden="true">' + ICON.doc + '</span>Document officiel (PDF)</h2>' + pdfInner + '</div>';
    }

    // Vidéo(s) et audio(s) de formation de la fiche (medias.js).
    var fm = ficheMedias(p);
    if (fm.videos.length) {
      h += '<div class="sec"><h2><span class="h2ic h2ic-doc" aria-hidden="true">' + ICON.play + '</span>Vidéo de formation</h2>' +
        '<div class="pvids">' + fm.videos.map(videoHTML).join('') + '</div></div>';
    }
    if (fm.audios.length) {
      h += '<div class="sec"><h2><span class="h2ic h2ic-doc" aria-hidden="true">' + ICON.audio + '</span>' +
        (fm.audios.every(function (a) { return a.genre === 'podcast'; }) ? 'Podcast sur la procédure' : 'Audio de formation') + '</h2>' +
        '<div class="pvids">' + fm.audios.map(audioHTML).join('') + '</div></div>';
    }
    // Outil 3D du plancher (PRO-DD-ST-003) : étapes de construction une à une.
    if (P3D[p.id]) {
      h += '<div class="sec"><h2><span class="h2ic h2ic-doc" aria-hidden="true">' + ICON.cube + '</span>Plancher en 3D</h2>' +
        (P3D_VISITE[p.id] ? '<a class="p3d-open" href="#/3d/' + esc(p.id) + '/visite">' + ICON.cube +
          '<span><b>Voir en 3D</b><small>Construire le plancher en 18 étapes, dernière version de la Visite Plancher (réseau requis)</small></span></a>' +
          '<a class="p3d-open p3d-visite p3d-lien" href="' + esc(P3D_VISITE[p.id]) + '" target="_blank" rel="noopener">' + ICON.open +
          '<span><b>Ouvrir la Visite Plancher</b><small>Lien direct vers la page « Construire le plancher » du site (nouvel onglet) :<br>' +
          esc(P3D_VISITE[p.id].replace(/^https:\/\//, '')) + '</small></span></a>' : '') +
        '<a class="p3d-open' + (P3D_VISITE[p.id] ? ' p3d-visite' : '') + '" href="#/3d/' + esc(p.id) + '">' + ICON.cube +
          '<span><b>' + (P3D_VISITE[p.id] ? '3D hors ligne' : 'Voir en 3D') + '</b>' +
          '<small>Les étapes de construction une à une, à consulter pendant qu\'on bâtit le plancher (aussi hors ligne)</small></span></a>' +
        '</div>';
    }
    // Appareil du gestionnaire (jeton GitHub enregistré) : raccourci d'ajout.
    if (ghTok()) {
      h += '<p class="pvid-add"><a href="#/medias/' + esc(p.id) + '">' + ICON.play + ' Ajouter une vidéo ou un audio à cette fiche</a></p>';
    }

    // (Section « Photos et schémas » retirée à la demande : les pages du PDF
    // officiel les montrent déjà.)

    // (Section « Objectif » retirée à la demande.)

    // (Section « Équipements de protection » retirée à la demande.)

    // Quiz de la procédure (couvre l'information importante) — questions et
    // types mélangés (choix de réponse, vrai/faux, plusieurs réponses, ordre).
    var pqList = (window.QUIZ_PROC && window.QUIZ_PROC[p.id]) || [];
    if (pqList.length) {
      var best = pqGetBest(p.id);
      // ordre d'affichage mélangé ; data-i garde l'index d'origine pour la correction
      var pqOrder = shuffle(pqList.map(function (_, j) { return j; }));
      var pqCtx = { proc: p.id, titre: p.titre || p.code || '' };
      var pqitems = pqOrder.map(function (oi, disp) { return pqItemHTML(pqList[oi], oi, disp + 1, pqCtx); }).join('');
      h += '<div class="sec seccard sc-quiz"><h2>Quiz — valider mes connaissances</h2>' +
        '<details class="pquiz" data-proc="' + esc(p.id) + '">' +
          '<summary><span class="pq-qic" aria-hidden="true">' + ICON.question + '</span>' +
          '<span class="pqs-t">' + pqList.length + ' questions - réponse corrigée immédiatement</span>' +
          '<span class="pqs-n">' + pqList.length + ' questions</span>' +
          '<span class="pqs-b">' + (best ? 'Meilleur : ' + best.s + '/' + best.n : 'Commencer') + '</span></summary>' +
          '<div class="pqbody">' +
            '<div class="pq-prog" aria-hidden="true"><i></i></div>' +
            '<div class="pq-mid" aria-live="polite"></div>' +
            pqitems +
            '<div class="pq-actions"><button type="button" class="btn ghost pq-reset">Recommencer</button>' +
            (pqGetFails(p.id).length ? '<button type="button" class="btn ghost pq-review">Réviser mes erreurs (' + pqGetFails(p.id).length + ')</button>' : '') +
            '<span class="pq-score" aria-live="polite"></span></div>' +
            '<div class="pq-summary" aria-live="polite"></div>' +
          '</div>' +
        '</details></div>';
    }

    // Attestation de lecture — DIRECTEMENT après le quiz (formulaire toujours visible).
    h += attestationHTML(p);

    if (p.historique && p.historique.length) {
      h += '<div class="sec seccard sc-hist"><h2><span class="h2ic h2ic-hist" aria-hidden="true">' + ICON.clock + '</span>Historique des révisions</h2>' +
        '<div class="scbody tscroll"><table class="hist"><thead><tr><th>Date</th><th>Modification</th><th>Par</th></tr></thead><tbody>' +
        p.historique.map(function (r) { return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.description) + '</td><td>' + esc(r.par) + '</td></tr>'; }).join('') +
        '</tbody></table></div></div>';
    }

    h += '</div>';
    view.innerHTML = h;
    ptStartPage(p.id);          // démarre le chrono de consultation (suivi gestionnaire)
    try { localStorage.setItem(pkey('last_proc'), p.id); } catch (e) {}
    initChecklistState();
    initDocViewer();
    initVideos();
    initDocInlineWatch();
    initProcQuiz(p.id);
    initAttestation(p);
  }
  function sec(title, inner) { return '<div class="sec"><h2>' + esc(title) + '</h2>' + inner + '</div>'; }

  /* ---------- vidéos de formation ----------
     Lues en continu depuis le site (videos/ et audio/, hors du cache hors-ligne : une
     vidéo pèse des dizaines de Mo — le service worker les laisse passer pour
     que l'avance rapide fonctionne). preload="none" : rien n'est téléchargé
     tant qu'on n'appuie pas sur Lecture. Dans l'APK, la vidéo est embarquée ;
     un APK plus ancien qui ne l'a pas encore la lit depuis le site. Échec
     (hors ligne) : un message le dit au lieu d'un cadre noir muet. */
  var VIDEO_SITE = 'https://frankyray21.github.io/Procedures-Forage-MRI/';
  // Médias d'une fiche : ceux des données (champs videos / audios) + medias.js.
  /* ---------- vue : outil 3D (#/3d/<fiche>) ----------
     Module chargé à la demande (plancher-3d/outil.js et three.js dans
     vendor/three) : rien de tout ça n'alourdit le démarrage de l'app. Le
     service worker garde ces fichiers sur l'appareil dès le premier affichage,
     pour la consultation hors ligne sous terre. */
  var P3D = { 'pro-dd-st-003': 'plancher-3d/outil.js' };
  // Visite 3D complète (dépôt Visite-Plancher-MRI, site à part) : lien direct,
  // donc toujours sa dernière version publiée.
  var P3D_VISITE = { 'pro-dd-st-003': 'https://frankyray21.github.io/Visite-Plancher-MRI/' };
  var p3dFin = null, p3dJeton = 0;
  function fermer3D() {
    p3dJeton++;
    if (p3dFin) { try { p3dFin(); } catch (e) {} p3dFin = null; }
    document.documentElement.classList.remove('p3d-on');
  }
  function render3D(view, id) {
    fermer3D();
    var visite = /\/visite$/.test(id);
    if (visite) id = id.replace(/\/visite$/, '');
    var src = visite ? P3D_VISITE[id] : P3D[id];
    if (!src) { location.replace('#/procedures'); return; }
    var retour = '#/p/' + id;
    if (visite) {
      var jetonV = ++p3dJeton;
      // Visite 3D complète (site Visite-Plancher-MRI) affichée dans l'app :
      // c'est toujours sa dernière version publiée.
      document.documentElement.classList.add('p3d-on');
      view.innerHTML = '<div class="p3d-hote"><div class="p3d p3d-vis">' +
        '<div class="p3d-visbar"><a href="' + retour + '" class="p3d-visret">&larr; Retour à la fiche</a>' +
        '<span>Construire le plancher en 3D</span></div>' +
        (navigator.onLine === false
          ? '<div class="p3d-vue"><div class="p3d-msg err">La visite 3D demande une connexion Internet. Sans réseau, utilise « Étapes de construction en 3D » sur la fiche.</div></div>'
          : '<iframe class="p3d-visframe" src="' + esc(src) + '" title="Visite 3D du plancher" allow="fullscreen; autoplay" allowfullscreen></iframe>') +
        '</div></div>';
      // Même origine que le site (frankyray21.github.io) : on choisit pour
      // l'utilisateur « Construire le plancher » sur la première page de la
      // visite (comme son adresse #video). Ailleurs (APK) : la page d'accueil
      // de la visite reste affichée, avec ce même choix.
      var fr = view.querySelector('.p3d-visframe');
      if (fr) fr.addEventListener('load', function () {
        var essais = 0;
        (function choisir() {
          if (jetonV !== p3dJeton) return;
          try {
            var d = fr.contentDocument, b = d && d.getElementById('acc-construire'), acc = d && d.getElementById('accueil');
            if (b && acc && !acc.hidden && b.offsetParent) { b.click(); return; }
          } catch (e) { return; }     // autre origine : on laisse l'accueil
          if (++essais < 120) setTimeout(choisir, 500);
        })();
      });
      var ret = view.querySelector('.p3d-visret');
      ret.addEventListener('click', function (e) {
        if (prevFiche3D === retour) { e.preventDefault(); history.back(); }
      });
      return;
    }
    var quitter = function () {
      // Retour à la fiche : par l'historique si on en vient (garde sa position).
      if (prevFiche3D === retour) history.back(); else location.hash = retour;
    };
    document.documentElement.classList.add('p3d-on');
    view.innerHTML = '<div class="p3d-hote"><div class="p3d"><div class="p3d-vue"><div class="p3d-msg">Chargement de la 3D…</div></div></div></div>';
    var hote = view.firstChild, jeton = ++p3dJeton;
    var sc = document.querySelector('script[src*="app.js?v="]');
    var av = (sc && (sc.src.match(/[?&]v=(\d+)/) || [])[1]) || '0';
    import('./' + src + '?v=' + av).then(function (m) {
      if (jeton !== p3dJeton) return;
      p3dFin = m.ouvrir(hote, { fermer: quitter });
    }).catch(function () {
      if (jeton !== p3dJeton) return;
      hote.innerHTML = '<div class="p3d"><div class="p3d-vue"><div class="p3d-msg err">' +
        (navigator.onLine === false
          ? 'La 3D n\'est pas encore sur cet appareil. Ouvre-la une fois avec du réseau : elle restera ensuite disponible hors ligne.'
          : 'La 3D n\'a pas pu être chargée. Réessaie dans un moment.') +
        '</div><a class="p3d-fermer" href="' + retour + '" aria-label="Fermer la 3D">&times;</a></div></div>';
    });
  }

  function ficheMedias(p) {
    var m = (window.MEDIAS && window.MEDIAS[p.id]) || {};
    return { videos: (p.videos || []).concat(m.videos || []), audios: (p.audios || []).concat(m.audios || []) };
  }
  function videoHTML(v) {
    return '<figure class="pvid">' +
      '<video controls preload="none" playsinline' + (v.poster ? ' poster="' + esc(v.poster) + '"' : '') +
        ' src="' + esc(v.src) + '" data-src="' + esc(v.src) + '"' + (v.titre ? ' aria-label="' + esc(v.titre) + '"' : '') + '></video>' +
      '<figcaption>' + (v.titre ? '<b>' + esc(v.titre) + '</b>' : '') + (v.duree ? '<span class="pvid-d">' + esc(v.duree) + '</span>' : '') +
        '<span class="pvid-off" hidden>Vidéo non disponible pour le moment : elle demande une connexion Internet. Reviens-y quand tu as du réseau.</span>' +
      '</figcaption></figure>';
  }
  // Même mécanique pour l'audio (dossier audio/, mêmes replis hors ligne / APK).
  // genre « podcast » : pastille + phrase qui dit que c'est une discussion
  // sur la procédure (pas la lecture du document) ; desc la remplace au besoin.
  function audioHTML(v) {
    var pod = v.genre === 'podcast';
    var desc = v.desc || (pod ? 'Podcast : une discussion qui parle de cette procédure — à écouter en complément du document officiel.' : '');
    return '<figure class="pvid paud">' +
      '<figcaption>' + (pod ? '<span class="pvid-tag">Podcast</span>' : '') +
        (v.titre ? '<b>' + esc(v.titre) + '</b>' : '') + (v.duree ? '<span class="pvid-d">' + esc(v.duree) + '</span>' : '') +
        (desc ? '<span class="pvid-desc">' + esc(desc) + '</span>' : '') + '</figcaption>' +
      '<audio controls preload="none" src="' + esc(v.src) + '" data-src="' + esc(v.src) + '"' +
        (v.titre ? ' aria-label="' + esc(v.titre) + '"' : '') + '></audio>' +
      '<span class="pvid-off" hidden>Audio non disponible pour le moment : il demande une connexion Internet. Reviens-y quand tu as du réseau.</span>' +
      '</figure>';
  }
  function initVideos() {
    [].forEach.call(document.querySelectorAll('#view .pvid video, #view .pvid audio'), function (vd) {
      vd.addEventListener('error', function () {
        var rel = vd.getAttribute('data-src') || '';
        if (window.IS_APK && rel && !vd.getAttribute('data-remote')) {
          vd.setAttribute('data-remote', '1');
          vd.src = VIDEO_SITE + rel;
          vd.load(); vd.play()['catch'](function () {});
          return;
        }
        var off = vd.closest('.pvid').querySelector('.pvid-off');
        if (off) off.hidden = false;
      });
      vd.addEventListener('playing', function () {
        var off = vd.closest('.pvid').querySelector('.pvid-off');
        if (off) off.hidden = true;
      });
    });
  }

  /* ---------- Attestation de lecture par procédure ----------
     Ouvre un formulaire Airtable pré-rempli (procédure verrouillée). Le bouton
     n'apparaît que si window.SITE_CONFIG.attestation.formUrl est configuré.
     Le travailleur choisit son nom dans la liste, coche « lu et compris », envoie. */
  function attestEndpoint() {
    var c = (window.SITE_CONFIG && window.SITE_CONFIG.attestation) || null;
    return (c && typeof c.endpoint === 'string' && c.endpoint) ? c.endpoint.replace(/\/+$/, '') : '';
  }
  /* Note portée par l'attestation : celle de la DERNIÈRE tentative complète
     du quiz (« Recommencer » → la nouvelle note), repli sur le meilleur score
     pour une tentative antérieure à cet enregistrement (pq_last_ absent) ou
     faite sur une ancienne version du quiz (nombre de questions différent). */
  function pqGetLast(id) { try { var v = JSON.parse(localStorage.getItem(pkey('pq_last_' + id))); return (v && typeof v.s === 'number' && v.n > 0) ? v : null; } catch (e) { return null; } }
  function attestScore(id) {
    var b = pqGetBest(id), l = pqGetLast(id);
    var r = (l && (!b || l.n === b.n)) ? l : b;
    return (r && r.n > 0) ? { s: r.s, n: r.n, pct: Math.round(r.s / r.n * 100) } : null;
  }
  function attestScoreTxt(id) { var b = attestScore(id); return b ? b.s + '/' + b.n + ' — ' + b.pct + ' %' : ''; }
  // Meilleur score exprimé en % (ou null si jamais joué).
  function pqBestPct(id) {
    var b = pqGetBest(id);
    return (b && b.n > 0) ? { s: b.s, n: b.n, pct: Math.round(b.s / b.n * 100) } : null;
  }
  // Le quiz de la fiche a-t-il été COMPLÉTÉ (toutes les questions répondues au
  // moins une fois, peu importe le score) ? pqSetBest n'est enregistré que
  // lorsque le quiz complet a été répondu, avec n = nombre total de questions.
  function pqCompleted(p) {
    var total = (window.QUIZ_PROC && window.QUIZ_PROC[p.id] || []).length;
    if (!total) return true;                 // pas de quiz → rien à compléter
    var b = pqGetBest(p.id);
    return !!(b && b.n === total);
  }
  /* ---------- annuaire des employés mis en cache (autocomplétion hors-ligne) ----
     Sous terre, pas de réseau : la recherche de nom au fil de la frappe ne peut
     pas interroger le serveur. On télécharge donc l'annuaire complet quand il y
     a du réseau et on le range sur l'appareil (clé « attest_roster », commune à
     tous les profils). L'autocomplétion fonctionne ensuite hors-ligne, et le nom
     choisi reste relié au bon dossier employé (son record id est dans le cache). */
  function rosterGet() {
    try { var v = JSON.parse(localStorage.getItem('attest_roster')); return (v && Array.isArray(v.list)) ? v : null; } catch (e) { return null; }
  }
  function rosterList() { var v = rosterGet(); return v ? v.list : []; }
  /* La liste des noms fait partie de ce qu'il faut AVANT de descendre : la
     pastille « Hors-ligne ✓ » l'exige (voir renderPackBadge). Elle vient du
     serveur des attestations, pas du site : un premier essai raté (réseau lent,
     serveur injoignable depuis le réseau de la mine) est donc retenté — au
     retour sur l'app et toutes les 2 min tant qu'elle manque —, borné à 20 s. */
  function rosterReady() { return !attestEndpoint() || rosterList().length > 0; }
  var rosterBusy = false, rosterFailAt = 0;
  function rosterEnsure(force) {
    if (rosterBusy || !navigator.onLine) return;
    var endpoint = attestEndpoint(); if (!endpoint) return;
    var v = rosterGet();
    if (v && !force && Date.now() - (v.t || 0) < 12 * 3600 * 1000) return;   // valable 12 h
    if (!force && Date.now() - rosterFailAt < 60 * 1000) return;              // échec récent : pas d'acharnement
    rosterBusy = true;
    var ctl = window.AbortController ? new AbortController() : null;
    var tmo = setTimeout(function () { if (ctl) ctl.abort(); }, 20000);
    function fail() { clearTimeout(tmo); rosterBusy = false; rosterFailAt = Date.now(); rosterChanged(); }
    fetch(endpoint + '?roster=1', ctl ? { method: 'GET', signal: ctl.signal } : { method: 'GET' })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.ok || !Array.isArray(d.results) || !d.results.length) { fail(); return; }
        clearTimeout(tmo); rosterBusy = false; rosterFailAt = 0;
        try { localStorage.setItem('attest_roster', JSON.stringify({ t: Date.now(), list: d.results })); } catch (e) {}
        rosterChanged();
        // Rafraîchit une liste de suggestions ouverte, le cas échéant.
        var input = document.querySelector('.attest-name, .sv-name');
        if (input && document.activeElement === input) input.dispatchEvent(new Event('input'));
      })
      ['catch'](fail);
  }
  // Pastille « Hors-ligne » et carte hors-ligne suivent l'état de la liste.
  function rosterChanged() { try { renderOffline(); } catch (e) {} }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) rosterEnsure(); });
  setInterval(function () { if (!rosterList().length) rosterEnsure(); }, 2 * 60 * 1000);
  /* Recherche locale dans l'annuaire mis en cache (même tri que le serveur : les
     noms qui COMMENCENT par le terme d'abord, puis alphabétique, max 8). */
  function rosterSearch(term) {
    var t = norm(term).trim(); if (t.length < 2) return [];
    return rosterList()
      .filter(function (it) { return norm(it.name).indexOf(t) >= 0; })
      .sort(function (a, b) {
        var sa = norm(a.name).indexOf(t) === 0 ? 0 : 1;
        var sb = norm(b.name).indexOf(t) === 0 ? 0 : 1;
        return sa - sb || a.name.localeCompare(b.name, 'fr');
      })
      .slice(0, 8);
  }
  window.addEventListener('online', function () { rosterEnsure(); });
  /* ---------- liste des noms d'employés (autocomplétion) ----------
     Partagée par l'attestation et par « Récupérer ma progression » (Mon
     suivi). 1) Résultats immédiats depuis l'annuaire en cache — fonctionne
     hors ligne, sous terre. 2) Avec du réseau, le serveur affine (source de
     vérité). La liste se place sous le champ, dans son parent positionné.
     cb : pick(it) nom choisi · picked() déjà relié ? · input() à chaque
     frappe · none() nom absent de l'annuaire · unavailable() ni annuaire
     en cache ni serveur · searching() recherche serveur en cours (rien en
     cache) · found() une liste est affichée. Jamais muet : la recherche
     serveur est bornée à 8 s. */
  function initNameCombo(input, sugg, cb) {
    var endpoint = attestEndpoint();
    function db(s) { try { return s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) { return s; } }
    function hideSugg() { sugg.hidden = true; sugg.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); }
    function hl(name, term) {
      var t = db(name.toLowerCase()), qd = db((term || '').toLowerCase()), k = qd ? t.indexOf(qd) : -1;
      if (k < 0) return esc(name);
      return esc(name.slice(0, k)) + '<b>' + esc(name.slice(k, k + qd.length)) + '</b>' + esc(name.slice(k + qd.length));
    }
    function renderSugg(list, term) {
      if (!list.length) { hideSugg(); if (cb.none) cb.none(); return; }
      if (cb.found) cb.found();
      // Juste sous le champ (et non sous tout le formulaire), à sa largeur.
      sugg.style.top = (input.offsetTop + input.offsetHeight + 4) + 'px';
      sugg.style.left = input.offsetLeft + 'px';
      sugg.style.width = input.offsetWidth + 'px';
      sugg.style.right = 'auto';
      sugg.innerHTML = '';
      list.forEach(function (it) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'attest-item'; b.setAttribute('role', 'option');
        b.innerHTML = hl(it.name, term);
        b.addEventListener('mousedown', function (e) { e.preventDefault(); hideSugg(); cb.pick(it); });
        sugg.appendChild(b);
      });
      sugg.hidden = false; input.setAttribute('aria-expanded', 'true');
    }
    function unavailable() { hideSugg(); if (cb.unavailable) cb.unavailable(!navigator.onLine && !rosterList().length); }
    var tmr = null, lastReq = 0;
    function doSearch() {
      var v = (input.value || '').trim();
      if (v.length < 2) { hideSugg(); return; }
      var local = rosterSearch(v);
      if (local.length) renderSugg(local, v);
      // Hors ligne : on s'en tient au cache local. Rien trouvé → « pas dans
      // la liste » si l'annuaire est chargé, sinon « liste indisponible ».
      if (!navigator.onLine || !endpoint) {
        if (!local.length) { if (rosterList().length) renderSugg([], v); else unavailable(); }
        return;
      }
      var myReq = ++lastReq;
      if (!local.length && cb.searching) cb.searching();
      var ctl = window.AbortController ? new AbortController() : null;
      var tmo = setTimeout(function () { if (ctl) ctl.abort(); else if (myReq === lastReq && !local.length) unavailable(); }, 8000);
      fetch(endpoint + '?q=' + encodeURIComponent(v), ctl ? { method: 'GET', signal: ctl.signal } : { method: 'GET' })
        .then(function (r) { clearTimeout(tmo); return r && r.ok ? r.json() : null; })
        .then(function (d) {
          if (myReq !== lastReq || document.activeElement !== input) return;
          if (d && d.ok) {
            var res = d.results || [];
            if (res.length || !local.length) renderSugg(res, v);   // sinon on garde le local
          } else if (!local.length) {
            unavailable();                                         // registre en erreur, aucun cache
          }
        })
        .catch(function () {
          // Réseau tombé / registre injoignable / trop lent : on garde le
          // local, sinon « liste indisponible » plutôt que de rester muet.
          clearTimeout(tmo);
          if (myReq === lastReq && !local.length) unavailable();
        });
    }
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.addEventListener('input', function () {
      if (cb.input) cb.input();
      if (tmr) clearTimeout(tmr); tmr = setTimeout(doSearch, 220);
    });
    input.addEventListener('focus', function () {
      if (!(cb.picked && cb.picked()) && (input.value || '').trim().length >= 2) doSearch();
    });
    input.addEventListener('blur', function () { setTimeout(hideSugg, 150); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideSugg(); });
    return { hide: hideSugg };
  }
  function attestationHTML(p) {
    if (!attestEndpoint()) return '';
    var head = '<div class="sec seccard sc-lock attest-sec" data-proc="' + esc(p.id) + '"><h2>Attestation de lecture</h2>';
    // Conditionnel à la PASSATION du quiz : le formulaire n'apparaît qu'une
    // fois toutes les questions répondues (le score n'a pas d'importance).
    if (!pqCompleted(p)) {
      return head + '<div class="scbody">' +
        '<div class="attest-row"><span class="attest-ic" aria-hidden="true">' + ICON.lock + '</span>' +
        '<p class="attest-lead">Réponds d\'abord à <b>toutes les questions du quiz</b> ci-dessus pour pouvoir attester ' +
        'la lecture (le score n\'a pas d\'importance).</p>' +
        '<span class="attest-state">Verrouillé</span></div>' +
        '<button type="button" class="btn attest-btn attest-locked" disabled>' +
        'Attester la lecture (complète d\'abord le quiz)</button></div></div>';
    }
    var scoreTxt = attestScoreTxt(p.id);
    // Déjà attestée : refaire le quiz puis attester de nouveau REMPLACE
    // l'attestation du jour (nouvelle note, nouveaux temps de lecture).
    var again = attestInfo(p.id) ? '<p class="attest-again">' + ICON.info +
      ' <span>Tu as déjà attesté cette procédure. Si tu as refait le quiz, atteste de nouveau : ' +
      'ton attestation sera mise à jour avec ta nouvelle note et ton temps de lecture.</span></p>' : '';
    return head + '<div class="scbody">' + again +
      '<p class="attest-lead">Confirme que tu as <b>lu et compris</b> cette procédure.</p>' +
      (scoreTxt ? '<div class="attest-res"><span>Ton résultat au quiz</span><b class="attest-score">' + scoreTxt + '</b></div>' : '') +
      '<ol class="attest-steps"><li><b>1</b>Choisis ton nom</li><li><b>2</b>Signe</li><li><b>3</b>Atteste</li></ol>' +
      '<div class="attest-form">' +
        '<label class="attest-field"><span>Ton nom complet</span>' +
          '<input type="text" class="attest-name" placeholder="Prénom Nom" autocomplete="off" ' +
          'role="combobox" aria-autocomplete="list" aria-expanded="false"></label>' +
        '<div class="attest-sugg" role="listbox" hidden></div>' +
        '<p class="attest-hint">Commence à taper, puis choisis ton nom dans la liste.</p>' +
        // Signature dessinée au doigt (obligatoire) — intégrée au PDF, donc
        // archivée dans Airtable avec la pièce jointe. Fonctionne hors-ligne.
        '<div class="attest-field attest-sigfield"><span>Ta signature</span>' +
          '<div class="sigpad-wrap">' +
            '<canvas class="sigpad" aria-label="Signe ici avec ton doigt"></canvas>' +
            '<button type="button" class="sig-clear" aria-label="Effacer la signature">Effacer</button>' +
          '</div>' +
          '<p class="attest-hint sig-hint">Signe dans le cadre avec ton doigt.</p></div>' +
        '<button type="button" class="btn attest-btn attest-send">' +
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' +
        ' Attester la lecture</button>' +
        '<p class="attest-hint attest-note">Ton attestation est enregistrée pour le suivi des formations.</p>' +
        '<div class="attest-msg" aria-live="polite"></div>' +
      '</div></div></div>';
  }
  /* ---------- confirmation avant d'attester : temps de lecture + « lu et compris »
     Au toucher de « Attester la lecture » (nom et signature déjà vérifiés),
     une fenêtre par-dessus la fiche met en ÉVIDENCE le temps de lecture du
     DOCUMENT officiel (mesuré depuis son ouverture) face au temps estimé,
     rappelle pourquoi lire la procédure compte, puis exige de cocher « J'ai
     bien lu et compris » avant de confirmer. Un temps nul ou bien plus court
     que l'estimé est signalé et « Lire le document » ouvre le lecteur — sans
     bloquer : la procédure a pu être lue sur papier. Posée sur <body> comme
     le lecteur plein écran : le bouton RETOUR du téléphone la ferme
     (fsvShow / fsvClose). */
  function attestConfirmEl() {
    var el = document.getElementById('attestcf');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'attestcf';
    el.className = 'attestcf';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'attestcf-t');
    el.innerHTML =
      '<div class="attestcf-box">' +
        '<button type="button" class="attestcf-x" aria-label="Fermer">' + ICON.close + '</button>' +
        '<h3 id="attestcf-t">Avant d\'attester</h3>' +
        '<div class="attestcf-rt" data-pid="" data-est="0" data-state="none">' +
          '<span class="attestcf-k">' + ICON.clock + ' Ton temps de lecture du document</span>' +
          '<b class="attestcf-v rt-live" data-pid="">—</b>' +
          '<span class="attestcf-est">Temps de lecture estimé : <b class="attestcf-estv"></b></span>' +
          '<div class="rt-prog" data-pid="" data-est="0" role="progressbar" aria-label="Progression de la lecture" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>' +
          '<p class="attest-rt-note rt-none">Tu n\'as pas encore ouvert le document officiel dans l\'app.</p>' +
          '<p class="attest-rt-note rt-short">C\'est bien plus court que le temps estimé : prends le temps de relire le document.</p>' +
          '<p class="attest-rt-note rt-ok">Tu as pris le temps de lire le document.</p>' +
          '<button type="button" class="attest-rt-open attestcf-read">' + ICON.doc + ' Lire le document maintenant</button>' +
        '</div>' +
        '<p class="attestcf-why">Lire la procédure au complet, c\'est ce qui te protège, toi et ton équipe. ' +
          'En attestant, tu confirmes l\'avoir lue et comprise ; ton temps de lecture est enregistré avec ton attestation.</p>' +
        '<label class="attest-ack"><input type="checkbox" class="attest-ack-cb">' +
          '<span>J\'ai bien <b>lu et compris</b> la procédure <span class="attestcf-code"></span>.</span></label>' +
        '<p class="attest-hint attest-ack-hint no" hidden>Coche « J\'ai bien lu et compris » pour attester.</p>' +
        '<div class="attestcf-actions">' +
          '<button type="button" class="btn ghost attestcf-cancel">Annuler</button>' +
          '<button type="button" class="btn attest-btn attestcf-ok">' + ICON.check + ' Confirmer et attester</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(el);
    el.querySelector('.attestcf-x').onclick = el.querySelector('.attestcf-cancel').onclick = function () { fsvClose(el); };
    el.addEventListener('click', function (e) { if (e.target === el) fsvClose(el); });   // toucher le fond
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && el.classList.contains('on')) fsvClose(el);
    });
    return el;
  }
  // Ouvre la fenêtre pour la fiche p ; onConfirm() n'est appelé qu'une fois
  // « J'ai bien lu et compris » coché et « Confirmer et attester » touché.
  function attestConfirm(p, onConfirm) {
    var el = attestConfirmEl();
    var est = rtEstimateFiche(p.id), hasDoc = rtDocKeys(p.id).length > 0;
    var ms = (PT.pid === p.id && PT.doc) ? PT.doc.ms() : ptGet(pkey('pt_doc_' + p.id));
    var box = el.querySelector('.attestcf-rt');
    box.setAttribute('data-pid', p.id);
    box.setAttribute('data-est', est);
    box.setAttribute('data-state', ms < 1000 ? 'none' : (est && ms < est * 500 ? 'short' : 'ok'));
    box.style.display = hasDoc ? '' : 'none';
    var v = el.querySelector('.attestcf-v');
    v.setAttribute('data-pid', p.id);
    v.textContent = ms >= 1000 ? fmtDuration(ms) : 'pas encore ouvert';
    el.querySelector('.attestcf-estv').textContent = rtFmtEst(est);
    el.querySelector('.attestcf-est').style.display = est ? '' : 'none';
    var prog = el.querySelector('.attestcf-rt .rt-prog');
    prog.setAttribute('data-pid', p.id); prog.setAttribute('data-est', est);
    rtProgPaint(prog, ms, est);
    el.querySelector('.attestcf-code').textContent = p.code || p.titre || '';
    var ack = el.querySelector('.attest-ack-cb'), ackLbl = el.querySelector('.attest-ack'), ackHint = el.querySelector('.attest-ack-hint');
    ack.checked = false; ackLbl.classList.remove('no'); ackHint.hidden = true;
    ack.onchange = function () { if (ack.checked) { ackHint.hidden = true; ackLbl.classList.remove('no'); } };
    // « Lire le document » : la fenêtre est masquée SANS toucher à l'historique
    // et le lecteur plein écran reprend l'entrée déjà posée (fsvShow) — un
    // seul RETOUR le referme, sans appui à vide. Sans aperçu (pas d'images de
    // pages), on ferme pour de bon et on déplie « Feuilleter le document ».
    el.querySelector('.attestcf-read').onclick = function () {
      var th = document.querySelector('#view .pv-thumb');
      if (th) { fsvHide(el); th.click(); return; }
      fsvClose(el);
      var d = document.querySelector('#view details.pdfview');
      if (d) { d.open = true; if (d.scrollIntoView) d.scrollIntoView({ block: 'start' }); }
    };
    el.querySelector('.attestcf-ok').onclick = function () {
      if (!ack.checked) {
        ackHint.hidden = false; ackLbl.classList.add('no');
        if (ackLbl.scrollIntoView) ackLbl.scrollIntoView({ block: 'center' });
        return;
      }
      fsvClose(el);
      onConfirm();
    };
    el.scrollTop = 0;
    fsvShow(el);
    try { ack.focus({ preventScroll: true }); } catch (e) {}
  }
  // Anti-doublon : un même nom + procédure + jour n'est envoyé qu'une fois.
  function attestSig(pid, name) { return pid + '|' + norm(name).trim() + '|' + localDay(); }
  function initAttestation(p) {
    var sec = document.querySelector('.attest-sec[data-proc="' + p.id + '"]'); if (!sec) return;
    var form = sec.querySelector('.attest-form'); if (!form) return;      // section déjà envoyée (état confirmé)
    var endpoint = attestEndpoint(); if (!endpoint) return;
    /* Une attestation attend déjà son envoi pour cette fiche : pas de re-saisie.
       L'élément de file porte le payload — l'aperçu et le PDF signé restent donc
       disponibles en revenant sur la fiche, pas seulement juste après la signature. */
    var pending = '';
    try { pending = localStorage.getItem(pkey('attest_pending_' + p.id)) || ''; } catch (e) {}
    var qit = aqFind(p.id);
    if (pending && !qit) {
      // Marqueur orphelin (file corrompue ou écriture échouée) : on rouvre le
      // formulaire plutôt que d'afficher pour toujours « sera envoyée ».
      try { localStorage.removeItem(pkey('attest_pending_' + p.id)); } catch (e) {}
      pending = '';
    }
    // Quiz refait APRÈS la signature : on rouvre le formulaire pour une
    // nouvelle attestation (elle remplacera celle en attente, voir finalize).
    var last = pqGetLast(p.id);
    var stale = !!(last && last.at && (!qit || !qit.payload || !(qit.payload.signedAt >= last.at)));
    if ((pending || qit) && !stale) { attestQueued(sec, suiviName(), qit ? qit.payload : null); return; }
    rosterEnsure();   // rafraîchit l'annuaire local tant qu'on a du réseau
    var input = form.querySelector('.attest-name');
    var sugg = form.querySelector('.attest-sugg');
    var hint = form.querySelector('.attest-hint');
    var sendBtn = form.querySelector('.attest-send');
    var msg = form.querySelector('.attest-msg');
    // Zone de signature (dessin au doigt) + bouton « Effacer ».
    var sigCanvas = form.querySelector('.sigpad');
    var sigPad = sigCanvas ? initSignaturePad(sigCanvas) : null;
    var sigClearBtn = form.querySelector('.sig-clear');
    if (sigClearBtn && sigPad) sigClearBtn.onclick = function () {
      sigPad.clear();
      var sh = form.querySelector('.sig-hint');
      if (sh) { sh.textContent = 'Signe dans le cadre avec ton doigt.'; sh.className = 'attest-hint sig-hint'; }
    };
    var pickedId = '', pickedName = '';
    var HINT0 = 'Commence à taper, puis choisis ton nom dans la liste.';
    try { input.value = profName() || localStorage.getItem('attest_name') || ''; } catch (e) {}

    function setHint(t, ok) { hint.textContent = t; hint.className = 'attest-hint' + (ok ? ' ok' : ''); }
    function clearPick() { if (pickedId) { pickedId = ''; pickedName = ''; setHint(HINT0, false); } }
    function pick(it) {
      pickedId = it.id; pickedName = it.name; input.value = it.name;
      setHint('✓ Relié à ton dossier employé.', true);
    }
    initNameCombo(input, sugg, {
      pick: pick,
      picked: function () { return !!pickedId; },
      searching: function () { setHint('Recherche des noms…', false); },
      found: function () { if (!pickedId) setHint(HINT0, false); },
      input: function () { if (pickedId && input.value.toLowerCase() !== pickedName.toLowerCase()) clearPick(); },
      none: function () {
        hint.innerHTML = '<b>Ton nom n\'est pas encore dans la liste des employés.</b> ' +
          'Tu peux quand même attester : écris ton nom au complet et envoie — ' +
          'le bureau le reliera à ton dossier.';
        hint.className = 'attest-hint warn';
      },
      // Registre injoignable ET aucun annuaire en cache : on le dit clairement
      // au lieu de laisser le champ muet — écrire le nom au complet fonctionne.
      unavailable: function (offline) {
        hint.innerHTML = (offline
          ? '<b>Hors ligne : la liste des noms n\'a pas encore été téléchargée sur cet appareil.</b> '
          : '<b>La liste des noms est momentanément indisponible.</b> ') +
          'Écris ton nom au complet et envoie — le bureau le reliera à ton dossier.';
        hint.className = 'attest-hint warn';
      }
    });

    sendBtn.onclick = function () {
      var name = (input.value || '').trim();
      if (!name) { input.focus(); setHint('Entre ton nom avant d\'attester.', false); return; }
      // Signature obligatoire (comme l'attestation TMS).
      if (sigPad && sigPad.isEmpty()) {
        var sh = form.querySelector('.sig-hint');
        if (sh) { sh.textContent = 'Signe dans le cadre avant d\'attester.'; sh.className = 'attest-hint sig-hint no'; }
        if (sigCanvas && sigCanvas.scrollIntoView) sigCanvas.scrollIntoView({ block: 'center' });
        return;
      }
      // Temps de lecture du document mis en évidence + « J'ai bien lu et
      // compris » à cocher, dans une fenêtre de confirmation par-dessus la
      // fiche (attestConfirm) ; l'attestation ne part qu'une fois confirmée.
      attestConfirm(p, function () { finalize(name, sigPad ? sigPad.dataURL() : ''); });
    };
    // Après confirmation : enregistrement sur l'appareil, PDF signé, envoi.
    function finalize(name, sigDataUrl) {
      // Appareil partagé : ce nom devient le profil actif de l'appareil (le
      // quiz de cette fiche le suit si le nom diffère de l'ancien profil).
      profAdopt(p.id, name);
      var best = attestScore(p.id);
      var t = ptSnapshot(p.id);      // temps de consultation, de quiz et de lecture du document
      var docx = ptGet(pkey('pt_docx_' + p.id));   // dont lu hors de l'app (« Ouvrir »)
      var docEst = rtFmtEst(rtEstimateFiche(p.id));
      var payload = { name: name, employeeId: pickedId || '', proc: p.code || p.id,
        titre: p.titre || '', date: localDay(),
        score: best ? (best.s + '/' + best.n + ' — ' + best.pct + ' %') : '',
        revision: p.date_revision || p.date_creation || '',
        readTime: fmtDuration(t.read), quizTime: fmtDuration(t.quiz),
        readSeconds: Math.round(t.read / 1000), quizSeconds: Math.round(t.quiz / 1000),
        // Lecture du document (depuis l'ouverture du PDF) — figure sur le PDF signé.
        docTime: t.doc >= 1000 ? fmtDuration(t.doc) : '', docSeconds: Math.round(t.doc / 1000),
        docExtTime: docx >= 1000 ? fmtDuration(docx) : '',
        docEstimate: docEst, ack: true,
        signedAt: Date.now(),
        signature: sigDataUrl };
      /* Déjà attestée AUJOURD'HUI (envoyée ou en attente) : c'est une
         MISE À JOUR. Le registre remplace la note, les temps et le PDF de
         l'enregistrement du jour au lieu de garder l'ancien comme doublon. */
      var uS = profSlug(profName()), prevSame = aqGet().filter(function (it) {
        return it.pid === p.id && (it.u == null || it.u === uS) && it.payload && it.payload.date === payload.date;
      });
      var ai = attestInfo(p.id);
      if (prevSame.length || (ai && ai.date === payload.date)) payload.revise = true;
      // La signature est persistée par fiche pour que le re-téléchargement
      // depuis « Mon suivi » la conserve (elle ne peut pas être régénérée).
      try { if (sigDataUrl) localStorage.setItem(pkey('attest_sig_' + p.id), sigDataUrl); } catch (e) {}
      // Lecture du document figée AVEC l'attestation (re-téléchargement depuis
      // « Mon suivi »), puis chrono remis à zéro pour la prochaine fois.
      // Note et temps de la fiche / du quiz figés aussi (« Mon suivi »).
      try { localStorage.setItem(pkey('attest_doc_' + p.id), JSON.stringify({ t: payload.docTime, e: payload.docEstimate, x: payload.docExtTime,
        s: payload.score, r: payload.readTime, q: payload.quizTime })); } catch (e) {}
      ptAttestReset(p.id);
      /* Signature d'envoi UNIQUE par attestation (horodatée) : une nouvelle
         attestation le même jour n'est plus prise pour la précédente — avant,
         elle était affichée « enregistrée » sans jamais partir. La plus
         ancienne, si elle attendait encore, est retirée de la file : la
         nouvelle la remplace. */
      var sig = attestSig(p.id, name) + '|' + payload.signedAt;
      if (prevSame.length) {
        var gone = {}; prevSame.forEach(function (it) { gone[it.sig] = 1; aqdbDel(it.sig); });
        aqSet(aqGet().filter(function (it) { return !gone[it.sig]; }));
      }
      try { localStorage.setItem('attest_name', name); } catch (e) {}

      /* ---- ENREGISTRER D'ABORD, ENVOYER ENSUITE ----
         Une signature ne part jamais avant d'être rangée sur l'appareil, MÊME
         quand il y a du réseau : l'envoi peut durer jusqu'à 120 s (le PDF est
         dans le corps) et, avant, l'attestation n'existait nulle part — app
         tuée, batterie à plat ou réseau coupé dans cette fenêtre, et tout
         était perdu sans trace. La file est aussi le filet du cas normal sous
         terre : l'envoi partira tout seul au retour du réseau. */
      sendBtn.disabled = true;
      var st = aqAdd(p.id, sig, payload);
      attestQueued(sec, name, payload, st);
      /* Le PDF signé est généré TOUT DE SUITE (hors ligne : jsPDF, le logo et
         les polices sont dans le cache / l'APK) puis rangé AVEC l'attestation.
         Il sert de preuve immédiate au travailleur ET de corps à l'envoi : plus
         rien à régénérer plus tard, donc plus de signature perdue parce que la
         génération a échoué le jour de l'envoi.
         L'envoi attend que le PDF soit rangé (~1 s) : c'est lui qui porte la
         signature, autant qu'il parte du premier coup. Si localStorage avait
         refusé l'écriture, on réconcilie d'abord — l'attestation n'existe alors
         que dans IndexedDB, et la file de l'app doit la voir pour l'envoyer. */
      Promise.all([st.idb, buildPdfBase64(payload)])
        .then(function (r) { return r[1] ? aqdbSetPdf(sig, r[1]) : null; })
        ['catch'](function () { return null; })
        .then(function () { return st.ls ? null : aqReconcile(); })
        .then(function () { if (navigator.onLine) aqKick(true); });
    }
    setHint(HINT0, false);
  }

  /* ---------- file d'attente DURABLE des attestations ----------------------
     Sous terre, pas de réseau pendant des heures : une attestation signée doit
     survivre à tout (app tuée par Android, téléphone à plat, stockage plein,
     semaines sans réseau) puis partir toute seule. Quatre principes :

     1. ÉCRITURE D'ABORD, ENVOI ENSUITE — même quand il y a du réseau. Rien
        n'est transmis avant d'être rangé sur l'appareil : sinon une coupure
        pendant l'envoi (jusqu'à 120 s, le PDF voyage dans le corps) perdrait
        la signature sans laisser de trace.
     2. DEUX SUPPORTS, ÉCRITURE RELUE — IndexedDB (durable, gros volumes, SEUL
        support lisible par le service worker) ET localStorage (lecture
        synchrone, compatibilité). Chaque écriture est relue pour être
        confirmée ; si les deux échouent (stockage plein, navigation privée),
        l'écran le DIT au lieu d'afficher « enregistrée sur l'appareil ».
     3. PREUVE IMMÉDIATE — le PDF signé est généré tout de suite et rangé avec
        l'attestation, puis offert au travailleur (téléchargement / partage).
        Plus rien à régénérer à l'envoi (ni jsPDF, ni logo, ni canvas), et le
        foreur repart avec sa preuve même si l'appareil ne revoit jamais le
        réseau.
     3bis. ENVOI EN DEUX TEMPS — l'attestation part SEULE d'abord (environ 0,2 Ko),
        puis le PDF signé (environ 130 Ko) rejoint l'enregistrement déjà créé.
        Au fond, la fenêtre de réseau se compte parfois en secondes : la trace
        au registre ne doit pas dépendre d'un gros téléversement qui n'aurait
        jamais le temps de finir. Le Worker reconnaît le doublon (nom +
        procédure + date) et complète sa pièce jointe au lieu de créer une
        seconde ligne — rien à redéployer côté serveur.
     4. AUCUN ABANDON — file TOURNANTE (un élément bloqué ne bloque plus les
        suivants), réessai sans plafond, rejet du registre CONSERVÉ au lieu
        d'être jeté, et sur PWA Android un handler 'sync' du service worker qui
        poste même application fermée (voir service-worker.js).

     Déclencheurs d'envoi : ouverture de l'app, événement 'online', retour au
     premier plan, réessai programmé (1 → 5 min), bouton « Envoyer maintenant »
     et Background Sync. Dans l'APK Android, le WebView n'a pas de service
     worker : l'envoi a donc lieu au premier plan uniquement — d'où la pastille
     permanente « N à envoyer » dans la barre (voir renderAqChip). */

  // Date LOCALE (fuseau de l'appareil), pas UTC : après 20 h au Québec,
  // toISOString() renvoie déjà le lendemain — l'attestation serait datée d'un
  // jour qui n'a pas commencé, sur le PDF comme dans Airtable, et la clé
  // anti-doublon changerait en pleine soirée.
  function localDay() {
    var d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  /* ---- support durable : IndexedDB (base « mri-attest ») ----
     Store 'queue' (clé = sig) : { sig, pid, u, payload, pdf, t, sentAt, needPdf,
     pdfTries, rejected, why }. Store 'meta' (clé = k) : endpoint du Worker,
     pour que le service worker sache où poster sans pouvoir lire config.js.
     Le service worker crée EXACTEMENT les mêmes stores (même version) : toute
     modification ici doit être reportée dans service-worker.js. */
  var AQDB_NAME = 'mri-attest', AQDB_V = 1;
  var aqdbP = null;
  /* La connexion est mise en cache, mais JAMAIS un échec : un premier
     indexedDB.open raté (base momentanément bloquée par une autre connexion —
     un autre onglet, le service worker — ou erreur passagère) condamnerait
     sinon la file pour toute la durée de vie de la page, silencieusement : la
     réconciliation croirait la base vide et l'attestation rescapée ne partirait
     jamais. On oublie donc la promesse dès qu'elle échoue, et aussi quand la
     connexion est fermée d'autorité (onclose) — l'appel suivant réouvre. */
  function aqdbForget() { aqdbP = null; }
  function aqdbOpen() {
    if (aqdbP) return aqdbP;
    var p = new Promise(function (resolve) {
      try {
        if (!window.indexedDB) { aqdbForget(); resolve(null); return; }
        var rq = indexedDB.open(AQDB_NAME, AQDB_V);
        rq.onupgradeneeded = function () {
          var db = rq.result;
          if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'sig' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
        };
        rq.onsuccess = function () {
          var db = rq.result;
          // Connexion coupée (base effacée, stockage en erreur) : ne pas rester
          // accroché à un handle mort, toute transaction échouerait ensuite.
          db.onclose = aqdbForget;
          // Une autre page veut changer de version : on libère au lieu de bloquer.
          db.onversionchange = function () { try { db.close(); } catch (e) {} aqdbForget(); };
          resolve(db);
        };
        rq.onerror = function () { aqdbForget(); resolve(null); };
        rq.onblocked = function () { aqdbForget(); resolve(null); };
      } catch (e) { aqdbForget(); resolve(null); }
    });
    aqdbP = p;
    return p;
  }
  function aqdbRun(store, mode, fn) {
    return aqdbOpen().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(store, mode);
          var rq = fn(tx.objectStore(store));
          tx.oncomplete = function () { resolve(rq ? rq.result : true); };
          // Transaction refusée : la connexion peut être morte — on l'oublie pour
          // que l'appel suivant réouvre au lieu de rééchouer à l'identique.
          tx.onerror = function () { aqdbForget(); resolve(null); };
          tx.onabort = function () { aqdbForget(); resolve(null); };
        } catch (e) { aqdbForget(); resolve(null); }
      });
    })['catch'](function () { aqdbForget(); return null; });
  }
  function aqdbGet(sig) { return aqdbRun('queue', 'readonly', function (st) { return st.get(sig); }); }
  // Écriture RELUE : on ne se contente pas de l'absence d'exception.
  function aqdbPut(rec) {
    return aqdbRun('queue', 'readwrite', function (st) { return st.put(rec); })
      .then(function (r) { return r === null ? false : aqdbGet(rec.sig).then(function (v) { return !!v; }); })
      .catch(function () { return false; });
  }
  function aqdbAll() {
    return aqdbRun('queue', 'readonly', function (st) { return st.getAll(); })
      .then(function (v) { return Array.isArray(v) ? v : []; });
  }
  function aqdbDel(sig) { return aqdbRun('queue', 'readwrite', function (st) { return st['delete'](sig); }); }
  function aqdbMetaPut(k, v) { return aqdbRun('meta', 'readwrite', function (st) { return st.put({ k: k, v: v }); }); }
  /* Range dans IndexedDB une attestation connue seulement de localStorage, SANS
     JAMAIS écraser ce qui s'y trouve déjà. Une lecture qui voit la base vide
     peut être une COURSE avec le disque (voir aqReconcile) : un put aveugle
     effacerait alors le PDF signé — donc la signature — d'un enregistrement
     déjà complet. Le pire cas devient : PDF absent, régénéré à l'envoi à
     partir du payload (qui porte la signature). */
  function aqdbEnsure(it) {
    return aqdbGet(it.sig).then(function (rec) {
      if (rec) return false;                     // déjà rangée : on ne touche à rien
      return aqdbPut({ sig: it.sig, pid: it.pid, u: it.u, payload: it.payload, pdf: '',
        t: Date.now(), sentAt: it.sentAt || 0, needPdf: !!it.sentAt,
        pdfTries: it.pdfTries || 0, pdfNextAt: it.pdfNextAt || 0, rejected: false, why: '' });
    })['catch'](function () { return false; });
  }
  // Complète le PDF d'un élément déjà en file (génération asynchrone après la
  // mise en file : la file ne doit jamais attendre jsPDF pour exister).
  function aqdbSetPdf(sig, b64) {
    if (!b64) return Promise.resolve(false);
    return aqdbGet(sig).then(function (rec) {
      if (!rec || rec.pdf) return false;
      rec.pdf = b64;
      return aqdbPut(rec);
    }).catch(function () { return false; });
  }

  /* ---- support de compatibilité : localStorage (lecture synchrone) ----
     Les éléments y sont LÉGERS (jamais le PDF) : le plafond de localStorage
     (≈5 Mo Safari, ≈10 Mio Chromium) est partagé avec les scores, l'annuaire
     et les retours de quiz. Le PDF vit dans IndexedDB, qui compte en Go. */
  function aqGet() { try { var v = JSON.parse(localStorage.getItem('attest_queue')); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  // Renvoie true seulement si la file RELUE contient bien ce qu'on a écrit :
  // un QuotaExceededError avalé ne doit plus jamais passer pour un succès.
  function aqSet(q) {
    try {
      localStorage.setItem('attest_queue', JSON.stringify(q));
      var back = JSON.parse(localStorage.getItem('attest_queue'));
      return Array.isArray(back) && back.length === q.length;
    } catch (e) { return false; }
  }
  function aqLight(r) {
    return { pid: r.pid, sig: r.sig, payload: r.payload, u: r.u,
      sentAt: r.sentAt || 0, pdfTries: r.pdfTries || 0, pdfNextAt: r.pdfNextAt || 0 };
  }
  // Éléments qui attendent ENCORE le registre. Ceux déjà enregistrés et qui ne
  // repassent que pour joindre leur PDF ne sont plus « en attente ».
  function aqPending() { return aqGet().filter(function (it) { return !it.sentAt; }); }
  /* Enregistrées au registre, mais dont la pièce jointe PDF a été refusée
     plusieurs fois : presque toujours la colonne « Attestation PDF » qui
     manque dans Airtable. La signature n'est alors archivée nulle part côté
     bureau : c'est une action pour le bureau, pas pour le travailleur, mais il
     faut que quelqu'un le voie. */
  function aqNoPdf() { return aqGet().filter(function (it) { return it.sentAt && (it.pdfTries || 0) >= 3; }); }
  function aqPendingCount() { return aqPending().length; }
  function aqFind(pid, uSlug) {
    var u = (uSlug == null) ? profSlug(profName()) : uSlug;
    return aqPending().filter(function (it) { return it.pid === pid && (it.u == null || it.u === u); })[0] || null;
  }

  /* Mise en file d'une attestation signée. Écrit sur les DEUX supports et
     renvoie { ls, idb } — idb est une promesse (IndexedDB est asynchrone) :
     l'écran s'affiche d'abord d'après ls, puis se corrige si les deux ont
     échoué (voir attestQueued). pdfB64 : le PDF déjà généré (preuve locale ET
     corps de l'envoi ultérieur) ; absent, il sera joint plus tard. */
  function aqAdd(pid, sig, payload, pdfB64) {
    var rec = { sig: sig, pid: pid, u: profSlug(profName()), payload: payload,
      pdf: pdfB64 || '', t: Date.now(), sentAt: 0, needPdf: false, pdfTries: 0,
      pdfNextAt: 0, rejected: false, why: '' };
    var q = aqGet().filter(function (it) { return it.sig !== sig; });
    q.push(aqLight(rec));
    var ls = aqSet(q);
    // Le marqueur « en attente » de la fiche n'est posé que si la file tient :
    // un marqueur sans file afficherait « sera envoyée » pour toujours.
    if (ls) { try { localStorage.setItem(pkey('attest_pending_' + pid), payload.date || ''); } catch (e) {} }
    renderAqChip();
    var idb = aqdbPut(rec).then(function (ok) {
      if (ok) { aqdbMetaPut('endpoint', attestEndpoint()); aqSyncRegister(); }
      return ok;
    });
    return { ls: ls, idb: idb };
  }

  /* Demande au système d'envoyer la file même application fermée (Background
     Sync — PWA Android ; absent d'iOS et du WebView de l'APK). Le service
     worker relit IndexedDB et poste lui-même : voir service-worker.js. */
  function aqSyncRegister() {
    try {
      if (window.IS_APK || !('serviceWorker' in navigator)) return;
      navigator.serviceWorker.ready.then(function (reg) {
        if (reg && reg.sync) { try { reg.sync.register('attest-flush'); } catch (e) {} }
      })['catch'](function () {});
    } catch (e) {}
  }

  /* Réconciliation — c'est elle qui rend la file increvable. Au démarrage et à
     chaque retour au premier plan :
     • IndexedDB → localStorage : restaure les attestations qu'un effacement de
       localStorage (éviction, « effacer les données du site ») aurait perdues ;
     • localStorage → IndexedDB : y range celles mises en file par une version
       précédente de l'app — aucune ne reste sur un seul support ;
     • éléments envoyés PAR LE SERVICE WORKER (sentAt posé hors de la page) :
       fiche et suivi mis à jour, puis le doublon local est retiré. */
  function aqReconcile() {
    return aqdbAll().then(function (recs) {
      var q = aqGet(), changed = false;
      if (!recs.length) {
        q.forEach(function (it) { aqdbEnsure(it); });   // IndexedDB vide : y pousser la file locale
        if (q.length) aqdbMetaPut('endpoint', attestEndpoint());
        return;
      }
      var bySig = {};
      q.forEach(function (it) { bySig[it.sig] = it; });
      recs.forEach(function (rec) {
        if (rec.rejected) return;                       // refusé : géré par aqRejectedList
        var local = bySig[rec.sig];
        if (rec.sentAt) {
          // Envoyé (souvent par le service worker, app fermée) : refléter, nettoyer.
          try {
            localStorage.removeItem(pkeyFor(rec.u, 'attest_pending_' + rec.pid));
            localStorage.setItem(pkeyFor(rec.u, 'attest_sent_' + rec.pid), rec.sig);
          } catch (e) {}
          if (local && !rec.needPdf) { q = q.filter(function (it) { return it.sig !== rec.sig; }); changed = true; }
          if (!rec.needPdf) aqdbDel(rec.sig);
          // Enregistrée au registre par le service worker, mais son PDF reste à
          // joindre : la file locale doit la voir pour finir le travail.
          if (!local && rec.needPdf) { q.push(aqLight(rec)); changed = true; }
          aqRefreshView(rec.pid, rec.u, rec.payload);
          return;
        }
        if (!local) {                                   // rescapé : localStorage avait été vidé
          q.push(aqLight(rec)); changed = true;
          try { localStorage.setItem(pkeyFor(rec.u, 'attest_pending_' + rec.pid), (rec.payload && rec.payload.date) || ''); } catch (e) {}
        }
      });
      var known = {}; recs.forEach(function (r) { known[r.sig] = 1; });
      q.forEach(function (it) {                         // présent localement, absent d'IndexedDB
        if (known[it.sig]) return;
        aqdbEnsure(it);
      });
      if (changed) aqSet(q);
      aqdbMetaPut('endpoint', attestEndpoint());
      renderAqChip();
    })['catch'](function () {});
  }

  /* ---- attestations REFUSÉES par le registre ----
     Un rejet définitif ne fait plus disparaître l'attestation : elle est mise
     de côté (son PDF signé reste dans IndexedDB) et affichée dans « Mon suivi »
     avec la marche à suivre. Une donnée signée ne s'efface jamais toute seule. */
  function aqRejectedList() { try { var v = JSON.parse(localStorage.getItem('attest_rejected')); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function aqRejectedAdd(it, why) {
    var l = aqRejectedList().filter(function (x) { return x.sig !== it.sig; });
    l.push({ sig: it.sig, pid: it.pid, u: it.u, payload: it.payload, why: why || '', t: Date.now() });
    if (l.length > 40) l = l.slice(l.length - 40);
    try { localStorage.setItem('attest_rejected', JSON.stringify(l)); } catch (e) {}
    aqdbGet(it.sig).then(function (rec) {
      if (!rec) return;
      rec.rejected = true; rec.why = why || '';
      aqdbPut(rec);
    });
  }
  function aqRejectedDrop(sig) {
    try { localStorage.setItem('attest_rejected', JSON.stringify(aqRejectedList().filter(function (x) { return x.sig !== sig; }))); } catch (e) {}
    aqdbDel(sig);
    renderAqChip();
  }

  var aqBusy = false, aqCursor = 0;
  /* force=true : tente l'envoi même si navigator.onLine dit « hors ligne ».
     Dans le WebView Android, onLine peut rester faussement à false après une
     reprise depuis l'arrière-plan — la requête elle-même est le vrai test de
     connectivité (un échec retombe sur le réessai programmé). */
  function aqFlush(force) {
    if (aqBusy || (!force && !navigator.onLine)) return;
    var endpoint = attestEndpoint(); if (!endpoint) return;
    var q = aqGet(); if (!q.length) return;
    /* File TOURNANTE : on ne repart pas systématiquement du premier élément,
       sinon un élément durablement refusé par Airtable (502 en boucle)
       empêcherait toutes les attestations suivantes de l'appareil de partir, en
       silence. Les attestations DÉJÀ ENREGISTRÉES au registre, qui ne repassent
       que pour joindre leur PDF (temps 2), sont servies en dernier et pas avant
       l'heure inscrite dans pdfNextAt : immédiatement après le temps 1, puis
       espacées si le registre refuse la pièce jointe. L'attestation elle-même
       est déjà en sûreté, elles ne doivent donc jamais passer devant. */
    var it = null;
    var fresh = q.filter(function (x) { return !x.sentAt; });
    if (fresh.length) {
      it = fresh[aqCursor % fresh.length];
    } else {
      var due = q.filter(function (x) { return Date.now() >= (x.pdfNextAt || 0); });
      if (!due.length) return;
      it = due[aqCursor % due.length];
    }
    aqBusy = true;
    aqSendItem(endpoint, it)
      .then(function (res) {
        aqBusy = false;
        if (res.st >= 200 && res.st < 300 && res.j && res.j.ok) {
          aqRetries = 0;                 // succès : le prochain cycle d'échecs repart à 1 min
          var first = !it.sentAt;
          aqOnSent(it, res);
          if (first) toast('Attestation « ' + (it.payload.titre || it.payload.proc) + ' » envoyée.');
          progPushSoon();
          aqFlush(true);                 // suivante (l'envoi vient de prouver la connectivité)
          return;
        }
        /* 4xx : DÉFINITIF seulement si c'est bien NOTRE Worker qui refuse la
           donnée (corps JSON { ok:false }). Un 4xx sans corps JSON vient
           presque toujours d'ailleurs — portail captif d'hôtel, proxy
           d'entreprise, 429 de Cloudflare — et jeter l'attestation là serait
           une perte pure. Dans ce cas : réessai, comme une panne passagère. */
        if (res.st >= 400 && res.st < 500 && res.j && res.j.ok === false) {
          aqRejectedAdd(it, (res.j && res.j.error) || ('HTTP ' + res.st));
          aqSet(aqGet().filter(function (x) { return x.sig !== it.sig; }));
          try { localStorage.removeItem(pkeyFor((it.u != null) ? it.u : profSlug(profName()), 'attest_pending_' + it.pid)); } catch (e) {}
          toast('Attestation « ' + (it.payload.titre || it.payload.proc) + ' » refusée par le registre — voir « Mon suivi ».');
          renderAqChip();
          aqFlush(true);
          return;
        }
        aqCursor++;                      // cet élément coince : le prochain cycle en essaie un autre
        aqRetryLater();
      })
      ['catch'](function () { aqBusy = false; aqCursor++; aqRetryLater(); });   // réseau : réessai programmé
  }
  /* Envoi d'un élément de la file. Le PDF rangé AVEC l'attestation (IndexedDB)
     est réutilisé tel quel : aucune régénération (jsPDF, logo, canvas) sur le
     chemin de l'envoi — c'était à la fois une source de blocage du verrou
     aqBusy et, en cas d'échec, une attestation transmise SANS sa signature. */
  function aqSendItem(endpoint, it) {
    if (!it.sentAt) {
      /* TEMPS 1 : l'attestation SEULE (environ 1 Ko). Au fond d'une mine, la
         fenêtre de réseau se compte parfois en secondes — un corps léger
         passe là où 165 Ko de PDF n'auraient jamais fini de monter, et
         chaque échec ne recommençait pas à zéro pour rien. L'essentiel,
         la trace au registre, est donc acquis dès la première seconde. */
      return postAttestation(endpoint, it.payload, '', true).then(function (res) {
        res.phase = 1;
        return res;
      });
    }
    /* TEMPS 2 : le PDF signé, rattaché à l'enregistrement déjà créé. Le
       Worker reconnaît le doublon (nom + procédure + date) et COMPLÈTE sa
       pièce jointe au lieu de créer une seconde ligne. Enchaîné tout de
       suite après le temps 1 quand le réseau tient. */
    return aqdbGet(it.sig).then(function (rec) {
      var b64 = (rec && rec.pdf) ? rec.pdf : '';
      return postAttestation(endpoint, it.payload, b64).then(function (res) {
        res.phase = 2;
        res.b64 = b64 || null;
        return res;
      });
    });
  }
  /* Suite d'un envoi accepté par le registre.
     • Temps 1 réussi : la fiche est ATTESTÉE (la ligne existe au registre), et
       l'élément reste en file pour son temps 2, enchaîné immédiatement.
     • Temps 2 réussi (pdf:true) : terminé, l'élément sort de la file.
     • Temps 2 accepté mais SANS pièce jointe (pdf:false) : la colonne
       « Attestation PDF » manque probablement côté Airtable. On réessaie à
       10 min, puis une fois par jour — SANS jamais abandonner — et « Mon
       suivi » l'affiche comme « PDF non archivé » pour que le bureau soit
       prévenu. Le PDF signé reste sur l'appareil pendant tout ce temps. */
  function aqOnSent(it, res) {
    var uSlug = (it.u != null) ? it.u : profSlug(profName());
    // Envoi parti AVANT d'être remplacé par une attestation plus récente de la
    // même fiche (quiz refait) : c'est la nouvelle qui fait foi — ne pas
    // afficher l'ancienne comme « enregistrée » ni lever son marqueur.
    if (!aqGet().some(function (x) { return x.sig === it.sig; }) && aqFind(it.pid, uSlug)) return;
    try {
      localStorage.removeItem(pkeyFor(uSlug, 'attest_pending_' + it.pid));
      localStorage.setItem(pkeyFor(uSlug, 'attest_sent_' + it.pid), it.sig);
    } catch (e) {}
    var j = (res && res.j) || {};
    var tries = it.pdfTries || 0, wait = 0;
    if (j.pdf !== true && res && res.phase === 2) {
      tries += 1;
      wait = (tries >= 3) ? 24 * 3600000 : 10 * 60000;
    }
    if (j.pdf === true) {                     // pièce jointe en place : rien ne reste
      aqSet(aqGet().filter(function (x) { return x.sig !== it.sig; }));
      aqdbDel(it.sig);
    } else {
      var at = Date.now();
      aqSet(aqGet().map(function (x) {
        if (x.sig === it.sig) { x.sentAt = at; x.pdfTries = tries; x.pdfNextAt = at + wait; }
        return x;
      }));
      aqdbGet(it.sig).then(function (rec) {
        if (!rec) return;
        rec.sentAt = at; rec.needPdf = true; rec.pdfTries = tries; rec.pdfNextAt = at + wait;
        aqdbPut(rec);
      });
    }
    aqRefreshView(it.pid, uSlug, it.payload);
  }
  // Réessai automatique SANS abandon : tant que la file n'est pas vide, on
  // retente — délai en backoff doux (1 min → 5 min) pour ne pas marteler.
  // L'ancien plafond de 10 essais s'épuisait sous terre (10 min sans réseau)
  // et l'envoi ne repartait plus jamais de la session ; le retour au premier
  // plan ou du réseau remet le délai à 1 min (aqRetries = 0).
  var aqRetryT = null, aqRetries = 0;
  function aqRetryLater() {
    if (aqRetryT || !aqGet().length) return;
    var delay = Math.min(5 * 60000, 60000 * (aqRetries + 1));
    aqRetries++;
    aqRetryT = setTimeout(function () { aqRetryT = null; aqFlush(true); }, delay);
    aqSyncRegister();   // si l'app est fermée d'ici là, le système prend le relais
  }
  // Si la fiche ou le suivi de cette attestation est à l'écran, refléter l'envoi.
  function aqRefreshView(pid, uSlug, payload) {
    renderAqChip();
    if (uSlug != null && uSlug !== profSlug(profName())) return;   // autre profil : rien à rafraîchir
    var h = location.hash || '';
    if (h === '#/p/' + pid) {
      var sec = document.querySelector('.attest-sec[data-proc="' + pid + '"]');
      var p = DATA.filter(function (x) { return x.id === pid; })[0];
      // payload transmis → le bouton « Mon attestation (PDF) » s'affiche même
      // quand l'attestation part au retour du réseau (faite hors-ligne au fond).
      if (sec && p) attestSuccess(sec, suiviName(), true, payload || null, '');
    } else if (h.indexOf('#/suivi') === 0) {
      renderSuivi($('#view'));
    }
  }
  /* Réveil de la file (retour du réseau, retour au premier plan) : compteur et
     timer remis à neuf, puis envoi immédiat. Si un envoi est déjà en vol
     (aqBusy), on REPLANIFIE un filet court au lieu de perdre le timer qu'on
     vient d'annuler — sinon un échec de l'envoi en vol via aqRetryNow
     laisserait la file sans aucun réessai programmé. */
  function aqKick(force) {
    if (!aqGet().length) return;
    aqRetries = 0;
    if (aqRetryT) { clearTimeout(aqRetryT); aqRetryT = null; }
    if (aqBusy) aqRetryLater();
    else aqFlush(force);
  }
  // Retour du réseau : un cycle d'échecs précédent ne doit pas allonger les
  // délais du nouveau (compteur ET vieux timer long remis à neuf).
  window.addEventListener('online', function () { aqKick(); });
  /* Retour au premier plan (app rouverte depuis les récents — le geste typique
     en remontant du fond) : dans le WebView Android, l'événement 'online' émis
     pendant que l'app était gelée est PERDU — c'est ici qu'on rattrape. On
     relance aussi la progression marquée « à pousser » (force : onLine peut
     mentir après la reprise, la requête est le vrai test de connectivité) et
     on réconcilie (le service worker a pu envoyer pendant l'absence). */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    aqReconcile().then(function () { aqKick(true); });
    progDirtyFlush(true);
  });

  /* Renvoi immédiat, à la demande (bouton « Réessayer l'envoi »), de
     l'attestation en file pour CETTE fiche. cb(true) si acceptée par le
     registre (la vue est alors réaffichée en « envoyée ») ; cb('busy') si un
     envoi automatique est déjà en vol (verrou aqBusy partagé → pas de double
     envoi) ; cb(false) sinon (réseau/registre injoignable). Chaque échec
     REPLANIFIE le réessai automatique : « repartira toute seule » doit rester
     vrai même si le timer a été consommé ou annulé pendant cet envoi. */
  function aqRetryNow(pid, cb) {
    var endpoint = attestEndpoint();
    // Appareil partagé : ne renvoyer que l'attestation DU PROFIL ACTIF, sinon
    // « Réessayer » expédie celle d'un collègue et l'écran reste figé.
    var it = aqFind(pid);
    if (!endpoint || !it) { cb(false); return; }
    if (aqBusy) { cb('busy'); return; }
    aqBusy = true;
    aqSendItem(endpoint, it)
      .then(function (res) {
        aqBusy = false;
        if (res.st >= 200 && res.st < 300 && res.j && res.j.ok) {
          aqRetries = 0;
          aqOnSent(it, res);
          progPushSoon();
          cb(true);
          aqFlush(true);    // enchaîne le temps 2 (le PDF) : le réseau vient de répondre
        } else { aqRetryLater(); cb(false); }   // 4xx/5xx : reste en file, réessai replanifié
      })
      ['catch'](function () { aqBusy = false; aqRetryLater(); cb(false); });   // réseau/registre injoignable
  }

  /* ---- pastille « attestations à envoyer » (barre d'application) ----
     Dans l'APK et sur iOS, aucun code ne tourne application fermée : la seule
     garantie d'envoi est que le travailleur rouvre l'app là où il y a du
     réseau. Le compte reste donc visible en permanence, touchable, et mène au
     suivi où l'envoi peut être relancé à la main. */
  function renderAqChip() {
    var chip = $('#aqChip'); if (!chip) return;
    var n = aqPendingCount(), nr = aqRejectedList().length;
    if (!n && !nr) { chip.style.display = 'none'; return; }
    chip.style.display = '';
    chip.classList.toggle('bad', !n && !!nr);
    var txt = $('#aqChipTxt');
    if (txt) txt.textContent = n ? (n + ' à envoyer') : (nr + ' refusée' + (nr > 1 ? 's' : ''));
    // Sur téléphone la barre est déjà pleine : seul le NOMBRE est affiché (le
    // libellé complet reste dans l'infobulle et sur grand écran).
    var num = $('#aqChipNum');
    if (num) num.textContent = String(n || nr);
    chip.title = n
      ? n + ' attestation' + (n > 1 ? 's' : '') + ' signée' + (n > 1 ? 's' : '') +
        ' et enregistrée' + (n > 1 ? 's' : '') + ' sur l\'appareil, en attente de réseau' +
        ' — touche pour les voir et relancer l\'envoi'
      : nr + ' attestation' + (nr > 1 ? 's' : '') + ' refusée' + (nr > 1 ? 's' : '') +
        ' par le registre — touche pour la marche à suivre';
  }

  /* ---------- sauvegarde serveur de la progression ----------
     À chaque quiz complété ou amélioré, les meilleurs scores du profil actif
     partent dans Airtable (dossier de l'employé, champ « Progression
     procédures (web) ») quand le réseau est là — sinon marqué « à pousser »
     et envoyé au retour du réseau. À l'ouverture (au plus toutes les 6 h), la
     progression serveur est relue et fusionnée : un nouvel appareil retrouve
     tout dès que le travailleur s'est identifié une fois. */
  function progCollect() {
    var pq = {};
    DATA.forEach(function (p) {
      var b = pqGetBest(p.id);
      if (b) pq[p.id] = { s: b.s, n: b.n };
    });
    return { v: 1, pq: pq };
  }
  /* Fusion local/serveur : le total ACTUEL du quiz fait foi ; à total égal, le
     meilleur score gagne. Écrit directement (sans re-déclencher un envoi). */
  function progMerge(remote) {
    if (!remote || !remote.pq) return 0;
    var applied = 0;
    Object.keys(remote.pq).forEach(function (id) {
      if (!DATA.some(function (p) { return p.id === id; })) return;
      var r = remote.pq[id];
      if (!r || typeof r.s !== 'number' || typeof r.n !== 'number') return;
      var total = (window.QUIZ_PROC && window.QUIZ_PROC[id] || []).length;
      var b = pqGetBest(id);
      var take = !b || (total && r.n === total && b.n !== total) || (b.n === r.n && r.s > b.s);
      if (take) {
        try { localStorage.setItem(pkey('pq_' + id), JSON.stringify({ s: r.s, n: r.n })); applied++; } catch (e) {}
      }
    });
    return applied;
  }
  var progT = null;
  function progPushSoon() { if (progT) clearTimeout(progT); progT = setTimeout(progPush, 4000); }
  /* force=true : tente l'envoi même si navigator.onLine ment (reprise du
     WebView) — l'échec éventuel re-marque « à pousser », rien n'est perdu. */
  function progPush(force) {
    var name = profName();
    if (!name || !attestEndpoint()) return;
    if (!force && !navigator.onLine) { try { localStorage.setItem(pkey('prog_dirty'), '1'); } catch (e) {} return; }
    var data = progCollect();
    if (!Object.keys(data.pq).length) return;
    fetch(attestEndpoint(), { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'progress', name: name, data: data }) })
      .then(function (r) { if (r && r.ok) { try { localStorage.removeItem(pkey('prog_dirty')); } catch (e) {} } })
      .catch(function () { try { localStorage.setItem(pkey('prog_dirty'), '1'); } catch (e) {} });
  }
  /* Applique l'historique d'attestations du serveur au profil actif.
     Renvoie le nombre de procédures retrouvées. */
  function applyHist(list) {
    var seen = {}, found = 0;
    (list || []).forEach(function (r) {
      var pid = CODE_TO_ID[String(r.proc || '').toUpperCase()] ||
        (DATA.some(function (p) { return p.id === r.proc; }) ? r.proc : '');
      if (!pid) return;
      if (!seen[pid]) { seen[pid] = 1; found++; }
      try {
        var prev = JSON.parse(localStorage.getItem(pkey('attest_hist_' + pid)) || 'null');
        if (!prev || String(r.date) > String(prev.date)) {
          localStorage.setItem(pkey('attest_hist_' + pid), JSON.stringify({ date: r.date || '', score: r.score || '' }));
        }
      } catch (e) {}
    });
    return found;
  }
  /* Relecture silencieuse de la progression serveur (profil actif). */
  function progPullAuto() {
    var name = profName();
    if (!name || !attestEndpoint() || !navigator.onLine) return;
    var last = 0;
    try { last = parseInt(localStorage.getItem(pkey('prog_pull_t')), 10) || 0; } catch (e) {}
    if (Date.now() - last < 6 * 3600 * 1000) return;
    fetch(attestEndpoint() + '?hist=' + encodeURIComponent(name))
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.ok) return;
        try { localStorage.setItem(pkey('prog_pull_t'), String(Date.now())); } catch (e) {}
        var a = applyHist(d.results || []);
        var m = progMerge(d.progress);
        if ((a || m) && (location.hash || '').indexOf('#/suivi') === 0) renderSuivi($('#view'));
      })
      .catch(function () {});
  }
  function progDirtyFlush(force) {
    var dirty = false;
    try { dirty = localStorage.getItem(pkey('prog_dirty')) === '1'; } catch (e) {}
    if (dirty) progPush(force);
  }
  window.addEventListener('online', function () { progDirtyFlush(); progPullAuto(); });
  // État « enregistrée sur l'appareil, envoi au retour du réseau ». Le message
  // dépend de l'état réel : hors-ligne (attente normale) vs. en ligne mais
  // registre injoignable (on le dit honnêtement + bouton « Réessayer »).
  /* ---- preuve locale immédiate (aperçu + PDF + partage) ----
     Le PDF signé est la SEULE chose qui ne dépend ni du réseau, ni du registre,
     ni de la survie de l'appareil : il est donc offert dès la signature, sans
     attendre l'envoi. Un foreur qui remonte avec son PDF (ou qui l'a partagé à
     son superviseur) a une preuve de lecture même si le téléphone est perdu,
     cassé ou effacé avant d'avoir revu le réseau. */
  function canSharePdf() {
    try {
      // WebView de l'APK : le partage de FICHIER exigerait @capacitor/filesystem
      // (écrire le PDF sur le disque) — non installé. Le téléchargement reste.
      if (window.IS_APK) return false;
      if (!navigator.share || !navigator.canShare || typeof File !== 'function') return false;
      return navigator.canShare({ files: [new File([new Blob(['x'])], 'a.pdf', { type: 'application/pdf' })] });
    } catch (e) { return false; }
  }
  function attestProofHTML() {
    var share = canSharePdf()
      ? '<button type="button" class="attest-pdf-btn attest-pdf-share">' + ICON.open + ' Partager</button>'
      : '';
    return '<div class="attest-preview"><div class="attest-preview-load">Génération de ton attestation…</div></div>' +
      '<div class="attest-pdfs">' +
        '<button type="button" class="attest-pdf-btn attest-pdf-w">' + ICON.doc + ' Télécharger le PDF</button>' +
        share +
        '<div class="attest-pdf-msg" aria-live="polite"></div>' +
      '</div>';
  }
  function initAttestProof(sec, payload) {
    if (!payload) return;
    var prev = sec.querySelector('.attest-preview');
    var msgEl = sec.querySelector('.attest-pdf-msg');
    // Générée une seule fois : réutilisée pour l'aperçu ET le PDF.
    var imgP = buildAttestImage(payload);
    imgP.then(function (img) {
      if (prev) prev.innerHTML = '<img class="attest-doc" alt="Attestation de lecture" src="' + img + '">';
    })['catch'](function () {
      if (prev) prev.innerHTML = '<p class="attest-preview-load">Aperçu indisponible — utilise le bouton ci-dessous.</p>';
    });
    function withPdf(fn) {
      if (msgEl) msgEl.textContent = '';
      return Promise.all([ensureJsPDF(), imgP]).then(function (r) {
        return fn(buildWorkerPdf(payload, r[1]));
      })['catch'](function () {
        if (msgEl) msgEl.textContent = 'PDF indisponible pour le moment — réessaie dans un instant.';
      });
    }
    var dl = sec.querySelector('.attest-pdf-w');
    if (dl) dl.onclick = function () { withPdf(function (doc) { doc.save(pdfFileName(payload)); }); };
    var sh = sec.querySelector('.attest-pdf-share');
    if (sh) sh.onclick = function () {
      withPdf(function (doc) {
        var f = new File([doc.output('blob')], pdfFileName(payload), { type: 'application/pdf' });
        return navigator.share({ files: [f], title: 'Attestation de lecture',
          text: 'Attestation de lecture — ' + (payload.proc || '') + ' — ' + (payload.name || '') })['catch'](function () {});
      });
    };
  }
  /* État « signée, en attente du registre ». state = { ls, idb } renvoyé par
     aqAdd : si les DEUX supports ont refusé l'écriture (stockage plein,
     navigation privée), on ne dit JAMAIS « enregistrée » — on affiche l'alerte
     et on pousse le travailleur à emporter son PDF tout de suite. */
  function attestQueued(sec, name, payload, state) {
    var pid = sec.getAttribute('data-proc') || '';
    if (!payload) { var f = aqFind(pid); if (f) payload = f.payload; }   // retour sur la fiche
    function render(saved) {
      var online = navigator.onLine;
      sec.innerHTML = '<h2>Attestation de lecture</h2>' +
        (saved
          ? '<div class="attest-done attest-wait"><span class="attest-done-ic">…</span>' +
            '<div><strong>Attestation signée et enregistrée sur l\'appareil</strong>' +
            '<span class="aq-msg">' + (name ? 'Merci ' + esc(name) + '. ' : '') +
              (online
                ? 'Envoi au registre en cours — laisse l\'app ouverte quelques secondes. Si ça ne passe pas, elle repartira toute seule.'
                : 'Pas de réseau pour le moment : elle sera envoyée automatiquement dès que la connexion revient. Rien d\'autre à faire.') +
            '</span>'
          : '<div class="attest-done attest-nosave"><span class="attest-done-ic">!</span>' +
            '<div><strong>Impossible d\'enregistrer sur cet appareil</strong>' +
            '<span class="aq-msg">' + (name ? esc(name) + ', ton ' : 'Ton ') +
              'attestation est signée, mais la mémoire de l\'appareil l\'a refusée ' +
              '(stockage plein ou navigation privée) : elle ne survivra PAS à la fermeture de l\'app. ' +
              '<b>Télécharge ou partage ton attestation maintenant</b>, et préviens le bureau.' +
            '</span>') +
        (payload ? attestProofHTML() : '') +
        '<div class="aq-acts">' +
          (online ? '<button type="button" class="btn attest-retry">Réessayer l\'envoi</button>' : '') +
          '<a class="aq-link" href="#/suivi">Voir mes attestations en attente ' + ICON.arrow + '</a>' +
        '</div>' +
        '</div></div>';
      initAttestProof(sec, payload);
      var retry = sec.querySelector('.attest-retry');
      var msgEl = sec.querySelector('.aq-msg');
      if (retry) retry.onclick = function () {
        retry.disabled = true;
        var lbl = retry.textContent; retry.textContent = 'Envoi…';
        aqRetryNow(pid, function (ok) {
          if (ok === true) return;               // succès : aqRefreshView a réaffiché l'état « envoyée »
          retry.disabled = false; retry.textContent = lbl;
          if (!msgEl) return;
          // 'busy' : l'envoi automatique (retour au premier plan / réseau) est
          // déjà en vol — ce n'est PAS une panne, ne pas l'annoncer comme telle.
          msgEl.innerHTML = (ok === 'busy')
            ? 'Un envoi automatique est déjà en cours — laisse l\'app ouverte quelques secondes.'
            : 'Le registre ne répond toujours pas. Vérifie la connexion Internet ' +
              'de ce poste ; si le problème persiste, préviens le bureau. Ton attestation reste enregistrée et repartira toute seule.';
        });
      };
    }
    // Écriture localStorage confirmée (ou état restauré) : affichage normal.
    // Sinon on attend le verdict d'IndexedDB avant de parler d'enregistrement.
    if (!state || state.ls !== false) { render(true); }
    else {
      render(true);
      state.idb.then(function (ok) { if (!ok) render(false); })['catch'](function () { render(false); });
    }
  }
  /* ---------- PDF (attestation travailleur) ----------
     Générés dans le navigateur (jsPDF, chargé à la demande seulement) à partir
     des mêmes données que l'envoi Airtable — aucun appel serveur de plus. */
  var JSPDF_SRC = 'vendor/jspdf.umd.min.js';
  var jsPdfReady = null;
  function ensureJsPDF() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve();
    if (jsPdfReady) return jsPdfReady;
    jsPdfReady = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = JSPDF_SRC;
      s.onload = function () { resolve(); };
      s.onerror = function () { jsPdfReady = null; reject(new Error('jspdf')); };
      document.head.appendChild(s);
    });
    return jsPdfReady;
  }
  var logoDataUrl = null;
  function getLogo() {
    if (logoDataUrl) return Promise.resolve(logoDataUrl);
    return fetch('images/logo_roger.png').then(function (r) { return r.ok ? r.blob() : null; })
      .then(function (blob) {
        if (!blob) return null;
        return new Promise(function (resolve) {
          var fr = new FileReader();
          fr.onload = function () { logoDataUrl = fr.result; resolve(logoDataUrl); };
          fr.onerror = function () { resolve(null); };
          fr.readAsDataURL(blob);
        });
      }).catch(function () { return null; });
  }
  function pdfSlug(s) {
    var t = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return t || 'document';
  }
  function fmtDateFR(iso) {
    try {
      var d = new Date((iso || '') + 'T00:00:00');
      if (isNaN(d.getTime())) return iso || '';
      return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) { return iso || ''; }
  }
  /* ---------- rendu graphique de l'attestation (canvas) ----------
     L'attestation est DESSINÉE sur un canvas au ratio A4 : une seule source de
     mise en page qui sert à la fois d'aperçu affiché dans la page (image fiable
     sur tous les téléphones) et de contenu du PDF (page A4 = cette image). */
  function loadImg(src) {
    return new Promise(function (resolve) {
      if (!src) { resolve(null); return; }
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { resolve(null); };
      im.src = src;
    });
  }
  function wrapText(g, text, x, y, maxW, lineH) {
    var words = String(text || '').split(' '), line = '', yy = y;
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + ' ' + words[i] : words[i];
      if (g.measureText(test).width > maxW && line) { g.fillText(line, x, yy); line = words[i]; yy += lineH; }
      else line = test;
    }
    if (line) g.fillText(line, x, yy);
    return yy;
  }
  // Nombre de lignes que wrapText utiliserait (même découpage), sans dessiner.
  function wrapLines(g, text, maxW) {
    var words = String(text || '').split(' '), line = '', n = 1;
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + ' ' + words[i] : words[i];
      if (g.measureText(test).width > maxW && line) { line = words[i]; n++; }
      else line = test;
    }
    return n;
  }
  function drawAttestationCanvas(payload, logoImg, sigImg) {
    var W = 1000, H = 1414, M = 74;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    var INK = '#0f172a', SLATE = '#475569', MUT = '#64748b', LINE = '#e5e9f0', RED = '#d22325', PANEL = '#f8fafc';
    var disp = "'Barlow Condensed','Arial Narrow',Arial,sans-serif";
    var body = "'Barlow',Arial,Helvetica,sans-serif";
    function rr(x, y, w, h, r) {
      g.beginPath(); g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
    }
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.fillStyle = RED; g.fillRect(0, 0, W, 14);            // bande accent
    // ---- en-tête : logo + identité ----
    var hx = M;
    if (logoImg) {
      try {
        g.fillStyle = '#0a0e17'; rr(M, 48, 96, 96, 16); g.fill();
        var lw = 74, lh = 74;
        var ar = (logoImg.width && logoImg.height) ? logoImg.width / logoImg.height : 1;
        if (ar >= 1) { lh = 74 / ar; } else { lw = 74 * ar; }
        g.drawImage(logoImg, M + (96 - lw) / 2, 48 + (96 - lh) / 2, lw, lh);
        hx = M + 96 + 26;
      } catch (e) { hx = M; }
    }
    g.fillStyle = INK; g.font = '800 34px ' + disp;
    g.fillText('MACHINES ROGER INTERNATIONAL', hx, 92);
    g.fillStyle = MUT; g.font = '600 19px ' + body;
    g.fillText('Procédures de forage — Sécurité', hx, 122);
    g.strokeStyle = LINE; g.lineWidth = 2;
    g.beginPath(); g.moveTo(M, 172); g.lineTo(W - M, 172); g.stroke();
    // ---- titre ----
    g.fillStyle = RED; g.fillRect(M, 214, 50, 8);
    g.fillStyle = INK; g.font = '800 62px ' + disp;
    g.fillText('ATTESTATION DE LECTURE', M, 274);
    // ---- panneau des champs ----
    var rows = [];
    function add(l, v) { if (v) rows.push([l, String(v)]); }
    add('Nom', payload.name);
    add('Procédure', (payload.proc || '') + (payload.titre ? ' — ' + payload.titre : ''));
    add('Date', fmtDateFR(payload.date));
    add('Révision de la procédure', payload.revision);
    add('Résultat au quiz', payload.score);
    // Lecture du document (depuis l'ouverture du PDF) ; les anciennes
    // attestations, sans ces champs, gardent leurs seules lignes de temps.
    // « dont … hors de l'app » : part lue dans la visionneuse PDF du téléphone.
    add('Lecture du document', payload.docTime
      ? payload.docTime + (payload.docExtTime ? ' (dont ' + payload.docExtTime + ' hors de l\'app)' : '')
      : (payload.docEstimate ? 'document non ouvert' : ''));
    add('Lecture estimée', payload.docEstimate);
    add('Temps sur la fiche', payload.readTime);
    add('Temps sur le quiz', payload.quizTime);
    var py = 314, rowH = 58, padY = 30, labelX = M + 32, valX = M + 300, valW = W - M - 32 - valX;
    // Hauteur de chaque ligne selon la valeur : un long titre de procédure
    // passe sur 2-3 lignes sans chevaucher la ligne suivante (« Date »).
    g.font = '600 21px ' + body;
    var extra = rows.map(function (row) { return (wrapLines(g, row[1], valW) - 1) * 26; });
    var panelH = rows.length * rowH + padY + extra.reduce(function (a, b) { return a + b; }, 0);
    g.fillStyle = PANEL; rr(M, py, W - 2 * M, panelH, 18); g.fill();
    g.strokeStyle = LINE; g.lineWidth = 2; rr(M, py, W - 2 * M, panelH, 18); g.stroke();
    var ry = py + padY + 14;
    rows.forEach(function (row, i) {
      if (i) { g.strokeStyle = '#eef1f6'; g.lineWidth = 1; g.beginPath(); g.moveTo(M + 22, ry - 30); g.lineTo(W - M - 22, ry - 30); g.stroke(); }
      g.fillStyle = SLATE; g.font = '700 20px ' + body; g.fillText(row[0], labelX, ry);
      g.fillStyle = INK; g.font = '600 21px ' + body;
      wrapText(g, row[1], valX, ry, valW, 26);
      ry += rowH + extra[i];
    });
    g.fillStyle = SLATE; g.font = '400 20px ' + body;
    var pend = wrapText(g, 'Je confirme avoir lu et compris cette procédure de travail, et complété le quiz ' +
      'associé sur le site des procédures de forage de Machines Roger International.', M, py + panelH + 54, W - 2 * M, 30);
    // ---- signature ---- (bien en dessous du paragraphe pour éviter tout chevauchement)
    var sy = pend + 154;                        // ligne de signature
    if (sigImg) {
      try {
        var sw = 300, sh = 300 * ((sigImg.height / sigImg.width) || 0.4);
        if (sh > 116) { sh = 116; sw = 116 * ((sigImg.width / sigImg.height) || 2.5); }
        g.drawImage(sigImg, M, sy - 6 - sh, sw, sh);
      } catch (e) {}
    }
    g.strokeStyle = INK; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(M, sy); g.lineTo(M + 360, sy); g.stroke();
    g.fillStyle = MUT; g.font = '700 18px ' + body; g.fillText('Signature', M, sy + 28);
    g.fillStyle = INK; g.font = '600 21px ' + body; g.fillText(String(payload.name || ''), M, sy + 56);
    g.fillStyle = SLATE; g.font = '600 19px ' + body;
    g.textAlign = 'right'; g.fillText('Le ' + fmtDateFR(payload.date), W - M, sy + 28); g.textAlign = 'left';
    // ---- pied ----
    g.strokeStyle = LINE; g.lineWidth = 2;
    g.beginPath(); g.moveTo(M, H - 100); g.lineTo(W - M, H - 100); g.stroke();
    g.fillStyle = MUT; g.font = '400 15px ' + body;
    g.fillText('Document généré automatiquement le ' + new Date().toLocaleString('fr-FR') + ' — Machines Roger International', M, H - 68);
    g.fillStyle = '#94a3b8'; g.font = '600 14px ' + body;
    g.fillText('Outil interne de formation — en cas de doute, le PDF officiel de la procédure fait foi.', M, H - 46);
    return c;
  }
  // Rendu de l'attestation en image (JPEG) : logo + signature chargés d'abord,
  // polices prêtes, puis dessin. Utilisée pour l'aperçu ET pour le PDF.
  function buildAttestImage(payload) {
    return getLogo().then(function (logoUrl) {
      return Promise.all([loadImg(logoUrl), loadImg(payload.signature || '')]);
    }).then(function (imgs) {
      /* Qualité JPEG 0,85 : sur un document de texte et de signature, l'œil ne
         distingue rien de 0,92, mais le PDF maigrit d'environ 20 % (mesuré :
         157 Ko → 128 Ko en base64). C'est le corps le plus lourd de l'app. */
      var draw = function () { return drawAttestationCanvas(payload, imgs[0], imgs[1]).toDataURL('image/jpeg', 0.85); };
      return (document.fonts && document.fonts.ready) ? document.fonts.ready.then(draw, draw) : draw();
    });
  }
  /* ---------- zone de signature (dessin au doigt / souris) ----------
     Canvas transparent ; on renvoie un petit objet { isEmpty, clear, dataURL }.
     Pointer events → couvre tactile, souris et stylet. Le tracé est exporté en
     PNG puis intégré au PDF (donc archivé dans Airtable via la pièce jointe). */
  function initSignaturePad(canvas) {
    var ctx = canvas.getContext('2d');
    var dpr = window.devicePixelRatio || 1;
    var empty = true, drawing = false, last = null;
    function setup() {
      var w = canvas.clientWidth || 300, h = canvas.clientHeight || 150;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0f172a';
    }
    setup();
    function pos(e) {
      var r = canvas.getBoundingClientRect();
      var s = (e.touches && e.touches[0]) || e;
      return { x: s.clientX - r.left, y: s.clientY - r.top };
    }
    function start(e) { e.preventDefault(); drawing = true; last = pos(e); }
    function move(e) {
      if (!drawing) return; e.preventDefault();
      var pt = pos(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(pt.x, pt.y); ctx.stroke();
      last = pt; empty = false;
    }
    function end() { drawing = false; }
    canvas.addEventListener('pointerdown', start);
    canvas.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    return {
      isEmpty: function () { return empty; },
      clear: function () { ctx.clearRect(0, 0, canvas.width, canvas.height); empty = true; },
      // Export DÉCIMÉ, aplati sur blanc, en JPEG : un PNG avec alpha haute
      // résolution ferait plusieurs centaines de ko (masque non compressé) —
      // trop lourd pour le localStorage (« Mon suivi ») et le POST. La page PDF
      // est blanche, donc un fond blanc est invisible. Ici ~8-25 ko.
      dataURL: function () {
        if (empty) return '';
        var maxW = 480, scale = Math.min(1, maxW / canvas.width);
        var tw = Math.max(1, Math.round(canvas.width * scale));
        var th = Math.max(1, Math.round(canvas.height * scale));
        var tmp = document.createElement('canvas'); tmp.width = tw; tmp.height = th;
        var tctx = tmp.getContext('2d');
        tctx.fillStyle = '#ffffff'; tctx.fillRect(0, 0, tw, th);
        tctx.drawImage(canvas, 0, 0, tw, th);
        return tmp.toDataURL('image/jpeg', 0.75);
      }
    };
  }
  // PDF = l'image de l'attestation posée en pleine page A4 (même rendu que
  // l'aperçu affiché à l'écran). imgDataUrl vient de buildAttestImage().
  function buildWorkerPdf(payload, imgDataUrl) {
    var doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
    try { doc.addImage(imgDataUrl, 'JPEG', 0, 0, 210, 297); } catch (e) {}
    return doc;
  }
  // Nom de fichier stable de l'attestation PDF (téléchargement + pièce jointe).
  function pdfFileName(payload) {
    return pdfSlug(payload.proc) + '-' + pdfSlug(payload.name) + '-attestation.pdf';
  }
  // Génère le PDF (jsPDF, hors-ligne OK) et renvoie sa base64 brute — ou ''
  // si jsPDF/image indisponibles (on enverra alors l'attestation sans pièce).
  function buildPdfBase64(payload) {
    return Promise.all([ensureJsPDF(), buildAttestImage(payload)]).then(function (r) {
      var uri = buildWorkerPdf(payload, r[1]).output('datauristring');
      var i = uri.indexOf(','); return i >= 0 ? uri.slice(i + 1) : '';
    }).catch(function () { return ''; });
  }
  // Copie du payload + PDF (base64) joint, prête pour l'envoi au Worker.
  function attestBody(payload, b64) {
    // « signature » n'est PAS envoyée en clair : elle est déjà intégrée au PDF
    // (pdfBase64), donc archivée dans Airtable sans doubler les données.
    var o = {}; Object.keys(payload).forEach(function (k) { if (k !== 'signature') o[k] = payload[k]; });
    if (b64) { o.pdfBase64 = b64; o.pdfName = pdfFileName(payload); }
    return o;
  }
  // Envoi d'une attestation AVEC son PDF. Le PDF est (re)généré ICI, au moment
  // de l'envoi : rien de lourd n'est stocké dans la file hors-ligne, et le PDF
  // est téléversé dans Airtable par le Worker. Hors-ligne, l'attestation est
  // mise en file (voir aqAdd) et cette fonction n'est appelée qu'au retour du
  // réseau — le PDF part donc « plus tard, quand il y a du réseau ».
  /* Résout en { st, j } (statut HTTP + JSON de réponse, j=null si illisible) ;
     rejette sur erreur réseau/abandon. Garde-fou de 120 s : une requête qui
     reste pendue ne doit JAMAIS verrouiller aqBusy. Le délai est LONG à
     dessein — le corps embarque le PDF (des centaines de Ko) et les liaisons
     de site minier sont lentes : couper trop court empêcherait tout envoi et
     fabriquerait des doublons (le serveur peut avoir déjà reçu le corps). Le
     timer reste armé jusqu'à la LECTURE COMPLÈTE de la réponse : des en-têtes
     reçus puis un corps qui gèle libèrent quand même la file (abort). */
  function postAttestation(endpoint, payload, preB64, light) {
    /* preB64 : PDF déjà généré et rangé avec l'attestation (cas normal
       désormais) — on ne le reconstruit pas, donc l'envoi ne peut plus partir
       sans la signature parce que jsPDF ou le logo manquait ce jour-là.
       light : envoi de l'attestation SEULE, sans pièce jointe (temps 1 de
       l'envoi en deux temps, voir aqSendItem) — un corps d'environ 1 Ko au
       lieu de 165 Ko, qui passe dans une fenêtre de réseau de quelques
       secondes. */
    var pdfP = light ? Promise.resolve('')
      : ((typeof preB64 === 'string' && preB64) ? Promise.resolve(preB64) : buildPdfBase64(payload));
    return pdfP.then(function (b64) {
      var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 120000) : null;
      var req = { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attestBody(payload, b64)) };
      if (ctl) req.signal = ctl.signal;
      function disarm() { if (timer) { clearTimeout(timer); timer = null; } }
      return fetch(endpoint, req).then(function (r) {
        return r.json().then(
          function (j) { disarm(); return { st: r.status, j: j }; },
          function () { disarm(); return { st: r.status, j: null }; });
      }, function (e) { disarm(); throw e; });
    });
  }
  // (La « fiche gestionnaire » PDF a été retirée : les détails de suivi —
  // temps de lecture, temps de quiz, statut — sont envoyés à Airtable avec
  // l'attestation ; les gestionnaires les consultent là-bas.)
  function attestSuccess(sec, name, linked, payload, recordId) {
    sec.innerHTML = '<h2>Attestation de lecture</h2>' +
      '<div class="attest-done"><span class="attest-done-ic">✓</span>' +
      '<div><strong>Attestation enregistrée</strong>' +
      '<span>Merci ' + esc(name) + '. Ta lecture de cette procédure est enregistrée' +
      (linked ? ' et reliée à ton dossier employé' : '') + '.</span>' +
      // Aperçu affiché automatiquement dans la page + téléchargement / partage
      // (même bloc que l'état « en attente » : une seule manière d'emporter sa preuve).
      (payload ? attestProofHTML() : '') +
      '<p class="attest-next"><a href="#/suivi">Voir mon suivi de formation ' + ICON.arrow + '</a></p>' +
      '</div></div>';
    initAttestProof(sec, payload);
  }

  /* ---------- quiz intégré à la fiche de procédure ---------- */
  // Questions ratées (mode révision) : indices d'origine, persistés par fiche.
  function pqGetFails(id) { try { var v = JSON.parse(localStorage.getItem(pkey('pq_fail_' + id))); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function pqSetFails(id, arr) { try { localStorage.setItem(pkey('pq_fail_' + id), JSON.stringify(arr)); } catch (e) {} }
  // Re-rend la section attestation (déblocage en direct quand le quiz est réussi).
  // Après « Recommencer » : formulaire ouvert → seule la note affichée change
  // (nom et signature déjà saisis restent) ; attestation déjà faite (écran
  // « enregistrée » / « en attente ») → le formulaire revient pour attester
  // de nouveau avec la nouvelle note et le nouveau temps de lecture.
  function updateAttestGate(id) {
    var sec = document.querySelector('.attest-sec[data-proc="' + id + '"]'); if (!sec) return;
    var p = DATA.filter(function (x) { return x.id === id; })[0]; if (!p) return;
    if (sec.querySelector('.attest-form')) {
      var sc = sec.querySelector('.attest-score');
      if (sc) sc.textContent = attestScoreTxt(id);
      return;
    }
    var html = attestationHTML(p); if (!html) return;
    var d = document.createElement('div'); d.innerHTML = html;
    sec.parentNode.replaceChild(d.firstElementChild, sec);
    initAttestation(p);       // câble l'autocomplétion + l'envoi sur la section fraîchement débloquée
  }
  function pqGetBest(id) { try { var v = JSON.parse(localStorage.getItem(pkey('pq_' + id))); return (v && typeof v.s === 'number') ? v : null; } catch (e) { return null; } }
  function pqSetBest(id, s, n) {
    var b = pqGetBest(id);
    // Écrase aussi quand le NOMBRE de questions a changé (quiz mis à jour) :
    // sinon un ancien record 9/10 rend un nouveau 8/8 imbattable et
    // l'attestation reste verrouillée pour toujours.
    if (!b || b.n !== n || s > b.s) { try { localStorage.setItem(pkey('pq_' + id), JSON.stringify({ s: s, n: n })); } catch (e) {} progPushSoon(); }
  }
  // Pondération des questions : les types qui demandent plusieurs réponses
  // ('multi', 'ordre', 'assoc') valent 2 points ; les autres (choix de
  // réponse, vrai/faux, texte à trous, chasse à l'erreur) valent 1 point.
  function pqPoints(it) { return (it.t === 'multi' || it.t === 'ordre' || it.t === 'assoc') ? 2 : 1; }
  // Petit indicateur de points affiché AVANT de répondre (transparence du barème).
  function pqPtsHTML(it) { var w = pqPoints(it); return '<span class="pq-pts">' + w + ' pt' + (w > 1 ? 's' : '') + '</span>'; }
  // Meilleur score en POINTS (pondéré) — clé localStorage SÉPARÉE et additive
  // (pq_pts_<id> = {pts, max}) : ne touche jamais au schéma pq_<id> = {s, n}
  // utilisé par pqGetBest/pqSetBest/pqCompleted pour débloquer l'attestation.
  function pqGetBestPts(id) { try { var v = JSON.parse(localStorage.getItem(pkey('pq_pts_' + id))); return (v && typeof v.pts === 'number' && typeof v.max === 'number') ? v : null; } catch (e) { return null; } }
  function pqSetBestPts(id, pts, max) {
    var b = pqGetBestPts(id);
    // Même logique que pqSetBest : on écrase aussi quand le MAXIMUM de points
    // a changé (quiz mis à jour), sinon l'ancien record devient imbattable.
    if (!b || b.max !== max || pts > b.pts) { try { localStorage.setItem(pkey('pq_pts_' + id), JSON.stringify({ pts: pts, max: max })); } catch (e) {} }
  }
  // Bloc « détail / photo » optionnel d'une question. Champs possibles sur it :
  //   it.detail        : texte d'aide (précision, mise en contexte) ;
  //   it.img           : chemin d'image (ou tableau de chemins) illustrant la question ;
  //   it.imgEssentiel  : true → détail + photo affichés DIRECTEMENT (image
  //                      indispensable pour répondre) ; sinon repliés derrière
  //                      un bouton « Voir le détail / la photo ».
  function pqDetailHTML(it, ctx) {
    var pid = (ctx && ctx.proc) ? ctx.proc : '';
    var imgs = it.img ? (Array.isArray(it.img) ? it.img : [it.img]) : [];
    if (!it.detail && !imgs.length) return '';
    var media = imgs.map(function (s) {
      return '<img class="pq-img" src="' + esc(withRev(s, pid)) + '" alt="Illustration de la question" loading="lazy">';
    }).join('');
    var inner = (it.detail ? '<p class="pq-detail-txt">' + esc(it.detail) + '</p>' : '') + media;
    if (it.imgEssentiel) {
      return '<div class="pq-detail pq-detail-ess">' + inner + '</div>';
    }
    var label = imgs.length ? (it.detail ? 'Voir le détail et la photo' : 'Voir la photo') : 'Voir le détail';
    return '<div class="pq-detail-wrap">' +
      '<button type="button" class="pq-detail-btn" aria-expanded="false">' +
        '<span class="pq-detail-ico" aria-hidden="true">🔍</span> ' + label +
      '</button>' +
      '<div class="pq-detail" hidden>' + inner + '</div></div>';
  }
  // Rend une question selon son type. it.t : absent = choix de réponse ;
  // 'vf' = vrai ou faux ; 'multi' = cocher les affirmations vraies ;
  // 'ordre' = remettre les étapes en ordre (it.o est DANS l'ordre correct,
  // l'affichage est mélangé). oi = index d'origine ; num = numéro affiché.
  function pqItemHTML(it, oi, num, ctx) {
    var qhead = '<p class="pq-q"><b>' + num + '.</b> ';
    // widget d'évaluation de la question (pouce + commentaire), révélé une fois répondu
    var rate = qrateHTML({
      qid: (ctx && ctx.proc ? ctx.proc : '') + '#' + oi,
      quiz: (ctx && ctx.proc) ? ctx.proc : '',
      titre: (ctx && ctx.titre) ? ctx.titre : '',
      question: it.q
    });
    if (it.t === 'vf') {
      return '<div class="pq pq-vf" data-i="' + oi + '">' +
        qhead + '<span class="pq-type">Vrai ou faux</span>' + pqPtsHTML(it) + esc(it.q) + '</p>' + pqDetailHTML(it, ctx) +
        '<div class="pq-opts pq-opts-vf">' + ['Vrai', 'Faux'].map(function (opt, j) {
          return '<label class="pq-opt"><input type="radio" name="pq_' + oi + '" value="' + j + '"><span class="pq-mark"></span><span class="pq-txt">' + opt + '</span></label>';
        }).join('') + '</div><div class="pq-fb"></div><div class="pq-exp"></div>' + rate + '</div>';
    }
    if (it.t === 'multi') {
      // options mélangées à l'affichage ; value = index d'origine
      var mperm = shuffle(it.o.map(function (_, j) { return j; }));
      return '<div class="pq pq-multi" data-i="' + oi + '">' +
        qhead + '<span class="pq-type">Plusieurs réponses</span>' + pqPtsHTML(it) + esc(it.q) +
        ' <span class="pq-hint">Coche TOUTES les affirmations vraies, puis valide.</span></p>' + pqDetailHTML(it, ctx) +
        '<div class="pq-opts">' + mperm.map(function (j) {
          return '<label class="pq-opt"><input type="checkbox" value="' + j + '"><span class="pq-mark pq-sq"></span><span class="pq-txt">' + esc(it.o[j]) + '</span></label>';
        }).join('') + '</div>' +
        '<div class="pq-actions-q"><button type="button" class="btn pq-check">Valider</button></div>' +
        '<div class="pq-fb"></div><div class="pq-exp"></div>' + rate + '</div>';
    }
    if (it.t === 'ordre') {
      var ord = shuffle(it.o.map(function (_, j) { return j; }));
      var identity = ord.every(function (v, j) { return v === j; });
      if (identity) ord.push(ord.shift());     // jamais présenté déjà en ordre
      return '<div class="pq pq-ordre" data-i="' + oi + '">' +
        qhead + '<span class="pq-type">Remettre en ordre</span>' + pqPtsHTML(it) + esc(it.q) +
        ' <span class="pq-hint">Touche les étapes dans l\'ordre (1, 2, 3…), puis valide.</span></p>' + pqDetailHTML(it, ctx) +
        '<div class="pq-steps">' + ord.map(function (k) {
          return '<button type="button" class="pq-step" data-k="' + k + '"><span class="pq-num"></span><span class="pq-txt">' + esc(it.o[k]) + '</span></button>';
        }).join('') + '</div>' +
        '<div class="pq-actions-q"><button type="button" class="btn pq-check" disabled>Valider</button>' +
        '<button type="button" class="btn ghost pq-clear">Effacer</button></div>' +
        '<div class="pq-fb"></div><div class="pq-exp"></div>' + rate + '</div>';
    }
    if (it.t === 'assoc') {
      // paires paramètre ↔ valeur : mêmes choix (mélangés) pour chaque rangée
      var rperm = shuffle(it.pairs.map(function (_, j) { return j; }));
      var selOpts = '<option value="">Choisir…</option>' + rperm.map(function (j) {
        return '<option value="' + j + '">' + esc(it.pairs[j].r) + '</option>';
      }).join('');
      return '<div class="pq pq-assoc" data-i="' + oi + '">' +
        qhead + '<span class="pq-type">Association</span>' + pqPtsHTML(it) + esc(it.q) +
        ' <span class="pq-hint">Choisis la valeur officielle de chaque paramètre, puis valide.</span></p>' + pqDetailHTML(it, ctx) +
        '<div class="pq-pairs">' + it.pairs.map(function (pr, k) {
          return '<div class="pq-pair" data-k="' + k + '"><span class="pq-pl">' + esc(pr.l) + '</span>' +
            '<select class="pq-sel">' + selOpts + '</select><span class="pq-cor"></span></div>';
        }).join('') + '</div>' +
        '<div class="pq-actions-q"><button type="button" class="btn pq-check" disabled>Valider</button></div>' +
        '<div class="pq-fb"></div><div class="pq-exp"></div>' + rate + '</div>';
    }
    // choix de réponse (défaut), texte à trous et chasse à l'erreur : même
    // mécanique (une seule bonne option), seul le badge change.
    var badge = it.t === 'trou' ? 'Texte à trous' : it.t === 'erreur' ? 'Chasse à l\'erreur' : '';
    // options mélangées à l'affichage (évite tout patron « toujours la même
    // position ») ; value = index d'origine, la correction est inchangée.
    var perm = shuffle(it.o.map(function (_, j) { return j; }));
    return '<div class="pq" data-i="' + oi + '">' + qhead +
      (badge ? '<span class="pq-type">' + badge + '</span>' : '') + pqPtsHTML(it) + esc(it.q) + '</p>' + pqDetailHTML(it, ctx) +
      '<div class="pq-opts">' + perm.map(function (j) {
        return '<label class="pq-opt"><input type="radio" name="pq_' + oi + '" value="' + j + '"><span class="pq-mark"></span><span class="pq-txt">' + esc(it.o[j]) + '</span></label>';
      }).join('') + '</div><div class="pq-fb"></div><div class="pq-exp"></div>' + rate + '</div>';
  }
  /* ======================================================================
     ÉVALUATION DES QUESTIONS DE QUIZ — pouce 👍 / 👎 + commentaire → Airtable
     ----------------------------------------------------------------------
     Après chaque question (quiz des fiches ET « Quiz éclair »), un petit
     pouce « Cette question t'a-t-elle été utile ? ». Au clic, un champ
     commentaire (optionnel) apparaît. Le pouce CRÉE l'enregistrement ; le
     commentaire — ou un changement de pouce — MET À JOUR la même ligne.
     Envoyé au même Worker Cloudflare que les attestations → table Airtable
     « Feedback quiz (web) ». Fonctionne hors ligne : les envois ratés sont mis
     en file et repartent tout seuls au retour du réseau (comme les attestations).
     ====================================================================== */
  var FB_QK = 'fb_queue_v1';        // file d'attente (globale, pas par-profil)
  var fbBusy = false, fbSeq = 0;

  // Endpoint du feedback : Worker dédié si configuré, sinon celui des attestations.
  function fbEndpoint() {
    var c = (window.SITE_CONFIG && window.SITE_CONFIG.feedback) || null;
    if (c && c.enabled === false) return '';
    if (c && typeof c.endpoint === 'string' && c.endpoint) return c.endpoint.replace(/\/+$/, '');
    return attestEndpoint();
  }

  // HTML du widget d'évaluation, réutilisé par les deux quiz. '' si désactivé.
  // ctx = { qid, quiz, titre, question }
  function qrateHTML(ctx) {
    if (!fbEndpoint()) return '';
    ctx = ctx || {};
    return '<div class="qrate" data-qid="' + esc(ctx.qid || '') + '" data-quiz="' + esc(ctx.quiz || '') +
      '" data-titre="' + esc(ctx.titre || '') + '" data-q="' + esc(ctx.question || '') + '">' +
      '<div class="qrate-ask">' +
        '<span class="qrate-lbl">Cette question t’a-t-elle été utile ?</span>' +
        '<span class="qrate-btns">' +
          '<button type="button" class="qrate-btn qr-up" data-vote="up" aria-pressed="false" aria-label="Pouce en haut — question utile" title="Pouce en haut">' + ICON.thumbUp + '</button>' +
          '<button type="button" class="qrate-btn qr-down" data-vote="down" aria-pressed="false" aria-label="Pouce en bas — question à revoir" title="Pouce en bas">' + ICON.thumbDown + '</button>' +
        '</span>' +
      '</div>' +
      '<div class="qrate-more" hidden>' +
        '<textarea class="qrate-txt" rows="2" maxlength="2000" placeholder="Un commentaire sur cette question ? (optionnel)"></textarea>' +
        '<div class="qrate-act"><button type="button" class="btn ghost qrate-send">Envoyer</button>' +
          '<span class="qrate-msg" role="status" aria-live="polite"></span></div>' +
      '</div>' +
    '</div>';
  }

  function qrateMsg(w, txt) { var m = w.querySelector('.qrate-msg'); if (m) m.textContent = txt || ''; }

  // Verrouille le widget après un envoi complet (pouce + commentaire).
  function qrateDone(w, queued) {
    w.classList.add('qrate-done');
    var more = w.querySelector('.qrate-more');
    if (more) {
      more.innerHTML = '<p class="qrate-thanks">' + ICON.check + ' Merci pour ton retour !' +
        (queued ? ' <span class="qrate-defer">(sera envoyé au retour du réseau)</span>' : '') + '</p>';
    }
  }

  function fbGet() { try { var v = JSON.parse(localStorage.getItem(FB_QK)); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function fbSet(q) { try { localStorage.setItem(FB_QK, JSON.stringify(q)); } catch (e) {} }

  // Construit le payload courant d'un widget (+ commentaire éventuel).
  function qratePayload(w, comment) {
    return {
      vote: w.getAttribute('data-vote') || '',
      quiz: w.getAttribute('data-quiz') || '',
      questionId: w.getAttribute('data-qid') || '',
      question: w.getAttribute('data-q') || '',
      titre: w.getAttribute('data-titre') || '',
      comment: comment || '',
      name: profName() || ''
    };
  }

  /* POST au Worker. cb(res) : res = { ok, id } si réussi, sinon null (→ file).
     Hors ligne : directement en file, sans attendre un échec réseau. Borné à
     10 s : sous terre, un réseau de mine SANS accès Internet laisse la requête
     pendue (parfois des minutes) — le pouce et « Envoyer » restaient alors
     bloqués sur « Envoi… » au lieu de passer en file. */
  function fbPost(payload, cb) {
    var endpoint = fbEndpoint(); if (!endpoint || !navigator.onLine) { cb(null); return; }
    var body = {}; for (var k in payload) if (payload.hasOwnProperty(k)) body[k] = payload[k];
    body.type = 'feedback';
    var done = false, ctl = window.AbortController ? new AbortController() : null;
    function fin(d) { if (done) return; done = true; clearTimeout(tmo); cb(d); }
    var tmo = setTimeout(function () { if (ctl) ctl.abort(); fin(null); }, 10000);
    var opt = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    if (ctl) opt.signal = ctl.signal;
    fetch(endpoint, opt)
      .then(function (r) { return r.json(); })
      .then(function (d) { fin(d && d.ok ? d : null); })
      ['catch'](function () { fin(null); });
  }

  // Met une évaluation en file (fusion par cid : jamais deux lignes pour la même).
  function fbEnqueue(w, payload) {
    var cid = w.getAttribute('data-cid');
    if (!cid) { cid = 'c' + Date.now().toString(36) + (fbSeq++); w.setAttribute('data-cid', cid); }
    var item = {}; for (var k in payload) if (payload.hasOwnProperty(k)) item[k] = payload[k];
    item.cid = cid;
    var rec = w.getAttribute('data-rec'); if (rec) item.id = rec;
    var q = fbGet(), at = -1;
    for (var i = 0; i < q.length; i++) { if (q[i].cid === cid) { at = i; break; } }
    if (at >= 0) {
      var prev = q[at];
      if ((!item.comment || item.comment === '') && prev.comment) item.comment = prev.comment;  // ne jamais perdre un commentaire
      if (!item.id && prev.id) item.id = prev.id;
      q[at] = item;
    } else q.push(item);
    if (q.length > 200) q = q.slice(q.length - 200);
    fbSet(q);
  }

  // Vide la file, un envoi à la fois (réessaie au prochain 'online' sinon).
  function fbFlush() {
    if (fbBusy || !fbEndpoint()) return;
    var q = fbGet(); if (!q.length) return;
    fbBusy = true;
    var it = q[0];
    fbPost(it, function (res) {
      fbBusy = false;
      if (res && res.ok) {
        var q2 = fbGet(), kept = [];
        for (var i = 0; i < q2.length; i++) { if (q2[i].cid !== it.cid) kept.push(q2[i]); }
        fbSet(kept);
        if (kept.length) setTimeout(fbFlush, 400);
      }
      // échec : on garde la file pour un prochain essai
    });
  }

  // Cœur d'envoi : crée l'enregistrement au 1er appel, le met à jour ensuite.
  // opts = { vote?, comment? (string), final? (bool) }
  function qrateCommit(w, opts) {
    var rec = w.getAttribute('data-rec');
    var vote = opts.vote || w.getAttribute('data-vote') || '';
    var hasComment = (opts.comment != null);
    var comment = hasComment ? opts.comment : '';

    if (rec) {                                   // ── mise à jour d'une ligne existante
      var upd = { id: rec, vote: vote };
      if (hasComment) upd.comment = comment;
      if (opts.final) qrateMsg(w, 'Envoi…');
      fbPost(upd, function (res) {
        if (res) { if (opts.final) qrateDone(w); else qrateMsg(w, ''); }
        else { fbEnqueue(w, upd); if (opts.final) qrateDone(w, true); else qrateMsg(w, ''); }
      });
      return;
    }
    if (w.getAttribute('data-sending') === '1') {  // ── création déjà en vol : on note l'intention
      w.setAttribute('data-next', JSON.stringify({ vote: vote, comment: hasComment ? comment : null, final: !!opts.final }));
      if (opts.final) qrateMsg(w, 'Envoi…');
      return;
    }
    var payload = qratePayload(w, comment);        // ── première fois : création
    payload.vote = vote;
    w.setAttribute('data-sending', '1');
    if (opts.final) qrateMsg(w, 'Envoi…');
    fbPost(payload, function (res) {
      w.removeAttribute('data-sending');
      var nx = w.getAttribute('data-next'); if (nx) w.removeAttribute('data-next');
      if (res && res.id) {
        w.setAttribute('data-rec', res.id);
        if (nx) { try { var o = JSON.parse(nx); qrateCommit(w, { vote: o.vote, comment: o.comment == null ? undefined : o.comment, final: o.final }); } catch (e) {} }
        else if (opts.final) qrateDone(w);
        else qrateMsg(w, '');
      } else {                                     // échec réseau → file d'attente
        var wasFinal = opts.final;
        if (nx) { try { var o2 = JSON.parse(nx); payload.vote = o2.vote || payload.vote; if (o2.comment != null) payload.comment = o2.comment; if (o2.final) wasFinal = true; } catch (e) {} }
        fbEnqueue(w, payload);
        if (wasFinal) qrateDone(w, true); else qrateMsg(w, '');
      }
    });
  }

  // Clic sur un pouce : sélectionne le vote, révèle le commentaire, enregistre.
  function qratePick(btn) {
    var w = btn.closest && btn.closest('.qrate'); if (!w || w.classList.contains('qrate-done')) return;
    var vote = btn.getAttribute('data-vote') === 'down' ? 'down' : 'up';
    [].forEach.call(w.querySelectorAll('.qrate-btn'), function (b) {
      var on = b === btn; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    w.setAttribute('data-vote', vote);
    var more = w.querySelector('.qrate-more'); if (more) more.hidden = false;
    qrateCommit(w, { vote: vote });               // enregistre / met à jour le vote tout de suite
  }

  // Clic sur « Envoyer » : ajoute / met à jour le commentaire.
  function qrateSend(sendBtn) {
    var w = sendBtn.closest && sendBtn.closest('.qrate'); if (!w || w.classList.contains('qrate-done')) return;
    if (!w.getAttribute('data-vote')) { qrateMsg(w, 'Choisis d’abord un pouce.'); return; }
    var txt = w.querySelector('.qrate-txt');
    var comment = txt ? txt.value.replace(/\s+$/, '').slice(0, 2000) : '';
    qrateCommit(w, { comment: comment, final: true });
  }

  // Un seul écouteur délégué (survit aux re-rendus des vues) + reprise hors-ligne.
  function initQuizFeedback() {
    document.addEventListener('click', function (e) {
      var pick = e.target.closest && e.target.closest('.qrate-btn');
      if (pick) { qratePick(pick); return; }
      var send = e.target.closest && e.target.closest('.qrate-send');
      if (send) { qrateSend(send); return; }
    });
    window.addEventListener('online', fbFlush);
    // Retour au premier plan : dans le WebView Android, l'événement 'online'
    // émis pendant que l'app était gelée est PERDU — même rattrapage que pour
    // les attestations, sinon un retour de quiz peut attendre des jours.
    document.addEventListener('visibilitychange', function () { if (!document.hidden) fbFlush(); });
    fbFlush();
  }

  function initProcQuiz(id) {
    var list = (window.QUIZ_PROC && window.QUIZ_PROC[id]) || [];
    var box = document.querySelector('.pquiz[data-proc="' + id + '"]');
    if (!list.length || !box) return;
    // Chrono du quiz : court tant que le panneau du quiz est ouvert (et l'app visible).
    box.addEventListener('toggle', function () { ptQuizOpen(box.open); });
    if (box.open) ptQuizOpen(true);
    var resetBtn = box.querySelector('.pq-reset');
    var reviewBtn = box.querySelector('.pq-review');
    var scoreEl = box.querySelector('.pq-score');
    var progEl = box.querySelector('.pq-prog i');    // barre de progression (questions répondues)
    var midEl = box.querySelector('.pq-mid');        // message discret de mi-parcours
    var sumEl = box.querySelector('.pq-summary');    // résumé de fin de quiz
    var fails = pqGetFails(id).filter(function (i) { return i < list.length; });
    var reviewMode = false;
    var midShown = false;                            // le message de mi-parcours n'apparaît qu'UNE fois par tentative
    // Meilleurs scores AVANT la tentative en cours (pour la ligne de
    // comparaison factuelle du résumé de fin) ; rafraîchis à chaque « Recommencer ».
    var prevBest = pqGetBest(id);
    var prevPts = pqGetBestPts(id);

    // Message de fin selon le taux de bonnes réponses (en %, pas en points).
    function pqEndMsg(pct) {
      if (pct === 100) return 'Maîtrise complète de la procédure. Toutes les réponses sont bonnes.';
      if (pct >= 80) return 'Bonne maîtrise de la procédure. Quelques éléments restent à revoir — consulte les références sous les questions manquées.';
      if (pct >= 50) return 'Compréhension partielle. Prends le temps de revoir les questions manquées avant d\'attester ta lecture.';
      return 'Plusieurs notions restent à consolider. Relis la procédure, puis refais le quiz avant de continuer.';
    }
    // Ligne de comparaison avec le meilleur score antérieur — factuelle, en
    // points (repli sur les bonnes réponses si aucun record en points n'existe).
    function pqCompareLine(pts, maxPts, correct, n) {
      if (prevPts && prevPts.max === maxPts) {
        var d = pts - prevPts.pts;
        if (d > 0) return 'Progression : +' + d + ' point' + (d > 1 ? 's' : '') + ' par rapport à ton meilleur résultat.';
        if (d === 0) return 'Résultat égal à ton meilleur score.';
        return 'Résultat sous ton meilleur score (' + prevPts.pts + ' pt' + (prevPts.pts > 1 ? 's' : '') + ') — tu peux réessayer.';
      }
      if (prevBest && prevBest.n === n) {
        var ds = correct - prevBest.s;
        if (ds > 0) return 'Progression : +' + ds + ' bonne' + (ds > 1 ? 's' : '') + ' réponse' + (ds > 1 ? 's' : '') + ' par rapport à ton meilleur résultat.';
        if (ds === 0) return 'Résultat égal à ton meilleur score.';
        return 'Résultat sous ton meilleur score (' + prevBest.s + '/' + prevBest.n + ') — tu peux réessayer.';
      }
      return '';
    }

    function updateScore() {
      var cards = box.querySelectorAll('.pq:not(.pq-hidden)');
      var n = cards.length, answered = 0, correct = 0, pts = 0, maxPts = 0;
      [].forEach.call(cards, function (c) {
        var q = list[parseInt(c.getAttribute('data-i'), 10)];
        var w = q ? pqPoints(q) : 1;
        maxPts += w;
        if (c.classList.contains('answered')) answered++;
        if (c.classList.contains('correct')) { correct++; pts += w; }
      });
      // Barre de progression : remplissage = part des questions répondues.
      if (progEl) progEl.style.width = (n ? Math.round(answered / n * 100) : 0) + '%';
      if (!answered) {
        scoreEl.textContent = ''; scoreEl.className = 'pq-score';
        if (midEl) { midEl.textContent = ''; midEl.classList.remove('on'); }
        if (sumEl) { sumEl.innerHTML = ''; sumEl.className = 'pq-summary'; }
        return;
      }
      scoreEl.textContent = correct + ' bonne' + (correct > 1 ? 's' : '') + ' / ' + answered + ' répondue' + (answered > 1 ? 's' : '') + ' (sur ' + n + ')' +
        ' · ' + pts + ' pt' + (pts > 1 ? 's' : '') + ' sur ' + maxPts + ' possibles';
      // Encouragement sobre, affiché UNE seule fois à mi-parcours (quiz complet seulement).
      if (midEl && !reviewMode && !midShown && n >= 4 && answered >= n / 2 && answered < n) {
        midShown = true;
        midEl.textContent = 'La moitié des questions est complétée — continue à ton rythme.';
        midEl.classList.add('on');
      }
      if (midEl && answered === n) { midEl.textContent = ''; midEl.classList.remove('on'); }
      if (answered === n) {
        scoreEl.className = 'pq-score ' + (correct === n ? 'perfect' : correct >= Math.ceil(n * 0.8) ? 'pass' : 'fail');
        if (!reviewMode) {                       // la note de passage porte sur le quiz COMPLET
          // Résumé de fin : niveau de maîtrise (en %) + comparaison factuelle
          // avec le meilleur score ANTÉRIEUR (capturé avant cette tentative).
          if (sumEl) {
            var pct = Math.round(correct / n * 100);
            var cmp = pqCompareLine(pts, maxPts, correct, n);
            sumEl.innerHTML = '<b>Quiz terminé : ' + correct + '/' + n + ' (' + pct + ' %) · ' +
              pts + ' pt' + (pts > 1 ? 's' : '') + ' sur ' + maxPts + '.</b> ' + pqEndMsg(pct) +
              (cmp ? '<span class="pq-sum-cmp">' + cmp + '</span>' : '');
            sumEl.className = 'pq-summary on ' + (pct >= 80 ? 's-ok' : pct >= 50 ? 's-mid' : 's-low');
          }
          pqSetBest(id, correct, n);
          pqSetBestPts(id, pts, maxPts);
          // Dernière tentative complète : c'est elle que porte l'attestation.
          try { localStorage.setItem(pkey('pq_last_' + id), JSON.stringify({ s: correct, n: n, pts: pts, max: maxPts, at: Date.now() })); } catch (e) {}
          var sb = box.querySelector('.pqs-b'); var nb = pqGetBest(id);
          if (sb && nb) sb.textContent = 'Meilleur : ' + nb.s + '/' + nb.n;
          updateAttestGate(id);
        }
      } else { scoreEl.className = 'pq-score'; }
    }
    function showExp(card, q) {
      var exp = card.querySelector('.pq-exp');
      exp.innerHTML = '<span class="pq-ref">Référence à la procédure</span>' + refsHTML(q.e);
      exp.classList.add('on');
    }
    function settle(card, good, msg) {
      var fb = card.querySelector('.pq-fb');
      fb.innerHTML = '<span class="pq-fi">' + (good ? ICON.check : ICON.close) + '</span>' +
        (msg || (good ? 'Bonne réponse' : 'Mauvaise réponse'));
      fb.className = 'pq-fb on ' + (good ? 'ok' : 'no');
      card.classList.add('answered', good ? 'correct' : 'incorrect');
      // carnet d'erreurs (mode révision) : une bonne réponse retire la question,
      // une mauvaise l'ajoute.
      var oi = parseInt(card.getAttribute('data-i'), 10);
      var at = fails.indexOf(oi);
      if (good && at >= 0) fails.splice(at, 1);
      else if (!good && at < 0) fails.push(oi);
      pqSetFails(id, fails);
      if (reviewBtn && !reviewMode) {
        reviewBtn.textContent = 'Réviser mes erreurs (' + fails.length + ')';
        reviewBtn.style.display = fails.length ? '' : 'none';
      }
      updateScore();
    }

    // Choix de réponse + vrai/faux : rétroaction dès qu'une option est cochée.
    // Sélecteurs d'association : activer « Valider » quand tout est choisi.
    box.addEventListener('change', function (e) {
      if (e.target && e.target.tagName === 'SELECT') {
        var ac = e.target.closest('.pq-assoc');
        if (ac && !ac.classList.contains('answered')) {
          var all = [].slice.call(ac.querySelectorAll('.pq-sel'));
          var chk = ac.querySelector('.pq-check');
          if (chk) chk.disabled = !all.every(function (s) { return s.value !== ''; });
        }
        return;
      }
      if (!e.target || e.target.type !== 'radio') return;
      var card = e.target.closest('.pq');
      if (!card || card.classList.contains('answered')) return;
      var q = list[parseInt(card.getAttribute('data-i'), 10)];
      var correct = (q.t === 'vf') ? (q.vrai ? 0 : 1) : q.a;
      var pick = parseInt(e.target.value, 10);
      var good = pick === correct;
      var optByVal = function (v) {
        var inp = card.querySelector('.pq-opts input[value="' + v + '"]');
        return inp && inp.closest('.pq-opt');
      };
      var g = optByVal(correct); if (g) g.classList.add('good');   // toujours montrer la bonne réponse
      if (!good) { var bd = optByVal(pick); if (bd) bd.classList.add('bad'); }
      [].forEach.call(card.querySelectorAll('input[type="radio"]'), function (r) { r.disabled = true; });
      showExp(card, q);
      settle(card, good);
    });

    box.addEventListener('click', function (e) {
      // bouton « Voir le détail / la photo » : replie/déplie le bloc d'aide
      var dBtn = e.target.closest && e.target.closest('.pq-detail-btn');
      if (dBtn) {
        var panel = dBtn.parentNode.querySelector('.pq-detail');
        var open = dBtn.getAttribute('aria-expanded') === 'true';
        dBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
        dBtn.classList.toggle('open', !open);
        if (panel) panel.hidden = open;
        return;
      }
      // remise en ordre : touche les étapes pour bâtir la séquence (1, 2, 3…)
      var step = e.target.closest && e.target.closest('.pq-step');
      if (step) {
        var sc = step.closest('.pq');
        if (sc.classList.contains('answered')) return;
        var steps = [].slice.call(sc.querySelectorAll('.pq-step'));
        if (step.classList.contains('picked')) {
          var removed = parseInt(step.getAttribute('data-pos'), 10);
          step.classList.remove('picked'); step.removeAttribute('data-pos');
          step.querySelector('.pq-num').textContent = '';
          steps.forEach(function (s) {                    // renumérote les suivantes
            var pos = parseInt(s.getAttribute('data-pos') || '-1', 10);
            if (pos > removed) { s.setAttribute('data-pos', String(pos - 1)); s.querySelector('.pq-num').textContent = String(pos); }
          });
        } else {
          var picked = steps.filter(function (s) { return s.classList.contains('picked'); }).length;
          step.classList.add('picked'); step.setAttribute('data-pos', String(picked));
          step.querySelector('.pq-num').textContent = String(picked + 1);
        }
        var done = steps.filter(function (s) { return s.classList.contains('picked'); }).length;
        var chk = sc.querySelector('.pq-check'); if (chk) chk.disabled = done !== steps.length;
        return;
      }
      var clearB = e.target.closest && e.target.closest('.pq-clear');
      if (clearB) {
        var cc = clearB.closest('.pq');
        if (cc.classList.contains('answered')) return;
        [].forEach.call(cc.querySelectorAll('.pq-step'), function (s) {
          s.classList.remove('picked'); s.removeAttribute('data-pos');
          s.querySelector('.pq-num').textContent = '';
        });
        var chk2 = cc.querySelector('.pq-check'); if (chk2) chk2.disabled = true;
        return;
      }
      var check = e.target.closest && e.target.closest('.pq-check');
      if (!check) return;
      var card = check.closest('.pq');
      if (!card || card.classList.contains('answered')) return;
      var q = list[parseInt(card.getAttribute('data-i'), 10)];

      if (card.classList.contains('pq-multi')) {
        var okSet = {}; (q.a || []).forEach(function (j) { okSet[j] = 1; });
        var good = true, wrong = 0, foundGood = 0, totalTrue = (q.a || []).length;
        [].forEach.call(card.querySelectorAll('input[type="checkbox"]'), function (b) {
          var j = parseInt(b.value, 10);
          var opt = b.closest('.pq-opt');
          b.disabled = true;
          if (okSet[j]) {
            if (b.checked) { opt.classList.add('good'); foundGood++; }
            else { opt.classList.add('missed'); good = false; }
          } else if (b.checked) { opt.classList.add('bad'); wrong++; good = false; }
        });
        check.disabled = true;
        showExp(card, q);
        settle(card, good, good
          ? 'Bonne réponse — toutes les affirmations vraies trouvées'
          : foundGood + ' vraie' + (foundGood > 1 ? 's' : '') + ' sur ' + totalTrue + ' trouvée' + (foundGood > 1 ? 's' : '') +
            (wrong ? ' · ' + wrong + ' fausse' + (wrong > 1 ? 's' : '') + ' cochée' + (wrong > 1 ? 's' : '') : ''));
      } else if (card.classList.contains('pq-assoc')) {
        var right = 0, allGoodA = true;
        [].forEach.call(card.querySelectorAll('.pq-pair'), function (row) {
          var k = parseInt(row.getAttribute('data-k'), 10);
          var sel = row.querySelector('.pq-sel');
          var v = parseInt(sel.value, 10);
          sel.disabled = true;
          if (v === k) { row.classList.add('good'); right++; }
          else {
            row.classList.add('bad'); allGoodA = false;
            row.querySelector('.pq-cor').textContent = '→ ' + q.pairs[k].r;
          }
        });
        check.disabled = true;
        showExp(card, q);
        settle(card, allGoodA, allGoodA
          ? 'Bonne réponse — toutes les associations sont exactes'
          : right + '/' + q.pairs.length + ' association' + (right > 1 ? 's' : '') + ' exacte' + (right > 1 ? 's' : ''));
      } else if (card.classList.contains('pq-ordre')) {
        var allGood = true;
        [].forEach.call(card.querySelectorAll('.pq-step'), function (s) {
          var k = parseInt(s.getAttribute('data-k'), 10);      // bonne position (0-based)
          var pos = parseInt(s.getAttribute('data-pos'), 10);  // position choisie
          if (pos === k) { s.classList.add('good'); }
          else { s.classList.add('bad'); allGood = false;
                 s.querySelector('.pq-num').textContent = (pos + 1) + ' → ' + (k + 1); }
          s.disabled = true;
        });
        check.disabled = true;
        var clr = card.querySelector('.pq-clear'); if (clr) clr.disabled = true;
        var exp = card.querySelector('.pq-exp');
        exp.innerHTML = '<span class="pq-ref">Ordre correct selon la procédure</span>' +
          '<ol class="pq-ol">' + q.o.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
          (q.e ? '<span class="pq-ref">Référence à la procédure</span>' + refsHTML(q.e) : '');
        exp.classList.add('on');
        settle(card, allGood, allGood ? 'Bon ordre'
          : 'Ordre incorrect — sur chaque étape en rouge : votre position → la bonne position');
      }
    });

    function resetAll() {
      [].forEach.call(box.querySelectorAll('.pq'), function (c) { c.classList.remove('answered', 'correct', 'incorrect'); });
      [].forEach.call(box.querySelectorAll('.pq input'), function (r) { r.checked = false; r.disabled = false; });
      [].forEach.call(box.querySelectorAll('.pq-opt'), function (o) { o.classList.remove('good', 'bad', 'missed'); });
      [].forEach.call(box.querySelectorAll('.pq-step'), function (s) {
        s.classList.remove('picked', 'good', 'bad'); s.removeAttribute('data-pos'); s.disabled = false;
        var nEl = s.querySelector('.pq-num'); if (nEl) nEl.textContent = '';
      });
      [].forEach.call(box.querySelectorAll('.pq-pair'), function (row) {
        row.classList.remove('good', 'bad');
        var sel = row.querySelector('.pq-sel'); sel.value = ''; sel.disabled = false;
        row.querySelector('.pq-cor').textContent = '';
      });
      [].forEach.call(box.querySelectorAll('.pq-check'), function (b) { b.disabled = !!(b.closest('.pq-ordre') || b.closest('.pq-assoc')); });
      [].forEach.call(box.querySelectorAll('.pq-clear'), function (b) { b.disabled = false; });
      [].forEach.call(box.querySelectorAll('.pq-fb'), function (f) { f.className = 'pq-fb'; f.innerHTML = ''; });
      [].forEach.call(box.querySelectorAll('.pq-exp'), function (ex) { ex.classList.remove('on'); ex.innerHTML = ''; });
      scoreEl.textContent = ''; scoreEl.className = 'pq-score';
      if (progEl) progEl.style.width = '0%';
      if (midEl) { midEl.textContent = ''; midEl.classList.remove('on'); }
      if (sumEl) { sumEl.innerHTML = ''; sumEl.className = 'pq-summary'; }
      midShown = false;
      // Nouvelle tentative : les records à battre incluent la tentative qui vient de se terminer.
      prevBest = pqGetBest(id);
      prevPts = pqGetBestPts(id);
    }
    resetBtn.onclick = resetAll;

    // Mode révision : ne montrer que les questions ratées lors des passages
    // précédents ; « Revoir tout le quiz » restaure la liste complète.
    if (reviewBtn) reviewBtn.onclick = function () {
      reviewMode = !reviewMode && fails.length > 0;
      resetAll();
      var failSet = {};
      fails.forEach(function (i) { failSet[i] = 1; });
      [].forEach.call(box.querySelectorAll('.pq'), function (c) {
        var oi = parseInt(c.getAttribute('data-i'), 10);
        c.classList.toggle('pq-hidden', reviewMode && !failSet[oi]);
      });
      reviewBtn.textContent = reviewMode ? 'Revoir tout le quiz' : 'Réviser mes erreurs (' + fails.length + ')';
      reviewBtn.style.display = (reviewMode || fails.length) ? '' : 'none';
    };
  }

  /* ---------- vues plein écran et bouton RETOUR du téléphone ----------
     Le document plein écran (#docfs) et les autres vues plein écran
     sont posés sur <body>, par-dessus la page : changer de page ne les ferme
     pas. Le bouton RETOUR du téléphone (dans l'APK aussi : il appelle
     history.back()) reculait donc d'une page SOUS l'image restée affichée.
     À l'ouverture, on ajoute une entrée d'historique à la MÊME adresse
     (pushState : ni hashchange ni nouveau rendu) ; RETOUR la consomme et
     ferme la vue, la fiche reste où elle était. Fermer autrement (✕, Échap,
     toucher le fond) retire nous-mêmes cette entrée : le RETOUR suivant
     ramène bien à la page précédente, sans appui « à vide ». */
  var fsvEl = null, fsvSeq = 0;
  // Masque une vue (sans toucher à l'historique), libère ses images et le
  // signale ('fsvhide') — le chrono de lecture du document s'y arrête.
  function fsvHide(el) {
    var was = el.classList.contains('on');
    el.classList.remove('on');
    var im = el.querySelector('.lb-img'); if (im) im.src = '';
    var pg = el.querySelector('.docfs-pages'); if (pg) pg.innerHTML = '';
    if (was) { try { el.dispatchEvent(new Event('fsvhide')); } catch (e) {} }
  }
  function fsvShow(el) {
    el.classList.add('on');
    if (fsvEl) { if (fsvEl !== el) fsvHide(fsvEl); fsvEl = el; return; }   // entrée déjà posée
    fsvEl = el;
    try { history.pushState({ mriFs: ++fsvSeq }, ''); } catch (e) {}
  }
  // ✕, Échap, fond : on masque, puis on retire NOTRE entrée si elle est
  // encore au sommet (son popstate ne trouvera alors plus rien à fermer).
  function fsvClose(el) {
    fsvHide(el);
    if (fsvEl !== el) return;
    fsvEl = null;
    try { if (history.state && history.state.mriFs === fsvSeq) history.back(); } catch (e) {}
  }
  // RETOUR (popstate) ou changement de page : l'entrée est déjà consommée,
  // on masque seulement.
  function fsvDrop() { var el = fsvEl; fsvEl = null; if (el) fsvHide(el); }
  /* Arrivé sur une de NOS entrées sans vue ouverte (lien suivi alors qu'une
     vue était affichée — même fiche, ou retour vers l'entrée restée entre
     deux pages) : on la saute, sinon le RETOUR suivant ne ferait rien. Pas
     dans hashchange : popstate et hashchange arrivent pour le même passage,
     le saut serait fait deux fois. */
  window.addEventListener('popstate', function () {
    fsvDrop();
    try { if (history.state && history.state.mriFs) history.back(); } catch (e) {}
  });
  window.addEventListener('hashchange', fsvDrop);
  // Page rechargée (ou restaurée par Android) pendant qu'une vue était
  // ouverte : l'entrée est restée, pas la vue. On revient sur l'entrée de la
  // page, sinon le premier RETOUR ne ferait rien de visible.
  try { if (history.state && history.state.mriFs) history.back(); } catch (e) {}

  /* ---------- document officiel : lecture en plein écran ----------
     Ouverte en touchant l'aperçu (première page) de la fiche : toutes les
     pages du document, à pleine largeur, avec barre de titre et « Fermer ».
     Mêmes URLs versionnées (?r=) que la fiche → fonctionne hors-ligne. */
  function initDocViewer() {
    var btns = document.querySelectorAll('.pv-thumb');
    if (!btns.length) return;
    var fs = document.getElementById('docfs');
    if (!fs) {
      fs = document.createElement('div');
      fs.id = 'docfs';
      fs.className = 'docfs';
      fs.innerHTML =
        '<div class="docfs-bar"><b class="docfs-t"></b><span class="docfs-n"></span>' +
          '<button class="docfs-close" type="button">' + ICON.close + ' Fermer</button>' +
          // Temps de lecture : dans la barre, jamais sur les pages.
          '<div class="docfs-rt" aria-live="off">' +
            '<span class="docfs-rt-i">' + ICON.clock + ' Temps de lecture <b class="rt-live" data-fmt="clock">0:00</b></span>' +
            '<span class="docfs-rt-i docfs-rt-est">Estimé <b class="docfs-est"></b></span>' +
            // Barre de progression : temps mesuré sur temps estimé (verte une fois l'estimé atteint).
            '<div class="rt-prog" data-pid="" data-est="0" role="progressbar" aria-label="Progression de la lecture" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>' +
          '</div></div>' +
        '<div class="docfs-pages"></div>';
      document.body.appendChild(fs);
      fs.querySelector('.docfs-close').onclick = function () { fsvClose(fs); };   // libère aussi les images
      // Lecteur refermé (Fermer, RETOUR, changement de page) : chrono en pause.
      fs.addEventListener('fsvhide', function () { PT.docFs = false; ptDocSync(); });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && fs.classList.contains('on')) fs.querySelector('.docfs-close').click();
      });
    }
    [].forEach.call(btns, function (b) {
      b.onclick = function () {
        var key = b.getAttribute('data-doc'), label = b.getAttribute('data-label') || '';
        var pages = (window.PAGES && window.PAGES[key]) || [];
        if (!pages.length) return;
        fs.querySelector('.docfs-t').textContent = label;
        fs.querySelector('.docfs-n').textContent = pages.length + ' page' + (pages.length > 1 ? 's' : '');
        var box = fs.querySelector('.docfs-pages');
        box.innerHTML = pages.map(function (src, i) {
          return '<img src="' + esc(withRev(src, key)) + '" alt="' + esc(label) + ' — page ' + (i + 1) + '" loading="lazy">';
        }).join('');
        box.scrollTop = 0;
        // Le chrono cumule les documents de la fiche : l'estimé aussi.
        var estSec = PT.pid && rtDocKeys(PT.pid).indexOf(key) >= 0 ? rtEstimateFiche(PT.pid) : rtEstimateDoc(key);
        var est = rtFmtEst(estSec);
        fs.querySelector('.docfs-est').textContent = est;
        fs.querySelector('.docfs-rt-est').style.display = est ? '' : 'none';
        fs.querySelector('.rt-live').setAttribute('data-pid', PT.pid || '');
        var prog = fs.querySelector('.rt-prog');
        prog.setAttribute('data-pid', PT.pid || ''); prog.setAttribute('data-est', estSec);
        rtProgPaint(prog, PT.doc ? PT.doc.ms() : 0, estSec);
        var rt = fs.querySelector('.docfs-rt');      // petit signal à l'ouverture
        rt.classList.remove('flash'); void rt.offsetWidth; rt.classList.add('flash');
        fsvShow(fs);
        PT.docFs = true; ptDocSync();                // le chrono part à l'OUVERTURE du PDF
      };
    });
  }

  /* « Feuilleter le document ici » (pages dans la fiche) : le chrono du
     document tourne tant que les pages occupent le MILIEU de l'écran (bande
     centrale de 30 %). Ouvert puis laissé là en descendant au quiz, il
     s'arrête. Sans IntersectionObserver : ouvert = en lecture. */
  var rtIO = null, rtSeen = [];
  function initDocInlineWatch() {
    if (rtIO) { rtIO.disconnect(); rtIO = null; }
    rtSeen = []; PT.docInline = false; ptDocSync();
    var dets = document.querySelectorAll('#view details.pdfview');
    if (!dets.length) return;
    function upd() { PT.docInline = rtSeen.length > 0; ptDocSync(); }
    if (window.IntersectionObserver) {
      var io = rtIO = new IntersectionObserver(function (entries) {
        if (io !== rtIO) return;                 // fiche déjà quittée
        entries.forEach(function (e) {
          var i = rtSeen.indexOf(e.target);
          if (e.isIntersecting && i < 0) rtSeen.push(e.target);
          else if (!e.isIntersecting && i >= 0) rtSeen.splice(i, 1);
        });
        upd();
      }, { rootMargin: '-35% 0px -35% 0px' });
    }
    [].forEach.call(dets, function (d) {
      var body = d.querySelector('.pdfpages, iframe'); if (!body) return;
      d.addEventListener('toggle', function () {
        if (!rtIO) {
          rtSeen = [].filter.call(dets, function (x) { return x.open; }); upd(); return;
        }
        if (d.open) rtIO.observe(body);
        else { rtIO.unobserve(body); var i = rtSeen.indexOf(body); if (i >= 0) rtSeen.splice(i, 1); upd(); }
      });
    });
  }

  /* ---------- liste de vérification (checklist) ---------- */
  function ckGet(id) { try { return JSON.parse(localStorage.getItem(pkey('ck_' + id)) || '[]'); } catch (e) { return []; } }
  function ckSet(id, a) { try { localStorage.setItem(pkey('ck_' + id), JSON.stringify(a)); } catch (e) {} }
  function ckUpdate(box) {
    var cbs = box.querySelectorAll('input[type=checkbox]');
    var n = cbs.length, c = [].filter.call(cbs, function (x) { return x.checked; }).length;
    box.querySelector('.ckbar i').style.width = (n ? Math.round(c / n * 100) : 0) + '%';
    box.querySelector('.ckcount').textContent = c + ' / ' + n + ' vérifié' + (c > 1 ? 's' : '');
    box.classList.toggle('done', n > 0 && c === n);
  }
  function initChecklistState() {
    var box = document.querySelector('.checklist'); if (!box) return;
    var done = ckGet(box.getAttribute('data-proc'));
    [].forEach.call(box.querySelectorAll('input[type=checkbox]'), function (cb) {
      cb.checked = done.indexOf(parseInt(cb.getAttribute('data-i'), 10)) >= 0;
    });
    ckUpdate(box);
  }
  function initChecklistEvents() {
    document.addEventListener('change', function (e) {
      var box = e.target.closest ? e.target.closest('.checklist') : null;
      if (!box || e.target.type !== 'checkbox') return;
      var checked = [].filter.call(box.querySelectorAll('input[type=checkbox]'), function (x) { return x.checked; })
        .map(function (x) { return parseInt(x.getAttribute('data-i'), 10); });
      ckSet(box.getAttribute('data-proc'), checked); ckUpdate(box);
    });
    document.addEventListener('click', function (e) {
      if (!e.target.classList || !e.target.classList.contains('ckreset')) return;
      var box = e.target.closest('.checklist'); if (!box) return;
      [].forEach.call(box.querySelectorAll('input[type=checkbox]'), function (cb) { cb.checked = false; });
      ckSet(box.getAttribute('data-proc'), []); ckUpdate(box);
    });
  }
  /* Référence(s) à la procédure : s'il y a PLUSIEURS citations « … » (questions
     à plusieurs réponses, remises en ordre…), chacune va sur sa propre ligne à
     puce — au lieu d'un bloc de texte où l'on se perd. Les commentaires entre
     les citations restent attachés à la citation qu'ils suivent. */
  function refsHTML(e) {
    var txt = String(e || '');
    var quotes = txt.match(/«[^»]*»/g) || [];
    if (quotes.length < 2) return esc(txt);
    var first = txt.indexOf(quotes[0]);
    var prefix = txt.slice(0, first).replace(/[\s:;…]+$/, '').trim();
    var out = prefix ? '<span class="pq-refpre">' + esc(prefix) + '</span>' : '';
    out += '<ul class="pq-refs">';
    var pos = first;
    quotes.forEach(function (q, i) {
      var at = txt.indexOf(q, pos);
      pos = at + q.length;
      var nextAt = (i + 1 < quotes.length) ? txt.indexOf(quotes[i + 1], pos) : txt.length;
      var between = txt.slice(pos, nextAt).replace(/^[\s;:…]+|[\s;:…]+$/g, '').trim();
      out += '<li>' + esc(q) + (between ? ' <span class="pq-refnote">' + esc(between) + '</span>' : '') + '</li>';
      pos = nextAt;
    });
    return out + '</ul>';
  }

  /* (Vue « Code de sécurité » retirée du site — données conservées dans
     code-securite-data.js, non chargé ; historique complet dans git.) */
  /* ---------- quiz éclair sécurité ---------- */
  var quizSt = null;
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  var QTYPE_LBL = { vf: 'Vrai ou faux', multi: 'Plusieurs réponses', ordre: 'Remettre en ordre',
    trou: 'Texte à trous', erreur: 'Chasse à l\'erreur' };
  /* Pool du quiz éclair : les questions du pool historique (window.QUIZ) + les
     questions typées des fiches (vrai/faux, texte à trous, chasse à l'erreur,
     plusieurs réponses, remise en ordre) adaptées avec leur procédure source.
     Les associations restent sur les fiches. */
  function quizPool() {
    var pool = (window.QUIZ || []).slice();
    var QP = window.QUIZ_PROC || {};
    var byId = {};
    DATA.forEach(function (p) { byId[p.id] = p; });
    Object.keys(QP).forEach(function (pid) {
      var p = byId[pid]; if (!p) return;
      if (p.famille === 'english') return;   // quiz global en français — les questions anglaises restent sur leurs fiches
      QP[pid].forEach(function (q) {
        if (!q.t || q.t === 'assoc') return;
        var item = { type: q.t, question: q.q, explication: q.e, sourceId: pid,
          code: p.code || '', titre: p.titre, categorie: p.categorie,
          img: q.img, detail: q.detail, imgEssentiel: q.imgEssentiel };
        if (q.t === 'vf') { item.options = ['Vrai', 'Faux']; item.answer = q.vrai ? 0 : 1; }
        else if (q.t === 'multi') { item.options = q.o; item.answers = q.a; }
        else if (q.t === 'ordre') { item.steps = q.o; }
        else { item.options = q.o; item.answer = q.a; }   // trou / erreur
        pool.push(item);
      });
    });
    return pool;
  }

  function renderQuiz(view) {
    var POOL = quizPool();
    if (!POOL.length) { view.innerHTML = '<div class="wrap"><div class="empty">Le quiz n\'est pas encore disponible.</div></div>'; return; }
    quizSt = null;
    var cats = {}; POOL.forEach(function (q) { cats[q.categorie] = (cats[q.categorie] || 0) + 1; });
    var catOpts = '<option value="">Toutes les catégories</option>' + Object.keys(cats).sort().map(function (c) {
      return '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>'; }).join('');
    view.innerHTML = '<section class="quizhero"><div class="wrap">' +
      '<span class="eyebrow">Auto-vérification · pas une formation</span>' +
      '<h1>Quiz éclair <span class="hl">sécurité</span></h1>' +
      '<p class="lead">Questions tirées au hasard des procédures : consignes, distances, interdictions. ' + POOL.length + ' questions au total (choix de réponse, vrai ou faux, textes à trous, remises en ordre…).</p>' +
      '<div class="quizstart">' +
        '<label class="qsf"><span>Nombre de questions</span><select class="f" id="qN"><option>5</option><option selected>10</option><option>15</option><option value="999">Toutes</option></select></label>' +
        '<label class="qsf"><span>Catégorie</span><select class="f" id="qCat">' + catOpts + '</select></label>' +
        '<button class="btn" id="qStart">Démarrer le quiz</button>' +
      '</div>' +
      '<div class="chips qcatchips" id="qCatChips">' +
        '<button type="button" class="chip on" data-qcat="">Toutes</button>' +
        Object.keys(cats).sort().map(function (c) {
          return '<button type="button" class="chip" data-qcat="' + esc(c) + '">' + esc(c) + ' <span class="ct">' + cats[c] + '</span></button>';
        }).join('') +
      '</div>' +
    '</div></section>';
    // les puces règlent la catégorie (plus faciles à toucher que le menu)
    $('#qCatChips').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.chip'); if (!b) return;
      $('#qCat').value = b.getAttribute('data-qcat') || '';
      [].forEach.call(document.querySelectorAll('#qCatChips .chip'), function (c) { c.classList.remove('on'); });
      b.classList.add('on');
    });
    $('#qStart').onclick = function () {
      var n = parseInt($('#qN').value, 10), cat = $('#qCat').value;
      var pool = POOL.filter(function (q) { return !cat || q.categorie === cat; });
      pool = shuffle(pool).slice(0, Math.min(n, pool.length));
      quizSt = { pool: pool, idx: 0, score: 0, answered: false };
      renderQ(view);
    };
  }
  function renderQ(view) {
    var s = quizSt, q = s.pool[s.idx];
    var body, hint = '';
    if (q.type === 'multi') {
      body = '<div class="qopts">' + shuffle(q.options.map(function (_, i) { return i; })).map(function (i) {
        return '<button class="qopt qsel" data-i="' + i + '">' + esc(q.options[i]) + '</button>'; }).join('') + '</div>';
      hint = 'Sélectionne TOUTES les affirmations vraies, puis valide.';
    } else if (q.type === 'ordre') {
      var ord = shuffle(q.steps.map(function (_, i) { return i; }));
      if (ord.every(function (v, j) { return v === j; })) ord.push(ord.shift());
      body = '<div class="pq-steps qsteps">' + ord.map(function (k) {
        return '<button type="button" class="pq-step" data-k="' + k + '"><span class="pq-num"></span><span class="pq-txt">' + esc(q.steps[k]) + '</span></button>';
      }).join('') + '</div>';
      hint = 'Touche les étapes dans l\'ordre d\'exécution (1, 2, 3…), puis valide.';
    } else {
      body = '<div class="qopts">' + shuffle(q.options.map(function (_, i) { return i; })).map(function (i) {
        return '<button class="qopt" data-i="' + i + '">' + esc(q.options[i]) + '</button>'; }).join('') + '</div>';
    }
    var needV = (q.type === 'multi' || q.type === 'ordre');
    view.innerHTML = '<div class="wrap quizwrap">' +
      '<div class="qtop"><a class="back" href="#/quiz">' + ICON.back + ' Quitter</a>' +
        '<span class="qscore" aria-live="polite">Score\u00a0: ' + s.score + '</span></div>' +
      '<div class="qbar"><i style="width:' + Math.round(s.idx / s.pool.length * 100) + '%"></i></div>' +
      '<div class="qcard"><div class="qtag">' + esc(q.code || q.categorie) +
        (q.type && QTYPE_LBL[q.type] ? ' · ' + QTYPE_LBL[q.type] : '') +
        ' · Question ' + (s.idx + 1) + '/' + s.pool.length + '</div>' +
        '<h2 class="qq">' + esc(q.question) + '</h2>' +
        pqDetailHTML(q, { proc: q.sourceId }) +
        (hint ? '<p class="qhint">' + hint + '</p>' : '') +
        body +
        (needV ? '<div class="qvald"><button class="btn" id="qValider"' + (q.type === 'ordre' ? ' disabled' : '') + '>Valider</button></div>' : '') +
        '<div class="qfb" id="qfb" role="status" aria-live="polite"></div>' +
      '</div></div>';

    // bouton « Voir le détail / la photo » (si la question en a un)
    var qDBtn = view.querySelector('.pq-detail-btn');
    if (qDBtn) qDBtn.onclick = function () {
      var panel = qDBtn.parentNode.querySelector('.pq-detail');
      var open = qDBtn.getAttribute('aria-expanded') === 'true';
      qDBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
      qDBtn.classList.toggle('open', !open);
      if (panel) panel.hidden = open;
    };

    if (q.type === 'multi') {
      [].forEach.call(document.querySelectorAll('.qsel'), function (b) {
        b.onclick = function () { if (!s.answered) b.classList.toggle('sel'); };
      });
      $('#qValider').onclick = function () {
        if (s.answered) return; s.answered = true;
        var okSet = {}; q.answers.forEach(function (i) { okSet[i] = 1; });
        var good = true;
        [].forEach.call(document.querySelectorAll('.qsel'), function (b) {
          var i = parseInt(b.getAttribute('data-i'), 10), sel = b.classList.contains('sel');
          b.classList.add('locked');
          if (okSet[i]) { b.classList.add(sel ? 'ok' : 'missed'); if (!sel) good = false; }
          else if (sel) { b.classList.add('bad'); good = false; }
        });
        $('#qValider').disabled = true;
        qFeedback(view, q, good);
      };
    } else if (q.type === 'ordre') {
      [].forEach.call(document.querySelectorAll('.qsteps .pq-step'), function (st) {
        st.onclick = function () {
          if (s.answered) return;
          var steps = [].slice.call(document.querySelectorAll('.qsteps .pq-step'));
          if (st.classList.contains('picked')) {
            var removed = parseInt(st.getAttribute('data-pos'), 10);
            st.classList.remove('picked'); st.removeAttribute('data-pos');
            st.querySelector('.pq-num').textContent = '';
            steps.forEach(function (x) {
              var pos = parseInt(x.getAttribute('data-pos') || '-1', 10);
              if (pos > removed) { x.setAttribute('data-pos', String(pos - 1)); x.querySelector('.pq-num').textContent = String(pos); }
            });
          } else {
            var picked = steps.filter(function (x) { return x.classList.contains('picked'); }).length;
            st.classList.add('picked'); st.setAttribute('data-pos', String(picked));
            st.querySelector('.pq-num').textContent = String(picked + 1);
          }
          var done = steps.filter(function (x) { return x.classList.contains('picked'); }).length;
          $('#qValider').disabled = done !== steps.length;
        };
      });
      $('#qValider').onclick = function () {
        if (s.answered || $('#qValider').disabled) return; s.answered = true;
        var good = true;
        [].forEach.call(document.querySelectorAll('.qsteps .pq-step'), function (st) {
          var k = parseInt(st.getAttribute('data-k'), 10), pos = parseInt(st.getAttribute('data-pos'), 10);
          if (pos === k) st.classList.add('good');
          else { st.classList.add('bad'); good = false; st.querySelector('.pq-num').textContent = (pos + 1) + ' → ' + (k + 1); }
          st.disabled = true;
        });
        $('#qValider').disabled = true;
        qFeedback(view, q, good);
      };
    } else {
      [].forEach.call(document.querySelectorAll('.qopt'), function (b) {
        b.onclick = function () { pick(view, parseInt(b.getAttribute('data-i'), 10)); };
      });
    }
  }
  function pick(view, i) {
    var s = quizSt; if (s.answered) return; s.answered = true;
    var q = s.pool[s.idx], correct = q.answer;
    [].forEach.call(document.querySelectorAll('.qopt'), function (b) {
      b.classList.add('locked');
      var bi = parseInt(b.getAttribute('data-i'), 10);
      if (bi === correct) b.classList.add('ok'); else if (bi === i) b.classList.add('bad');
    });
    qFeedback(view, q, i === correct);
  }
  function qFeedback(view, q, good) {
    var s = quizSt;
    if (good) s.score++;
    var qsc = document.querySelector('.qscore'); if (qsc) qsc.textContent = 'Score\u00a0: ' + s.score;
    var src = q.sourceId ? '<div class="qsrc">Source : <a href="#/p/' + esc(q.sourceId) + '">' + esc(q.code || q.titre) + '</a></div>' : '';
    $('#qfb').innerHTML = '<div class="qexp ' + (good ? 'good' : 'wrong') + '">' +
      '<b>' + (good ? '✓ Bonne réponse' : '✗ Mauvaise réponse') + '</b>' +
      '<p>' + refsHTML(q.explication) + '</p>' + src +
      qrateHTML({ qid: q.id || '', quiz: 'Quiz éclair', titre: q.titre || q.code || '', question: q.question }) +
      '<button class="btn" id="qNext">' + (s.idx + 1 < s.pool.length ? 'Question suivante' : 'Voir le résultat') + '</button></div>';
    $('#qNext').onclick = function () { s.idx++; s.answered = false; if (s.idx >= s.pool.length) renderResult(view); else renderQ(view); };
  }
  function renderResult(view) {
    var s = quizSt, pct = Math.round(s.score / s.pool.length * 100);
    var msg = pct >= 80 ? 'Très bon résultat.' : pct >= 60 ? 'Bien. Quelques consignes sont à revoir.' : 'À retravailler. Relis les fiches, puis réessaie.';
    view.innerHTML = '<div class="wrap quizwrap"><div class="qresult">' +
      '<div class="qring" style="--p:' + pct + '"><span>' + pct + '%</span></div>' +
      '<h2>' + s.score + ' / ' + s.pool.length + '</h2><p class="lead">' + esc(msg) + '</p>' +
      '<div class="qacts"><button class="btn" id="qAgain">Recommencer</button>' +
        '<a class="btn ghost" href="#/procedures">Procédures de forage ITH / CUBEX</a></div></div></div>';
    $('#qAgain').onclick = function () { renderQuiz(view); };
  }

  /* ---------- vue : ajouter une vidéo / un audio (#/medias[/<fiche>]) ----------
     Pour les GESTIONNAIRES. Le site étant statique, l'envoi passe par GitHub,
     avec un jeton personnel enregistré sur CET appareil seulement :
       1. le fichier est découpé en morceaux de 8 Mo envoyés un à un à l'API
          GitHub (un morceau raté est réessayé, pas tout le fichier) ;
       2. un commit les dépose sur la branche « media-incoming » avec la fiche
          choisie (incoming/<envoi>/meta.json) ;
       3. le workflow « Médias ajoutés depuis l'app » (media-ingest.yml) les
          recolle, compresse pour le web, ajoute le média à la fiche
          (medias.js) et republie le site — quelques minutes ;
       4. cette page relit .github/media/log.json pour annoncer le résultat.
     Retirer un média suit le même chemin (envoi sans fichier, action delete). */
  var GH_REPO = 'Frankyray21/Procedures-Forage-MRI', GH_TOK_KEY = 'gh_media_token', MJ_KEY = 'media_jobs';
  var MEDIA_CHUNK = 8 * 1024 * 1024, MEDIA_MAX = 1024 * 1024 * 1024;
  function ghTok() { try { return localStorage.getItem(GH_TOK_KEY) || ''; } catch (e) { return ''; } }
  function gh(method, p, body) {
    var hd = { 'Authorization': 'Bearer ' + ghTok(), 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (body) hd['Content-Type'] = 'application/json';
    return fetch('https://api.github.com/repos/' + GH_REPO + p, { method: method, headers: hd, cache: 'no-store',
      body: body ? JSON.stringify(body) : undefined }).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
        if (!r.ok) { var er = new Error((j && j.message) || ('HTTP ' + r.status)); er.status = r.status; throw er; }
        return j;
      });
    });
  }
  function ghErrTxt(e) {
    if (e && e.status === 401) return 'Jeton GitHub refusé (expiré ou mal copié). Enregistre un nouveau jeton.';
    if (e && (e.status === 403 || e.status === 404)) return 'Ce jeton n\'a pas le droit d\'écrire dans le dépôt (permission « Contents : Read and write » sur Procedures-Forage-MRI).';
    if (!navigator.onLine) return 'Pas de connexion Internet.';
    return 'Erreur GitHub : ' + ((e && e.message) || 'inconnue') + '.';
  }
  function mjGet() { try { var v = JSON.parse(localStorage.getItem(MJ_KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function mjSet(a) { try { localStorage.setItem(MJ_KEY, JSON.stringify(a.slice(-30))); } catch (e) {} }
  function mjUpd(id, o) { mjSet(mjGet().map(function (j) { return j.id === id ? Object.assign(j, o) : j; })); }
  function readB64(blob) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { var r = String(fr.result); res(r.slice(r.indexOf(',') + 1)); };
      fr.onerror = function () { rej(fr.error || new Error('Lecture du fichier impossible')); };
      fr.readAsDataURL(blob);
    });
  }
  function ghRetry(fn, n) {
    return fn()['catch'](function (e) {
      if (n > 1 && !(e && (e.status === 401 || e.status === 403 || e.status === 404))) {
        return new Promise(function (r) { setTimeout(r, 3000); }).then(function () { return ghRetry(fn, n - 1); });
      }
      throw e;
    });
  }
  // Dépose l'envoi (morceaux déjà créés : shas) sur media-incoming. Branche
  // modifiée entre-temps (autre envoi, traitement terminé) → on recommence
  // à partir de son nouvel état ; les morceaux, eux, restent valables.
  function mediaCommit(job, shas, tries) {
    var exists = true, base;
    return gh('GET', '/git/ref/heads/media-incoming')['catch'](function (e) {
      if (e.status !== 404) throw e;
      exists = false; return gh('GET', '/git/ref/heads/main');
    }).then(function (ref) {
      base = ref.object.sha; return gh('GET', '/git/commits/' + base);
    }).then(function (c) {
      var dir = 'incoming/' + job.id + '/';
      var tree = shas.map(function (sha, k) { return { path: dir + 'part-' + ('00' + k).slice(-3), mode: '100644', type: 'blob', sha: sha }; });
      tree.push({ path: dir + 'meta.json', mode: '100644', type: 'blob', content: JSON.stringify(job, null, 1) });
      return gh('POST', '/git/trees', { base_tree: c.tree.sha, tree: tree });
    }).then(function (t) {
      return gh('POST', '/git/commits', { tree: t.sha, parents: [base],
        message: (job.action === 'delete' ? 'Média à retirer' : 'Média envoyé') + ' depuis l\'app : ' + job.proc + ' — ' + (job.titre || job.src || '') });
    }).then(function (cm) {
      return exists ? gh('PATCH', '/git/refs/heads/media-incoming', { sha: cm.sha, force: false })
        : gh('POST', '/git/refs', { ref: 'refs/heads/media-incoming', sha: cm.sha });
    })['catch'](function (e) {
      if (tries > 1 && e && (e.status === 422 || e.status === 409)) return mediaCommit(job, shas, tries - 1);
      throw e;
    });
  }
  function mediaSend(job, file, onProg) {
    var n = file ? Math.ceil(file.size / MEDIA_CHUNK) : 0, shas = [], k = 0;
    job.parts = n;
    function next() {
      if (k >= n) return Promise.resolve();
      var i = k++;
      return ghRetry(function () {
        return readB64(file.slice(i * MEDIA_CHUNK, Math.min(file.size, (i + 1) * MEDIA_CHUNK)))
          .then(function (b64) { return gh('POST', '/git/blobs', { content: b64, encoding: 'base64' }); });
      }, 4).then(function (r) { shas[i] = r.sha; onProg((i + 1) / n); return next(); });
    }
    return next().then(function () { return mediaCommit(job, shas, 4); });
  }
  // Résultats du traitement (.github/media/log.json sur main).
  function mediaLog() {
    return gh('GET', '/contents/.github/media/log.json?ref=main').then(function (c) {
      var bin = atob(String(c.content || '').replace(/\s/g, '')), u = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(u)).jobs || {};
    })['catch'](function (e) { if (e && e.status === 404) return {}; throw e; });
  }
  var mediaPollT = null;
  function renderMedias(view, pre) {
    if (mediaPollT) { clearTimeout(mediaPollT); mediaPollT = null; }
    var tok = ghTok();
    var groups = [['', 'Foreuses ITH / CUBEX / V-30'], ['diamant', 'Forage au diamant'], ['english', 'English — ITH / CUBEX'], ['english-dd', 'English — Diamond drilling']];
    var seen = {};
    var opts = '<option value="">— Choisis la procédure —</option>' + groups.map(function (g) {
      var list = DATA.filter(function (p) { return !seen[p.id] && inSection(p, g[0]); }).sort(cmpCode);
      list.forEach(function (p) { seen[p.id] = 1; });
      return list.length ? '<optgroup label="' + esc(g[1]) + '">' + list.map(function (p) {
        return '<option value="' + esc(p.id) + '"' + (p.id === pre ? ' selected' : '') + '>' + esc((p.code ? p.code + ' — ' : '') + p.titre) + '</option>';
      }).join('') + '</optgroup>' : '';
    }).join('');
    view.innerHTML =
      '<section class="hero herosm"><div class="wrap">' +
        '<span class="eyebrow">Gestion du contenu</span>' +
        '<h1>Ajouter une <span class="hl">vidéo ou un audio</span></h1>' +
        '<p class="lead">Choisis la procédure et le fichier : il est envoyé, compressé pour les téléphones, puis ajouté à la fiche. ' +
          'Fichiers jusqu\'à 1 Go (MP4, MOV, MP3, M4A…).</p>' +
      '</div></section>' +
      '<div class="wrap mdwrap">' +
        (tok ? '' :
        '<div class="mdcard md-tok"><h2>Connexion à GitHub (une seule fois par appareil)</h2>' +
          '<p>Le site n\'a pas de serveur : les médias sont déposés dans le dépôt GitHub du site. Il faut un <b>jeton personnel</b> :</p>' +
          '<ol class="md-steps">' +
            '<li>Sur github.com (compte Frankyray21) : <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Settings → Developer settings → Fine-grained tokens → Generate new token</a>.</li>' +
            '<li><b>Repository access</b> : <i>Only select repositories</i> → <b>Procedures-Forage-MRI</b>.</li>' +
            '<li><b>Permissions</b> → <b>Contents</b> : <i>Read and write</i>. Rien d\'autre.</li>' +
            '<li>Choisis une expiration (ex. 1 an), <b>Generate token</b>, copie-le et colle-le ici.</li>' +
          '</ol>' +
          '<div class="md-row"><input type="password" class="f md-tokin" placeholder="github_pat_…" autocomplete="off">' +
          '<button type="button" class="btn md-toksave">Enregistrer</button></div>' +
          '<p class="md-msg md-tokmsg" aria-live="polite"></p>' +
          '<p class="md-note">Le jeton reste sur cet appareil seulement. Ne le donne à personne.</p>' +
        '</div>') +
        '<div class="mdcard md-form"' + (tok ? '' : ' hidden') + '>' +
          '<label class="md-f"><span>Procédure</span><select class="f md-proc">' + opts + '</select></label>' +
          '<div class="md-cur"></div>' +
          '<label class="md-f"><span>Fichier vidéo ou audio</span><input type="file" class="md-file" accept="video/*,audio/*,.mp4,.mov,.m4v,.mp3,.m4a,.aac,.wav"></label>' +
          '<p class="md-finfo"></p>' +
          '<label class="md-f"><span>Titre affiché sur la fiche</span><input type="text" class="f md-title" maxlength="160" placeholder="ex. Démontage du chuck — étape par étape"></label>' +
          '<label class="md-chk"><input type="checkbox" class="md-pod"> <span>C\'est un <b>podcast</b> (une discussion qui parle de la procédure)</span></label>' +
          '<p class="md-note">Vidéo ou audio jusqu\'à 1 Go : il est compressé automatiquement pour les téléphones.</p>' +
          '<button type="button" class="btn md-send">' + ICON.play + ' Envoyer et ajouter à la fiche</button>' +
          '<div class="md-prog" hidden><i></i></div>' +
          '<p class="md-msg md-sendmsg" aria-live="polite"></p>' +
        '</div>' +
        '<div class="mdcard md-jobs-sec"' + (tok ? '' : ' hidden') + '><h2>Envois récents (cet appareil)</h2><div class="md-jobs"></div>' +
          '<p class="md-note">Le traitement prend quelques minutes (plus pour une longue vidéo). Le média apparaît ensuite sur la fiche ' +
          'dès que l\'app se met à jour (avis « nouvelle version »).' +
          (tok ? ' · <button type="button" class="linkbtn md-forget">Oublier le jeton de cet appareil</button>' : '') + '</p></div>' +
      '</div>';

    var procSel = view.querySelector('.md-proc'), fileIn = view.querySelector('.md-file'), titleIn = view.querySelector('.md-title');
    var sendBtn = view.querySelector('.md-send'), msg = view.querySelector('.md-sendmsg'), prog = view.querySelector('.md-prog');
    function setMsg(el, t, ok) { el.textContent = t; el.className = el.className.replace(/ (ok|no)$/, '') + (ok == null ? '' : ok ? ' ok' : ' no'); }

    var saveBtn = view.querySelector('.md-toksave');
    if (saveBtn) saveBtn.onclick = function () {
      var v = (view.querySelector('.md-tokin').value || '').trim(), m = view.querySelector('.md-tokmsg');
      if (!v) { setMsg(m, 'Colle le jeton d\'abord.', false); return; }
      saveBtn.disabled = true; setMsg(m, 'Vérification…');
      try { localStorage.setItem(GH_TOK_KEY, v); } catch (e) {}
      gh('GET', '').then(function (r) {
        if (!r || !r.permissions || !r.permissions.push) { var er = new Error('no push'); er.status = 403; throw er; }
        toast('Jeton enregistré sur cet appareil.');
        renderMedias(view, procSel ? procSel.value : pre);
      })['catch'](function (e) {
        try { localStorage.removeItem(GH_TOK_KEY); } catch (x) {}
        saveBtn.disabled = false; setMsg(m, ghErrTxt(e), false);
      });
    };
    var forget = view.querySelector('.md-forget');
    if (forget) forget.onclick = function () {
      if (!confirm('Retirer le jeton GitHub de cet appareil ?')) return;
      try { localStorage.removeItem(GH_TOK_KEY); } catch (e) {}
      renderMedias(view, procSel.value);
    };

    // Médias déjà sur la fiche choisie (avec « Retirer »).
    function paintCur() {
      var box = view.querySelector('.md-cur'), pid = procSel.value;
      var p = DATA.filter(function (x) { return x.id === pid; })[0];
      if (!p) { box.innerHTML = ''; return; }
      var fm = ficheMedias(p), all = fm.videos.map(function (v) { return ['Vidéo', v]; }).concat(fm.audios.map(function (a) { return ['Audio', a]; }));
      box.innerHTML = all.length
        ? '<p class="md-curh">Déjà sur cette fiche :</p><ul class="md-curl">' + all.map(function (x) {
            return '<li><span><b>' + (x[1].genre === 'podcast' ? 'Podcast' : x[0]) + '</b> · ' + esc(x[1].titre || x[1].src) + (x[1].duree ? ' <i>(' + esc(x[1].duree) + ')</i>' : '') + '</span>' +
              '<button type="button" class="linkbtn md-del" data-src="' + esc(x[1].src) + '" data-t="' + esc(x[1].titre || '') + '">Retirer</button></li>';
          }).join('') + '</ul>'
        : '<p class="md-curh">Aucun média sur cette fiche pour l\'instant.</p>';
      [].forEach.call(box.querySelectorAll('.md-del'), function (b) {
        b.onclick = function () {
          if (!confirm('Retirer « ' + (b.getAttribute('data-t') || b.getAttribute('data-src')) + ' » de la fiche ' + (p.code || p.titre) + ' ?')) return;
          b.disabled = true;
          var job = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), action: 'delete', proc: pid,
            src: b.getAttribute('data-src'), titre: b.getAttribute('data-t') || '', at: new Date().toISOString() };
          mediaCommit(job, [], 4).then(function () {
            mjSet(mjGet().concat([{ id: job.id, action: 'delete', proc: pid, code: p.code || '', titre: job.titre, at: job.at, state: 'sent' }]));
            b.textContent = 'Retrait demandé'; paintJobs(); poll(5000);
          })['catch'](function (e) { b.disabled = false; toast(ghErrTxt(e)); });
        };
      });
    }
    if (procSel) { procSel.onchange = paintCur; paintCur(); }

    if (fileIn) fileIn.onchange = function () {
      var f = fileIn.files && fileIn.files[0], info = view.querySelector('.md-finfo');
      if (!f) { info.textContent = ''; return; }
      var mo = Math.round(f.size / 1048576 * 10) / 10;
      info.textContent = f.name + ' · ' + mo + ' Mo' + (f.size > MEDIA_MAX ? ' — trop gros (1 Go max).' : '');
      if (!titleIn.value) titleIn.value = f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
    };
    if (sendBtn) sendBtn.onclick = function () {
      var pid = procSel.value, f = fileIn.files && fileIn.files[0];
      var p = DATA.filter(function (x) { return x.id === pid; })[0];
      if (!p) { setMsg(msg, 'Choisis la procédure.', false); procSel.focus(); return; }
      if (!f) { setMsg(msg, 'Choisis le fichier.', false); return; }
      if (f.size > MEDIA_MAX) { setMsg(msg, 'Fichier trop gros (1 Go max). Coupe-le en plusieurs parties.', false); return; }
      var kind = /^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|ogg|opus)$/i.test(f.name) ? 'audio' : 'video';
      var job = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), action: 'add', proc: pid, kind: kind,
        titre: (titleIn.value || '').trim(), name: f.name, size: f.size, at: new Date().toISOString() };
      var podIn = view.querySelector('.md-pod');
      if (podIn && podIn.checked) job.genre = 'podcast';
      sendBtn.disabled = procSel.disabled = fileIn.disabled = titleIn.disabled = true;
      prog.hidden = false; prog.firstChild.style.width = '0%';
      setMsg(msg, 'Envoi en cours… garde cette page ouverte.');
      mediaSend(job, f, function (r) {
        prog.firstChild.style.width = Math.round(r * 100) + '%';
        setMsg(msg, 'Envoi en cours… ' + Math.round(r * 100) + ' % (garde cette page ouverte)');
      }).then(function () {
        mjSet(mjGet().concat([{ id: job.id, action: 'add', proc: pid, code: p.code || '', titre: job.titre || f.name, at: job.at, state: 'sent' }]));
        setMsg(msg, 'Fichier envoyé. Traitement en cours sur GitHub — tu peux quitter cette page.', true);
        fileIn.value = ''; titleIn.value = ''; view.querySelector('.md-finfo').textContent = '';
        if (view.querySelector('.md-pod')) view.querySelector('.md-pod').checked = false;
        sendBtn.disabled = procSel.disabled = fileIn.disabled = titleIn.disabled = false;
        paintJobs(); poll(20000);
      })['catch'](function (e) {
        sendBtn.disabled = procSel.disabled = fileIn.disabled = titleIn.disabled = false;
        setMsg(msg, ghErrTxt(e) + ' Rien n\'a été ajouté : réessaie.', false);
      });
    };

    function paintJobs() {
      var box = view.querySelector('.md-jobs'); if (!box) return;
      var js = mjGet().slice().reverse();
      box.innerHTML = js.length ? '<ul class="md-jl">' + js.map(function (j) {
        var st = j.state === 'ok' ? '<span class="md-st ok">' + (j.action === 'delete' ? 'Retiré' : 'Ajouté') + '</span>'
          : j.state === 'err' ? '<span class="md-st no">Échec</span>' : '<span class="md-st wait">En traitement…</span>';
        return '<li>' + st + '<span><b>' + esc(j.code || j.proc) + '</b> · ' + (j.action === 'delete' ? 'retrait : ' : '') + esc(j.titre || '') +
          (j.msg ? '<br><small>' + esc(j.msg) + '</small>' : '') + '</span></li>';
      }).join('') + '</ul>' : '<p class="md-note">Aucun envoi depuis cet appareil.</p>';
    }
    function poll(delay) {
      if (mediaPollT) clearTimeout(mediaPollT);
      if (!mjGet().some(function (j) { return j.state === 'sent'; })) return;
      mediaPollT = setTimeout(function () {
        mediaPollT = null;
        if ((location.hash || '').indexOf('#/medias') !== 0) return;
        mediaLog().then(function (log) {
          mjGet().forEach(function (j) {
            var r = log[j.id]; if (!r || j.state !== 'sent') return;
            mjUpd(j.id, r.ok ? { state: 'ok', msg: r.action === 'delete' ? '' : ('Compressé : ' + (r.mo || '?') + ' Mo' + (r.duree ? ', ' + r.duree : '') + '. Site republié dans 1 à 2 min.') }
              : { state: 'err', msg: r.error || 'Erreur de traitement.' });
          });
          paintJobs(); poll(20000);
        })['catch'](function () { poll(30000); });
      }, delay);
    }
    paintJobs(); poll(1000);
  }

  /* ---------- vue : Mon suivi (progression + résultats détaillés) ----------
     Tout est calculé à partir des données DE CET APPAREIL (localStorage) :
     meilleurs scores de quiz (pq_*), attestations envoyées (attest_sent_*),
     fiches consultées (pt_read_*). La page fonctionne entièrement hors-ligne.
     « Récupérer mon historique » interroge le Worker (Airtable) par nom exact
     pour retrouver les attestations faites depuis un autre appareil — sans mot
     de passe. Les temps de consultation ne sont JAMAIS montrés ici : ils sont
     réservés aux gestionnaires (Airtable). */
  function suiviName() {
    try { return localStorage.getItem('prof_name') || localStorage.getItem('suivi_name') || localStorage.getItem('attest_name') || ''; } catch (e) { return ''; }
  }
  // Attestation connue pour cette fiche : envoyée depuis CET appareil
  // (attest_sent_) ou retrouvée dans l'historique Airtable (attest_hist_).
  function attestInfo(id) {
    var raw = '';
    try { raw = localStorage.getItem(pkey('attest_sent_' + id)) || ''; } catch (e) {}
    if (raw) { var parts = raw.split('|'); return { date: parts[2] || '', score: '', src: 'local' }; }
    try {
      var pd = localStorage.getItem(pkey('attest_pending_' + id));
      if (pd) return { date: pd, score: '', src: 'pending' };
    } catch (e) {}
    try {
      var h = JSON.parse(localStorage.getItem(pkey('attest_hist_' + id)));
      if (h && h.date) return { date: h.date, score: h.score || '', src: 'hist' };
    } catch (e) {}
    return null;
  }
  function suiviRowHTML(p) {
    var total = (window.QUIZ_PROC && window.QUIZ_PROC[p.id] || []).length;
    var best = pqGetBest(p.id);
    var att = attestInfo(p.id);
    var read = ptGet(pkey('pt_read_' + p.id)) > 0;
    var quizDone = !!(best && total && best.n === total);
    var pct = (best && best.n) ? Math.round(best.s / best.n * 100) : null;
    var toReview = quizDone ? pqGetFails(p.id).filter(function (i) { return i < total; }).length : 0;

    var badges = '';
    if (!total) badges += '<span class="sv-b sv-mute">Pas de quiz</span>';
    else if (quizDone) badges += '<span class="sv-b ' + (pct === 100 ? 'sv-ok' : pct >= 80 ? 'sv-pass' : 'sv-warn') + '">Quiz ' + best.s + '/' + best.n + ' · ' + pct + ' %</span>';
    else if (best) badges += '<span class="sv-b sv-warn">Quiz à refaire (questions mises à jour)</span>';
    else badges += '<span class="sv-b sv-mute">Quiz à faire</span>';
    if (toReview) badges += '<span class="sv-b sv-rev">' + toReview + ' question' + (toReview > 1 ? 's' : '') + ' à réviser</span>';
    if (att && att.src === 'pending') badges += '<span class="sv-b sv-warn">Complétée — envoi au retour du réseau</span>';
    else if (att) badges += '<span class="sv-b sv-ok">' + ICON.check + ' Complétée' + (att.date ? ' le ' + esc(fmtDateFR(att.date)) : '') + '</span>';
    else if (read && !best) badges += '<span class="sv-b sv-mute">Consultée</span>';

    return '<a class="sv-row" href="#/p/' + esc(p.id) + '">' +
      '<span class="sv-dot" style="--c:' + catColor(p.categorie) + '"></span>' +
      '<span class="sv-t"><b>' + esc(p.titre) + '</b>' +
        (p.code ? '<span class="sv-code">' + esc(p.code) + '</span>' : '') + '</span>' +
      '<span class="sv-badges">' + badges + '</span>' +
      // Attestation déjà obtenue → bouton de (re)téléchargement du PDF, généré
      // sur l'appareil (fonctionne hors-ligne). role=button + data-pid : capté
      // par délégation, sans déclencher la navigation du lien de la rangée.
      (att ? '<span class="sv-pdf" role="button" tabindex="0" data-pid="' + esc(p.id) +
        '" title="Télécharger l\'attestation (PDF)">' + ICON.doc + '<span>PDF</span></span>' : '') +
      ICON.arrow + '</a>';
  }
  function suiviGroupHTML(titre, procs) {
    var att = procs.filter(function (p) { return !!attestInfo(p.id); }).length;
    var pctA = procs.length ? Math.round(att / procs.length * 100) : 0;
    return '<div class="sec sv-group"><h2>' + esc(titre) +
      (pctA === 100 ? '<span class="sv-master">' + ICON.check + ' Section maîtrisée</span>' : '') + '</h2>' +
      '<div class="sv-gbar"><div class="sv-gfill" style="width:' + pctA + '%"></div></div>' +
      '<p class="sv-gtxt">' + att + ' / ' + procs.length + ' procédures attestées</p>' +
      '<div class="sv-rows">' + procs.map(suiviRowHTML).join('') + '</div></div>';
  }
  function renderSuivi(view) {
    var withQuiz = DATA.filter(function (p) { return (window.QUIZ_PROC && window.QUIZ_PROC[p.id] || []).length > 0; });
    var quizDone = withQuiz.filter(function (p) {
      var b = pqGetBest(p.id), t = (window.QUIZ_PROC[p.id] || []).length;
      return !!(b && b.n === t);
    });
    var attested = DATA.filter(function (p) { return !!attestInfo(p.id); });
    var played = withQuiz.map(function (p) { return pqBestPct(p.id); }).filter(Boolean);
    var avg = played.length ? Math.round(played.reduce(function (a, b) { return a + b.pct; }, 0) / played.length) : null;
    // Points de quiz cumulés (meilleurs essais), calculés UNIQUEMENT sur les
    // quiz complétés : le rapport mesure la maîtrise, pas la couverture.
    var ptsEarned = 0, ptsMax = 0;
    withQuiz.forEach(function (p) {
      var bp = pqGetBestPts(p.id);
      if (bp) { ptsEarned += Math.min(bp.pts, bp.max); ptsMax += bp.max; }
    });
    var name = suiviName();

    // Ordre utile : d'abord « quiz fait, pas complétée » (il ne manque qu'un
    // geste), puis quiz en cours, puis pas commencées ; les complétées à la fin.
    function svRank(p) {
      if (attestInfo(p.id)) return 3;
      var total = (window.QUIZ_PROC && window.QUIZ_PROC[p.id] || []).length;
      var b = pqGetBest(p.id);
      if (b && total && b.n === total) return 0;
      if (b) return 1;
      return 2;
    }
    function svCmp(a, b) { return svRank(a) - svRank(b) || cmpCode(a, b); }
    var ith = DATA.filter(function (p) { return p.famille !== 'diamant' && p.famille !== 'english'; }).sort(svCmp);
    var diam = DATA.filter(function (p) { return p.famille === 'diamant'; }).sort(svCmp);
    var eng = DATA.filter(function (p) { return p.famille === 'english' && !enDD(p); }).sort(svCmp);
    var engDD = DATA.filter(function (p) { return p.famille === 'english' && enDD(p); }).sort(svCmp);

    view.innerHTML =
      '<section class="hero herosm hero-suivi"><div class="wrap">' +
        '<span class="eyebrow">Suivi de formation</span>' +
        '<h1>Mon <span class="hl">suivi</span></h1>' +
        '<p class="lead">Ta progression sur les procédures : quiz complétés, attestations envoyées et résultats détaillés.' +
        (name ? ' Travailleur actif : <b>' + esc(name) + '</b>.' : '') + '</p>' +
        '<div class="stats">' +
          '<div class="stat"><b>' + attested.length + ' / ' + DATA.length + '</b><span>Attestations</span></div>' +
          '<div class="stat"><b>' + quizDone.length + ' / ' + withQuiz.length + '</b><span>Quiz complétés</span></div>' +
          '<div class="stat"><b>' + (avg == null ? '—' : avg + ' %') + '</b><span>Score moyen</span></div>' +
          '<div class="stat"><b>' + (ptsMax ? ptsEarned + ' / ' + ptsMax : '—') + '</b><span>Points de quiz</span></div>' +
        '</div>' +
      '</div></section>' +
      '<div class="wrap">' +
        suiviAqHTML() +
        suiviSyncHTML() +
        '<div class="secwrap"><h2 class="sv-h2">Résultats détaillés</h2>' +
          suiviGroupHTML('Foreuses ITH / CUBEX', ith) +
          suiviGroupHTML('Forage au diamant', diam) +
          (eng.length ? suiviGroupHTML('English — ITH / CUBEX', eng) : '') +
          (engDD.length ? suiviGroupHTML('English — Diamond drilling', engDD) : '') +
        '</div>' +
        '<p class="sv-note">Les résultats affichés ici restent sur ton appareil. Les gestionnaires font le suivi officiel à partir des attestations envoyées.</p>' +
      '</div>';
    initSuiviSync(view);
    initSuiviAq(view);
    // Téléchargement du PDF d'attestation depuis « Mon suivi ». Délégué sur le
    // conteneur recréé à chaque rendu (pas de fuite d'écouteurs sur #view).
    var wrap = view.querySelector('.secwrap');
    if (wrap) wrap.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.sv-pdf'); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      downloadSuiviPdf(b.getAttribute('data-pid'), b);
    });
  }
  // Reconstruit le payload d'une attestation passée à partir des données de
  // l'appareil (date attestée, meilleur score) + la fiche, et télécharge le PDF.
  function downloadSuiviPdf(pid, btnEl) {
    var p = DATA.filter(function (x) { return x.id === pid; })[0]; if (!p) return;
    var att = attestInfo(pid) || {};
    var best = pqBestPct(pid);
    var sig = '';
    try { sig = localStorage.getItem(pkey('attest_sig_' + pid)) || ''; } catch (e) {}
    var rd = ptGet(pkey('pt_read_' + pid)), qz = ptGet(pkey('pt_quiz_' + pid));
    // Lecture du document telle que figée à la signature (absente pour une
    // attestation antérieure à ce chrono : aucune ligne, plutôt qu'un faux).
    var dk = null;
    try { dk = JSON.parse(localStorage.getItem(pkey('attest_doc_' + pid)) || 'null'); } catch (e) {}
    var payload = {
      name: suiviName(),
      proc: p.code || p.id,
      titre: p.titre || '',
      date: att.date || localDay(),
      revision: p.date_revision || p.date_creation || '',
      score: (dk && dk.s) || att.score || (best ? best.s + '/' + best.n + ' — ' + best.pct + ' %' : ''),
      readTime: (dk && dk.r) || (rd ? fmtDuration(rd) : ''),
      quizTime: (dk && dk.q) || (qz ? fmtDuration(qz) : ''),
      docTime: (dk && dk.t) || '',
      docEstimate: (dk && dk.e) || '',
      docExtTime: (dk && dk.x) || '',
      signature: sig
    };
    var old = btnEl.innerHTML; btnEl.innerHTML = '<span>…</span>';
    Promise.all([ensureJsPDF(), buildAttestImage(payload)]).then(function (r) {
      buildWorkerPdf(payload, r[1]).save(pdfFileName(payload));
      btnEl.innerHTML = old;
    }).catch(function () { btnEl.innerHTML = old; toast('PDF indisponible — réessaie dans un instant.'); });
  }
  /* ---------- « Mon suivi » : attestations en attente et refusées ----------
     Le compte de la barre mène ici. Deux cartes, seulement quand il y a lieu :
     • EN ATTENTE : signées, rangées sur l'appareil, pas encore au registre.
       Envoi relançable à la main, et PDF signé téléchargeable dès maintenant —
       c'est la preuve qui ne dépend pas du réseau.
     • REFUSÉES : le registre les a rejetées (donnée invalide). Elles ne sont
       plus jetées en silence : la fiche est nommée, le PDF reste disponible et
       l'attestation peut être refaite. */
  function aqProcLabel(payload, pid) {
    var p = DATA.filter(function (x) { return x.id === pid; })[0];
    return (payload && payload.titre) || (p && p.titre) || (payload && payload.proc) || pid || '';
  }
  function suiviAqHTML() {
    var pend = aqPending(), rej = aqRejectedList();
    if (!pend.length && !rej.length && !aqNoPdf().length) return '';
    var html = '';
    if (pend.length) {
      html += '<div class="sv-aq"><b>' + pend.length + ' attestation' + (pend.length > 1 ? 's' : '') +
        ' signée' + (pend.length > 1 ? 's' : '') + ' en attente de réseau</b>' +
        '<p>Elle' + (pend.length > 1 ? 's sont' : ' est') + ' enregistrée' + (pend.length > 1 ? 's' : '') +
        ' sur cet appareil et repart' + (pend.length > 1 ? 'iront' : 'ira') + ' toute seule' +
        (pend.length > 1 ? 's' : '') + ' dès qu\'il y a du réseau. Rien à refaire.' +
        ' Tu peux relancer l\'envoi maintenant, et télécharger ta preuve signée sans attendre le registre.</p>' +
        '<ul>' + pend.map(function (it) {
          return '<li><span class="aqi-proc">' + esc(aqProcLabel(it.payload, it.pid)) + '</span>' +
            '<span class="aqi-meta">' + esc((it.payload && it.payload.date) || '') +
            ((it.payload && it.payload.name) ? ' · ' + esc(it.payload.name) : '') + '</span>' +
            '<button type="button" class="attest-pdf-btn sv-aq-pdf" data-sig="' + esc(it.sig) + '">' +
            ICON.doc + ' PDF</button></li>';
        }).join('') + '</ul>' +
        (isIOS() && !isStandalone()
          // iOS efface le stockage d'un site après 7 jours sans visite tant que
          // l'app n'est pas sur l'écran d'accueil : une attestation en attente
          // peut donc disparaître. L'ajout à l'écran d'accueil lève la limite.
          ? '<p><b>iPhone / iPad :</b> ajoute l\'app à ton écran d\'accueil ' +
            '(Partager → « Sur l\'écran d\'accueil »). Sans ça, iOS peut effacer ' +
            'une attestation en attente après quelques jours sans ouvrir le site. ' +
            'Télécharge aussi ton PDF ci-dessus — c\'est ta preuve, elle ne dépend de rien.</p>'
          : '') +
        '<div class="sv-aq-btns">' +
          '<button type="button" class="btn sv-aq-send">Envoyer maintenant</button>' +
          '<div class="sv-aq-msg" aria-live="polite"></div>' +
        '</div></div>';
    }
    var nopdf = aqNoPdf();
    if (nopdf.length) {
      html += '<div class="sv-aq"><b>' + nopdf.length + ' attestation' + (nopdf.length > 1 ? 's' : '') +
        ' enregistrée' + (nopdf.length > 1 ? 's' : '') + ', PDF non archivé au bureau</b>' +
        '<p>Ta lecture est bien enregistrée au registre : rien à refaire. En revanche le PDF signé' +
        ' n\'a pas pu y être joint (il manque sans doute la colonne « Attestation PDF » côté bureau).' +
        ' L\'app réessaie toute seule une fois par jour. Télécharge ton PDF pour le garder,' +
        ' et préviens le bureau.</p>' +
        '<ul>' + nopdf.map(function (it) {
          return '<li><span class="aqi-proc">' + esc(aqProcLabel(it.payload, it.pid)) + '</span>' +
            '<span class="aqi-meta">' + esc((it.payload && it.payload.date) || '') + '</span>' +
            '<button type="button" class="attest-pdf-btn sv-aq-pdf" data-sig="' + esc(it.sig) + '">' +
            ICON.doc + ' PDF</button></li>';
        }).join('') + '</ul>' +
        '<div class="sv-aq-btns">' +
          '<button type="button" class="btn sv-aq-arch">Réessayer l\'archivage</button>' +
          '<div class="sv-aq-msg" aria-live="polite"></div>' +
        '</div></div>';
    }
    if (rej.length) {
      html += '<div class="sv-aq bad"><b>' + rej.length + ' attestation' + (rej.length > 1 ? 's' : '') +
        ' refusée' + (rej.length > 1 ? 's' : '') + ' par le registre</b>' +
        '<p>Le registre a rejeté ' + (rej.length > 1 ? 'ces envois' : 'cet envoi') +
        ' (donnée invalide). Rien n\'est perdu : le PDF signé reste ici. Télécharge-le, préviens le bureau,' +
        ' puis refais l\'attestation depuis la fiche.</p>' +
        '<ul>' + rej.map(function (it) {
          return '<li><span class="aqi-proc">' + esc(aqProcLabel(it.payload, it.pid)) + '</span>' +
            '<span class="aqi-meta">' + esc((it.payload && it.payload.date) || '') +
            (it.why ? ' · ' + esc(String(it.why).slice(0, 80)) : '') + '</span>' +
            '<button type="button" class="attest-pdf-btn sv-aq-pdf" data-sig="' + esc(it.sig) + '">' +
            ICON.doc + ' PDF</button>' +
            '<button type="button" class="attest-pdf-btn sv-aq-redo" data-sig="' + esc(it.sig) +
            '" data-pid="' + esc(it.pid) + '">Refaire</button></li>';
        }).join('') + '</ul></div>';
    }
    return html;
  }
  // Retrouve le payload d'une attestation en attente ou refusée, par sa clé.
  function aqPayloadBySig(sig) {
    var it = aqGet().filter(function (x) { return x.sig === sig; })[0] ||
      aqRejectedList().filter(function (x) { return x.sig === sig; })[0];
    return it ? it.payload : null;
  }
  function initSuiviAq(view) {
    view.querySelectorAll('.sv-aq-pdf').forEach(function (b) {
      b.onclick = function () {
        var payload = aqPayloadBySig(b.getAttribute('data-sig'));
        if (!payload) { toast('Attestation introuvable sur cet appareil.'); return; }
        var old = b.innerHTML; b.innerHTML = '<span>…</span>';
        Promise.all([ensureJsPDF(), buildAttestImage(payload)]).then(function (r) {
          buildWorkerPdf(payload, r[1]).save(pdfFileName(payload));
          b.innerHTML = old;
        })['catch'](function () { b.innerHTML = old; toast('PDF indisponible — réessaie dans un instant.'); });
      };
    });
    view.querySelectorAll('.sv-aq-redo').forEach(function (b) {
      b.onclick = function () {
        var pid = b.getAttribute('data-pid');
        aqRejectedDrop(b.getAttribute('data-sig'));
        try { localStorage.removeItem(pkey('attest_pending_' + pid)); } catch (e) {}
        location.hash = '#/p/' + pid;
      };
    });
    var arch = view.querySelector('.sv-aq-arch');
    if (arch) arch.onclick = function () {
      // Remet les éléments concernés « à l'heure » (pdfNextAt) et relance.
      var at = 0;
      aqSet(aqGet().map(function (x) {
        if (x.sentAt && (x.pdfTries || 0) >= 3) { x.pdfNextAt = at; }
        return x;
      }));
      aqNoPdf().forEach(function (it) {
        aqdbGet(it.sig).then(function (rec) { if (rec) { rec.pdfNextAt = at; aqdbPut(rec); } });
      });
      arch.disabled = true;
      var m = view.querySelector('.sv-aq .sv-aq-arch') && arch.parentNode.querySelector('.sv-aq-msg');
      if (m) m.textContent = 'Nouvelle tentative d\'archivage…';
      aqKick(true);
      setTimeout(function () {
        var b2 = document.querySelector('.sv-aq-arch'); if (b2) b2.disabled = false;
        var m2 = document.querySelector('.sv-aq-arch') && document.querySelector('.sv-aq-arch').parentNode.querySelector('.sv-aq-msg');
        if (m2 && aqNoPdf().length) m2.textContent = 'Le registre refuse toujours la pièce jointe. Le bureau doit créer la colonne « Attestation PDF ».';
      }, 9000);
    };
    var send = view.querySelector('.sv-aq-send');
    if (send) send.onclick = function () {
      var msg = view.querySelector('.sv-aq-msg');
      var before = aqPendingCount();
      send.disabled = true;
      if (msg) { msg.textContent = 'Envoi en cours…'; msg.style.color = ''; }
      aqKick(true);     // force : navigator.onLine peut mentir, la requête est le vrai test
      // Le succès réaffiche la page (aqRefreshView) ; sinon on le dit ici.
      setTimeout(function () {
        var el = document.querySelector('.sv-aq-msg'); if (!el) return;
        var btn = document.querySelector('.sv-aq-send'); if (btn) btn.disabled = false;
        if (aqPendingCount() < before) return;
        el.textContent = navigator.onLine
          ? 'Le registre ne répond pas pour le moment. Tes attestations restent enregistrées et repartiront toutes seules.'
          : 'Toujours pas de réseau. Tes attestations restent enregistrées et repartiront toutes seules.';
      }, 9000);
    };
  }
  function suiviSyncHTML() {
    if (!attestEndpoint()) return '';
    return '<div class="sv-sync">' +
      '<b>Nouveau téléphone ou appareil partagé ?</b>' +
      '<p>Ta progression (quiz et attestations) est sauvegardée avec ton nom. Entre ton nom exact pour la retrouver ici — sur un appareil partagé, chaque travailleur retrouve ses propres résultats en entrant le sien.</p>' +
      '<div class="sv-form">' +
        '<input type="text" class="sv-name" placeholder="Prénom Nom" autocomplete="off" aria-label="Ton nom complet" value="' + esc(suiviName()) + '">' +
        '<button type="button" class="btn sv-fetch">Récupérer ma progression</button>' +
        '<div class="attest-sugg sv-sugg" role="listbox" hidden></div>' +
      '</div><div class="sv-msg" aria-live="polite"></div></div>';
  }
  function initSuiviSync(view) {
    var box = view.querySelector('.sv-sync'); if (!box) return;
    var input = box.querySelector('.sv-name');
    var btn = box.querySelector('.sv-fetch');
    var msg = box.querySelector('.sv-msg');
    // Même liste de noms d'employés que l'attestation (hors ligne comprise).
    rosterEnsure();
    function comboMsg(t) { msg.className = 'sv-msg' + (t ? ' warn' : ''); msg.innerHTML = t; }
    initNameCombo(input, box.querySelector('.sv-sugg'), {
      pick: function (it) { input.value = it.name; comboMsg(''); btn.focus(); },
      input: function () { if (msg.classList.contains('warn')) comboMsg(''); },
      searching: function () { msg.className = 'sv-msg'; msg.textContent = 'Recherche des noms…'; },
      found: function () { if (msg.textContent === 'Recherche des noms…' || msg.classList.contains('warn')) comboMsg(''); },
      none: function () { comboMsg('<b>Ce nom n\'est pas dans la liste des employés.</b> Vérifie l\'orthographe exacte (Prénom Nom).'); },
      unavailable: function (offline) {
        comboMsg(offline ? '<b>Hors ligne : la liste des noms n\'a pas encore été téléchargée sur cet appareil.</b> Écris ton nom au complet.'
          : '<b>La liste des noms est momentanément indisponible.</b> Écris ton nom au complet.');
      }
    });
    btn.onclick = function () {
      var name = (input.value || '').replace(/\s+/g, ' ').trim();
      if (name.length < 2) { msg.className = 'sv-msg no'; msg.textContent = 'Entre ton nom complet.'; input.focus(); return; }
      // Ce nom devient le profil actif de l'appareil : ses données locales
      // (appareil partagé) reviennent tout de suite, même hors ligne.
      var switched = profSlug(name) !== profSlug(profName());
      profSet(name);
      function setMsg2(cls, txt) {           // le rendu recrée la boîte → viser la nouvelle
        var m2 = document.querySelector('.sv-msg');
        if (m2) { m2.className = 'sv-msg' + (cls ? ' ' + cls : ''); m2.textContent = txt; }
      }
      if (!navigator.onLine) {
        renderSuivi($('#view'));
        setMsg2('no', (switched ? 'Profil actif : ' + name + '. ' : '') +
          'Hors ligne — la progression enregistrée avec ce nom sera récupérée au retour du réseau.');
        return;
      }
      btn.disabled = true; msg.className = 'sv-msg'; msg.textContent = 'Recherche…';
      fetch(attestEndpoint() + '?hist=' + encodeURIComponent(name))
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (d) {
          btn.disabled = false;
          if (!d || !d.ok) { msg.className = 'sv-msg no'; msg.textContent = 'Service injoignable pour le moment. Réessaie plus tard.'; return; }
          var found = applyHist(d.results || []);
          var merged = progMerge(d.progress);
          try { localStorage.setItem(pkey('prog_pull_t'), String(Date.now())); } catch (e) {}
          renderSuivi($('#view'));
          if (found || merged) {
            setMsg2('', 'Profil actif : ' + name + ' — ' + found + ' attestation' + (found > 1 ? 's' : '') +
              (merged ? ' et ' + merged + ' quiz' : '') + ' retrouvé' + (found + merged > 1 ? 's' : '') + '.');
            toast('Progression de ' + name + ' restaurée.');
          } else {
            setMsg2('no', 'Profil actif : ' + name + ' — aucune donnée enregistrée à ce nom. ' +
              'Nouveau départ, ou vérifie l\'orthographe exacte (Prénom Nom).');
          }
        })
        .catch(function () {
          btn.disabled = false;
          msg.className = 'sv-msg no'; msg.textContent = 'Service injoignable. Vérifie le réseau et réessaie.';
        });
    };
  }

  /* ---------- portail ---------- */
  function renderPortail(view) {
    var nProd = DATA.filter(function (p) { return p.famille !== 'diamant' && p.famille !== 'english'; }).length;
    var nDiam = DATA.filter(function (p) { return p.famille === 'diamant'; }).length;
    var nEng = DATA.filter(function (p) { return p.famille === 'english' && !enDD(p); }).length;
    var nEngDD = DATA.filter(function (p) { return p.famille === 'english' && enDD(p); }).length;
    view.innerHTML = '<section class="portal"><div class="wrap">' +
      '<div class="phead2"><div><h1>Sécurité du forage</h1><p>Machines Roger International</p></div></div>' +
      '<p class="plead">Choisis ton secteur.</p>' +
      '<div class="portal-cards">' +
        '<a class="portal-card kb" href="#/procedures"><div class="pc-ic">' + ICON.doc + '</div>' +
          '<h2>Procédures de forage ITH / CUBEX</h2><p>Procédures de forage et d\'alésage (ITH, CUBEX, V-30) : consignes, valeurs-clés, PDF officiel et quiz.</p>' +
          '<div class="pc-meta">' + nProd + ' procédures · disponible hors ligne</div>' +
          '<span class="go">Entrer ' + ICON.arrow + '</span></a>' +
        '<a class="portal-card diam" href="#/diamant"><div class="pc-ic">' + ICON.doc + '</div>' +
          '<h2>Forage au diamant</h2><p>Procédures de forage au diamant : carottage, planchers, déplacements (DR-600, STM-1500), sécurité. PDF officiel visionnable et recherchable.</p>' +
          '<div class="pc-meta">' + nDiam + ' procédures · disponible hors ligne</div>' +
          '<span class="go">Entrer ' + ICON.arrow + '</span></a>' +
      '</div>' +
      // Accès anglais : un bouton discret sous les cartes (pas de cartes
      // dédiées) — la version anglaise a aussi son onglet dans la barre.
      ((nEng + nEngDD) ? '<a class="portal-suivi" href="#/english">' + ICON.doc +
        ' <b>English procedures</b><span>ITH / CUBEX and diamond drilling — ' + (nEng + nEngDD) + ' procedures, official PDFs and quizzes</span>' + ICON.arrow + '</a>' : '') +
      '<a class="portal-suivi" href="#/suivi">' + ICON.check +
        ' <b>Mon suivi de formation</b><span>Quiz complétés, attestations, résultats détaillés</span>' + ICON.arrow + '</a>' +
      // Télécharger l'application : visible tant qu'elle n'est pas déjà
      // installée (mode autonome). Déclenche l'invite d'installation, ou
      // affiche la marche à suivre (iOS / menu du navigateur).
      (isStandalone() ? '' :
        '<a class="portal-suivi dl" href="#" id="portalDl">' + INSTALL_ICON +
        ' <b>Télécharger l\'application</b><span>Installe l\'app sur ton téléphone : accès rapide, même sans réseau</span>' + ICON.arrow + '</a>') +
    '</div></section>';
    var dl = $('#portalDl');
    if (dl) dl.addEventListener('click', function (e) { e.preventDefault(); doInstall(); });
  }

  /* ---------- installation PWA ---------- */
  var deferredPrompt = null;
  function isStandalone() {
    // L'app Android (APK) compte comme « installée » : aucune invitation à
    // installer la PWA ne doit s'afficher à l'intérieur de l'app elle-même.
    return window.IS_APK === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }
  function isIOS() {
    var ua = navigator.userAgent || '';
    return /iphone|ipad|ipod/i.test(ua) ||
      (/(macintosh)/i.test(ua) && 'ontouchend' in document); // iPadOS se fait passer pour Mac
  }
  // Lien permanent vers l'APK OFFICIEL (release apk-latest, cf. build-apk.yml).
  var APK_URL = 'https://github.com/Frankyray21/Procedures-Forage-MRI/releases/download/apk-latest/procedures-mri.apk';
  function doInstall() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.finally(function () { deferredPrompt = null; renderInstall(); updateInstallBtn(); });
    } else if (isIOS()) {
      toast('Sur iPhone/iPad : touchez « Partager » puis « Sur l\'écran d\'accueil ».');
    } else {
      toast('Menu du navigateur (⋮) → « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».');
    }
  }
  function updateInstallBtn() {
    var b = $('#installBtn'); if (!b) return;
    b.style.display = (deferredPrompt && !isStandalone()) ? 'inline-flex' : 'none';
  }
  // Carte « Installer l'application » sur l'accueil — visible tant que l'app
  // n'est pas déjà installée (mode autonome).
  function renderInstall() {
    var box = $('#install'); if (!box) return;
    if (isStandalone()) { box.innerHTML = ''; return; }
    var hint = isIOS()
      ? 'Sur iPhone/iPad : touchez <b>Partager</b> puis <b>« Sur l\'écran d\'accueil »</b>.'
      : 'Installe l\'application sur ton téléphone : accès rapide, même sans réseau.';
    // Android : mettre en avant l'app APK (contenu intégré, garanti sous
    // terre) — la PWA reste offerte sur iOS où l'APK n'existe pas.
    var apkCard = isIOS() ? '' :
      '<div class="offcard install"><span class="offic">' + INSTALL_ICON + '</span>' +
      '<div class="offtxt"><b>App Android — tout le contenu intégré</b>' +
      '<span>Fiches, images, PDF et quiz DANS l\'app : garanti sous terre, rien à télécharger ni à surveiller.</span></div>' +
      '<span class="apk-acts"><a class="btn" href="' + APK_URL + '" download>⬇ Télécharger l\'APK</a>' +
      '<a class="btn ghost" href="apk.html">Comment l\'installer</a></span></div>';
    box.innerHTML = apkCard +
      '<div class="offcard install"><span class="offic">' + INSTALL_ICON + '</span>' +
      '<div class="offtxt"><b>Installer l\'application (navigateur)</b><span>' + hint + '</span></div>' +
      '<button class="btn ghost" id="installCardBtn">Installer</button></div>';
    var btn = $('#installCardBtn'); if (btn) btn.onclick = doInstall;
  }
  function initInstall() {
    updateInstallBtn();
    var b = $('#installBtn'); if (b) b.addEventListener('click', doInstall);
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferredPrompt = e;
    updateInstallBtn(); renderInstall();
  });
  window.addEventListener('appinstalled', function () {
    deferredPrompt = null; updateInstallBtn(); renderInstall();
    toast('Application installée. Retrouve-la sur ton écran d\'accueil.');
  });

  var toastT;
  function toast(msg) {
    var t = $('#toast'); t.innerHTML = '<b>' + esc(msg) + '</b>';
    t.classList.add('show'); clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove('show'); }, 5000);
  }

  /* ---------- démarrage ---------- */
  window.addEventListener('hashchange', route);
  // Thème clair / sombre : sombre par défaut (sous terre), choix mémorisé.
  var THEME_ICONS = {
    sun: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'
  };
  /* ---------- bouton « Affichage » : taille du texte + thème ----------
     La barre est déjà pleine à 412 px : un bouton de plus la ferait déborder.
     L'ancien bouton de thème devient donc « Affichage » (Aa) et ouvre un petit
     panneau qui regroupe la taille du texte et le thème clair / sombre.
     Construit ENTIÈREMENT ici, à partir de #themeBtn : dans l'APK, les mises à
     jour à chaud remplacent le JS et le CSS mais pas l'index.html embarqué,
     qui peut donc être plus ancien que ce code.
     La taille agit sur la taille de BASE (html[data-ts]) : tout le contenu en
     rem grandit, sans zoom — la zone de signature et les bulles d'aperçu
     gardent des coordonnées justes. La barre, en px, ne bouge pas. */
  var TEXT_SCALES = [90, 100, 115, 130, 145];
  function textScaleGet() {
    var v = 100;
    try { v = parseInt(localStorage.getItem('text_scale') || '100', 10); } catch (e) {}
    return TEXT_SCALES.indexOf(v) >= 0 ? v : 100;
  }
  function textScaleApply(v) {
    if (v === 100) document.documentElement.removeAttribute('data-ts');
    else document.documentElement.setAttribute('data-ts', String(v));
  }
  function textScaleSet(v) {
    textScaleApply(v);
    try { localStorage.setItem('text_scale', String(v)); } catch (e) {}
  }
  // Tout de suite, sans attendre le DOM : moins de saut visuel si le script
  // en tête d'index.html est absent (APK dont l'index.html est plus ancien).
  textScaleApply(textScaleGet());

  var DISP_ICON = '<svg width="20" height="17" viewBox="0 0 28 22" fill="none" stroke="currentColor" ' +
    'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M2 19 8 3h1l6 16M4.4 13h8.2"/><path d="M17.5 19l4-10h.6l4 10M18.9 15.5h5.8"/></svg>';
  function isLight() { return document.documentElement.getAttribute('data-theme') === 'light'; }
  function setTheme(light) {
    if (light) document.documentElement.setAttribute('data-theme', 'light');
    else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem('theme', light ? 'light' : 'dark'); } catch (e) {}
  }
  function dispPanelHTML() {
    var v = textScaleGet(), i = TEXT_SCALES.indexOf(v), light = isLight();
    return '<div class="dp-h">Taille du texte</div>' +
      '<div class="dp-size">' +
        '<button type="button" class="dp-step" data-step="-1" aria-label="Texte plus petit"' +
          (i <= 0 ? ' disabled' : '') + '><span class="dp-a dp-a-s">A</span>−</button>' +
        '<output class="dp-val" aria-live="polite">' + v + ' %</output>' +
        '<button type="button" class="dp-step" data-step="1" aria-label="Texte plus grand"' +
          (i >= TEXT_SCALES.length - 1 ? ' disabled' : '') + '><span class="dp-a dp-a-l">A</span>+</button>' +
      '</div>' +
      '<div class="dp-bar" aria-hidden="true">' + TEXT_SCALES.map(function (s) {
        return '<i class="' + (s <= v ? 'on' : '') + '"></i>';
      }).join('') + '</div>' +
      (v !== 100 ? '<button type="button" class="dp-reset">Taille normale (100 %)</button>' : '') +
      '<div class="dp-h">Thème</div>' +
      '<div class="dp-theme" role="group" aria-label="Thème">' +
        '<button type="button" class="dp-th' + (!light ? ' on' : '') + '" data-th="dark" aria-pressed="' + (!light) + '">' +
          THEME_ICONS.moon + ' Sombre</button>' +
        '<button type="button" class="dp-th' + (light ? ' on' : '') + '" data-th="light" aria-pressed="' + light + '">' +
          THEME_ICONS.sun + ' Clair</button>' +
      '</div>' +
      // Téléchargement de l'APK : partout sauf dans l'APK lui-même et sur iOS
      // (l'APK ne s'y installe pas). Aussi offert en mode PWA installée, où la
      // carte d'installation de l'accueil n'apparaît plus.
      ((window.IS_APK || isIOS()) ? '' :
        '<div class="dp-h">App Android</div>' +
        '<a class="dp-apk" href="' + APK_URL + '" download>' +
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"/></svg>' +
          ' Télécharger l\'APK</a>' +
        '<a class="dp-apk-how" href="apk.html">~180 Mo, Wi-Fi conseillé · Comment l\'installer</a>');
  }
  function initDisplay() {
    var b = $('#themeBtn'); if (!b) return;
    b.innerHTML = DISP_ICON;
    b.title = 'Affichage : taille du texte et thème';
    b.setAttribute('aria-label', 'Affichage : taille du texte et thème');
    b.setAttribute('aria-haspopup', 'dialog');
    b.setAttribute('aria-expanded', 'false');
    b.classList.add('dispbtn');
    var panel = null, barObs = null;
    function place() {
      if (!panel) return;
      var r = b.getBoundingClientRect();
      var w = panel.offsetWidth;
      panel.style.top = Math.round(r.bottom + 8) + 'px';
      panel.style.left = Math.round(Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))) + 'px';
    }
    function render() { if (panel) { panel.innerHTML = dispPanelHTML(); place(); } }
    function close() {
      if (!panel) return;
      panel.parentNode.removeChild(panel); panel = null;
      b.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      if (barObs) { cancelAnimationFrame(barObs); barObs = null; }
    }
    function outside(e) { if (panel && !panel.contains(e.target) && !b.contains(e.target)) close(); }
    function onKey(e) { if (e.key === 'Escape') { close(); b.focus(); } }
    function open() {
      panel = document.createElement('div');
      panel.className = 'disppanel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', 'Affichage');
      document.body.appendChild(panel);
      render();
      b.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', place);
      /* Le bouton Aa peut bouger panneau ouvert (une pastille apparaît, la barre
         change de hauteur ou de rembourrage) : le panneau le suit au lieu de
         rester suspendu à l'ancienne place. Un observateur de taille ne voit pas
         tous ces cas (un simple décalage ne change aucune taille) : on compare
         la position du bouton à chaque image, seulement tant que c'est ouvert. */
      var last = '';
      (function suivre() {
        if (!panel) return;
        var r = b.getBoundingClientRect(), k = Math.round(r.bottom) + ':' + Math.round(r.right);
        if (k !== last) { last = k; place(); }
        barObs = requestAnimationFrame(suivre);
      })();
      panel.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('button') : null;
        if (!t || t.disabled) return;
        if (t.hasAttribute('data-step')) {
          var i = TEXT_SCALES.indexOf(textScaleGet()) + parseInt(t.getAttribute('data-step'), 10);
          if (i >= 0 && i < TEXT_SCALES.length) textScaleSet(TEXT_SCALES[i]);
        } else if (t.classList.contains('dp-reset')) {
          textScaleSet(100);
        } else if (t.hasAttribute('data-th')) {
          setTheme(t.getAttribute('data-th') === 'light');
        }
        render();
        // Le bouton sous le doigt a pu être recréé : on garde le focus au même endroit.
        var same = t.hasAttribute('data-step') ? panel.querySelector('[data-step="' + t.getAttribute('data-step') + '"]')
          : (t.hasAttribute('data-th') ? panel.querySelector('[data-th="' + t.getAttribute('data-th') + '"]') : null);
        if (same && !same.disabled) same.focus();
      });
    }
    b.addEventListener('click', function () { if (panel) close(); else open(); });
    window.addEventListener('hashchange', close);
  }
  /* ---------- avis de l'APK : carte réductible au lieu d'un bandeau collant ----------
     apk/src/apk-update.js crée #apkBanner juste sous la barre (« nouvel APK
     disponible », « mise à jour prête ») et en REMPLACE le contenu à chaque
     nouvel avis. Ce fichier-là n'est JAMAIS mis à jour à chaud : l'APK garde
     sa version embarquée. C'est donc ici (app.js, mis à jour à chaud) que
     l'avis devient une carte RÉDUCTIBLE : bouton « Réduire », une seule ligne
     de rappel une fois réduite, et choix MÉMORISÉ pour l'APK installé — un
     nouvel APK installé remet tout à zéro, pour qu'un avis suivant soit vu.
     Le positionnement (plus de sticky) est dans styles.css, #apkBanner. */
  function initApkNotice() {
    if (!window.IS_APK || !window.MutationObserver) return;
    var KEY = 'apk_notice_min';
    var build = String((window.APK_BUILD && window.APK_BUILD.v) || '');
    function load() {
      try {
        var v = JSON.parse(localStorage.getItem(KEY) || 'null');
        return (v && v.b === build && Array.isArray(v.sigs)) ? v.sigs : [];
      } catch (e) { return []; }
    }
    function save(sigs) { try { localStorage.setItem(KEY, JSON.stringify({ b: build, sigs: sigs.slice(-12) })); } catch (e) {} }
    // Deux avis possibles. « upd » porte sa version dans son texte : une
    // mise à jour plus récente réapparaît dépliée (on ne rate pas « Appliquer »).
    function kindOf(el) { return el.querySelector('#apkReload') ? 'upd' : 'apk'; }
    function sigOf(el, kind) {
      if (kind === 'apk') return 'apk';
      var m = (el.textContent || '').match(/\((v[\d.]+)\)/);
      return 'upd:' + (m ? m[1] : (el.textContent || '').slice(0, 60));
    }
    function enhanced(el) {
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (c.classList.contains('apkn-body')) return true;
      return false;
    }
    var bn = null, obs = null;
    function enhance() {
      if (!bn || enhanced(bn) || !bn.firstChild) return;
      if (obs) obs.disconnect();                 // nos propres changements ne doivent pas boucler
      var body = document.createElement('div');
      body.className = 'apkn-body'; body.id = 'apknBody';
      while (bn.firstChild) body.appendChild(bn.firstChild);   // DÉPLACÉS : les clics d'apk-update.js suivent
      var kind = kindOf(body), sig = sigOf(body, kind);
      var ic = document.createElement('span');
      ic.className = 'apkn-ic'; ic.setAttribute('aria-hidden', 'true');
      ic.innerHTML = kind === 'upd' ? ICON.info : ICON.dl;
      var sum = document.createElement('div');
      sum.className = 'apkn-sum';
      sum.innerHTML = '<b>' + (kind === 'upd' ? 'Mise à jour prête' : 'Nouvel APK disponible') + '</b>' +
        (kind === 'upd' ? '<button type="button" class="apkn-apply">Appliquer</button>' : '');
      var tog = document.createElement('button');
      tog.type = 'button'; tog.className = 'apkn-tog'; tog.setAttribute('aria-controls', 'apknBody');
      bn.appendChild(ic); bn.appendChild(sum); bn.appendChild(body); bn.appendChild(tog);
      bn.setAttribute('role', 'region');
      bn.setAttribute('aria-label', 'Avis de l\'application');
      function paint(min) {
        bn.classList.toggle('apkn-min', min);
        tog.setAttribute('aria-expanded', String(!min));
        tog.innerHTML = (min ? 'Afficher' : 'Réduire') + '<span class="apkn-chev" aria-hidden="true">' + ICON.chev + '</span>';
      }
      paint(load().indexOf(sig) >= 0);
      tog.onclick = function () {
        var min = !bn.classList.contains('apkn-min');
        var sigs = load().filter(function (x) { return x !== sig; });
        if (min) sigs.push(sig);
        save(sigs);
        paint(min);
      };
      // Réduite, toute la ligne rouvre l'avis : une cible plus grande pour les gants.
      sum.onclick = function () { if (bn.classList.contains('apkn-min')) tog.click(); };
      var ap = sum.querySelector('.apkn-apply');
      if (ap) ap.onclick = function (e) {
        e.stopPropagation();
        var a = body.querySelector('#apkReload');
        if (a) a.click(); else location.reload();
      };
      if (obs) obs.observe(bn, { childList: true });
    }
    function attach(el) {
      if (el === bn) return;
      if (obs) obs.disconnect();
      bn = el;
      obs = new MutationObserver(enhance);
      enhance();
      obs.observe(bn, { childList: true });
    }
    // On garde l'œil sur le body : si l'avis est retiré puis recréé (nouvel
    // élément), il est équipé à son tour. Rien d'autre n'est observé : coût nul.
    var el = document.getElementById('apkBanner');
    if (el) attach(el);
    new MutationObserver(function () {
      var e2 = document.getElementById('apkBanner');
      if (e2 && e2 !== bn) attach(e2);
    }).observe(document.body, { childList: true });
  }
  /* Outils de la barre (progression, état hors ligne, avis, travailleur, Aa,
     installer) regroupés dans un conteneur .appbar-tools. Partout ailleurs il
     est NEUTRE (display:contents, rendu identique). Sur tablette en portrait,
     c'est une rangée qui ne passe jamais à la ligne : quand la place manque,
     le nom du travailleur se raccourcit au lieu d'envoyer les outils sur une
     troisième rangée — ce qu'aucune règle CSS ne peut obtenir dans une rangée
     qui, elle, doit passer à la ligne pour les onglets. Fait ici, en JS, pour
     valoir aussi dans l'APK, dont l'index.html embarqué n'est pas mis à jour. */
  function initAppbarTools() {
    var nav = document.querySelector('.appbar nav');
    if (!nav || nav.querySelector(':scope > .appbar-tools')) return;
    /* Pastille « N à envoyer » : déclarée dans index.html depuis la v2.127, mais
       l'APK garde son index.html EMBARQUÉ, plus ancien — sans elle, l'appareil
       principal du terrain n'affichait jamais le rappel des attestations en
       attente. On la crée ici si elle manque, avant le bouton du travailleur. */
    if (!document.getElementById('aqChip')) {
      var aq = document.createElement('a');
      aq.href = '#/suivi'; aq.className = 'aqchip'; aq.id = 'aqChip'; aq.style.display = 'none';
      aq.title = 'Attestations en attente d\'envoi'; aq.setAttribute('aria-label', 'Attestations en attente d\'envoi');
      aq.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></svg>' +
        '<span class="aqc-txt" id="aqChipTxt"></span><span class="aqc-num" id="aqChipNum"></span>';
      var wk = document.getElementById('workerChip');
      nav.insertBefore(aq, wk && wk.parentNode === nav ? wk : null);
    }
    var box = document.createElement('div');
    box.className = 'appbar-tools';
    var outils = Array.prototype.filter.call(nav.children, function (el) { return !el.classList.contains('lbl'); });
    outils.forEach(function (el) { box.appendChild(el); });
    nav.appendChild(box);
  }
  /* Hauteur réelle de la barre d'application, exposée en CSS (--appbar-h) : le
     bouton de retour des fiches se colle JUSTE dessous au défilement. Elle varie
     avec la largeur de l'écran et les pastilles affichées : un ResizeObserver la
     suit, avec l'événement resize en repli. */
  function initAppbarH() {
    var bar = $('#appbar'); if (!bar) return;
    function upd() { document.documentElement.style.setProperty('--appbar-h', bar.offsetHeight + 'px'); }
    upd();
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(upd);
      try { ro.observe(bar, { box: 'border-box' }); } catch (e) { try { ro.observe(bar); } catch (e2) {} }
    }
    window.addEventListener('resize', upd);
  }
  /* ---------- nouvelle version publiée pendant que l'app est ouverte ----------
     Un onglet (ou l'app installée) laissé ouvert garde le code chargé à son
     ouverture : une correction publiée entre-temps n'y apparaît qu'au
     rechargement — « ça marche pas » alors que c'est corrigé. On compare le
     ?v= de l'index.html en ligne à celui de la page ; plus récent → un avis
     « Recharger ». Jamais de rechargement imposé : une attestation peut être
     en cours de saisie. Pas de requête hors ligne ; au plus une vérification
     toutes les 5 min (au retour sur l'app) et toutes les 30 min. L'APK a ses
     propres mises à jour à chaud et son propre avis. */
  function initNewVersionCheck() {
    if (window.IS_APK || DEMO || !window.fetch) return;
    var tag = document.querySelector('script[src*="app.js?v="]');
    var cur = tag ? parseInt((tag.getAttribute('src').match(/\?v=(\d+)/) || [])[1], 10) : 0;
    if (!cur) return;
    var last = 0, shown = false;
    function show() {
      shown = true;
      var bar = document.createElement('div');
      bar.className = 'newver'; bar.setAttribute('role', 'status');
      bar.innerHTML = '<span class="newver-t">' + ICON.info + ' Nouvelle version du site disponible.</span>' +
        '<button type="button" class="newver-go">Recharger</button>' +
        '<button type="button" class="newver-x" aria-label="Plus tard">' + ICON.close + '</button>';
      document.body.appendChild(bar);
      bar.querySelector('.newver-go').onclick = function () { location.reload(); };
      bar.querySelector('.newver-x').onclick = function () { bar.parentNode.removeChild(bar); };
    }
    function check() {
      if (shown || document.hidden || !navigator.onLine || Date.now() - last < 5 * 60 * 1000) return;
      last = Date.now();
      // Sans paramètre : le service worker range la réponse sous ./index.html
      // (cache rafraîchi au passage) au lieu d'accumuler une entrée par appel.
      fetch('./index.html', { cache: 'no-store' })
        .then(function (r) { return r && r.ok ? r.text() : ''; })
        .then(function (t) {
          var v = parseInt((String(t).match(/\?v=(\d+)/) || [])[1], 10);
          if (v > cur && !shown) show();
        })['catch'](function () {});
    }
    setTimeout(check, 15000);
    document.addEventListener('visibilitychange', check);
    setInterval(check, 30 * 60 * 1000);
  }
  document.addEventListener('DOMContentLoaded', function () {
    initAppbarTools();   // avant tout le reste : la barre doit avoir sa structure définitive
    route(); initInstall(); initChecklistEvents(); initDisplay(); initHoverCard(); initAppbarH(); initApkNotice();
    initNewVersionCheck();
    // Contenu révisé depuis la dernière visite : l'annoncer clairement (les
    // badges « Mise à jour » restent ensuite sur les fiches concernées).
    if (updFresh) {
      setTimeout(function () {
        toast('Contenu mis à jour : ' + updFresh + ' procédure' + (updFresh > 1 ? 's' : '') +
          (updFresh > 1 ? ' révisées ou ajoutées' : ' révisée ou ajoutée') +
          ' — repère le badge « Mise à jour » dans la liste.');
      }, 900);
    }
    initQuizFeedback();   // pouce 👍/👎 + commentaire sous chaque question de quiz
    /* Attestations en attente. On RÉCONCILIE d'abord les deux supports : une
       attestation rescapée d'IndexedDB (localStorage évincé ou effacé) ou
       envoyée par le service worker pendant que l'app était fermée doit être
       prise en compte avant tout envoi. force : onLine peut mentir au réveil
       du WebView — la requête est le vrai test de connectivité. */
    aqReconcile().then(function () { renderAqChip(); aqFlush(true); });
    aqSyncRegister();   // PWA Android : envoi possible même application fermée
    /* Le service worker peut avoir envoyé une attestation PENDANT ce démarrage
       (son événement 'sync' tourne en parallèle de la page) : une seconde passe
       met la fiche, le suivi et la pastille à jour sans attendre la prochaine
       ouverture de l'app. Une seule, et bon marché (une lecture locale). */
    setTimeout(function () { aqReconcile(); }, 6000);
    progDirtyFlush(true);   // progression marquée « à pousser » pendant une panne (force : voir aqFlush)
    progPullAuto();     // et relecture serveur (profil actif, au plus toutes les 6 h)
    ptxResume();        // PDF lu hors de l'app pendant que l'app était fermée
    rosterEnsure();     // annuaire employés mis en cache pour l'autocomplétion hors-ligne
    // ---- pack hors-ligne complet, automatique et persistant ----
    // À un nouveau déploiement (?v= changé), on rouvre la vérification : le
    // pré-chargement complètera les fichiers révisés (les autres restent en cache).
    try {
      var sc = document.querySelector('script[src*="app.js?v="]');
      var m = sc && sc.src.match(/[?&]v=(\d+)/), av = m ? m[1] : '';
      if (av && localStorage.getItem('offline_ver') !== av) {
        localStorage.removeItem('offline_ready');
        localStorage.removeItem('bg_tries');   // nouveau déploiement : Background Fetch a droit à sa chance
        localStorage.removeItem('bg_watch');
        localStorage.removeItem('bg_off');
        localStorage.setItem('offline_ver', av);
      }
    } catch (e) {}
    if (!window.IS_APK) {
      persistStorage();     // le cache survit aux redémarrages sans purge
      // AUDIT d'abord : si Android a purgé le cache depuis la dernière fois, le
      // drapeau « prêt » tombe et ensureOfflinePack répare — sinon il ne ferait rien.
      auditPack().then(function () { ensureOfflinePack(); });
      window.addEventListener('online', ensureOfflinePack);          // reprise au retour du réseau
      document.addEventListener('visibilitychange', function () {    // reprise à la ré-ouverture (PWA)
        if (document.hidden) return;
        // Ré-audit (pas seulement ensureOfflinePack : lui fait confiance au
        // drapeau, or c'est pendant un passage en arrière-plan qu'Android purge
        // le cache). L'audit est local et bon marché — throttle court.
        if (Date.now() - packAuditAt > 60 * 1000) auditPack().then(function () { ensureOfflinePack(); });
        else ensureOfflinePack();
      });
      // On perd le réseau (descente sous terre ?) : avertir TOUT DE SUITE si le
      // contenu est incomplet — c'est le dernier moment où on peut encore agir.
      // offlineReady() prime (packMissing peut dater d'avant une réparation) ;
      // rien en mode DEMO / sans Cache Storage : le hors-ligne n'y existe pas.
      window.addEventListener('offline', function () {
        if (DEMO || !('caches' in window) || !('serviceWorker' in navigator)) return;
        if (!offlineReady()) {
          toast('Attention : le contenu hors-ligne est incomplet — certaines fiches pourraient manquer sous terre. Reviens sur le réseau et laisse l\'app ouverte.');
        }
      });
    }
    // Pastille d'état (barre du haut) : un clic amène à la carte hors-ligne
    // (dans l'app Android : rappel que tout est intégré).
    var pc = $('#packChip');
    if (pc) pc.onclick = function () {
      if (window.IS_APK) {
        var vName = (window.__APK_OVERRIDE && window.__APK_OVERRIDE.name) ||
          (window.APK_BUILD && window.APK_BUILD.name) || '';
        if (!rosterReady()) {
          rosterEnsure(true);
          toast('Contenu intégré, mais la liste des employés n\'est pas encore sur l\'appareil : reste sur un réseau Internet quelques secondes avant de descendre.');
          return;
        }
        toast('Tout le contenu' + (vName ? ' (' + vName + ')' : '') + ' est intégré dans l\'app — les mises à jour arrivent toutes seules quand il y a du réseau.');
        return;
      }
      if (!/^#\/(procedures|diamant|english)/.test(location.hash)) location.hash = '#/procedures';
      setTimeout(function () {
        var o = $('#offline');
        if (o && o.scrollIntoView) o.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 200);
    };
    renderPackBadge();
    // Le service worker signale la fin du Background Fetch (contenu rangé en cache).
    if ('serviceWorker' in navigator && navigator.serviceWorker.addEventListener) {
      navigator.serviceWorker.addEventListener('message', function (e) {
        if (!e || !e.data) return;
        if (e.data.type === 'offline-pack-done' || e.data.type === 'offline-pack-partial') {
          bgSetActive(false);
          verifyAll().then(function (ok) {
            if (ok) {
              bgSetTries(0); bgClearWatch(); packMissing = 0;
              try { localStorage.setItem('offline_ready', '1'); } catch (e2) {}
              renderOffline();
            } else if (!precacheBusy) {
              // Incomplet : on enchaîne (2e Background Fetch sur les manquants,
              // puis premier plan une fois les essais épuisés). Si un
              // téléchargement premier plan tourne déjà, il possède l'affichage :
              // on n'y touche pas.
              bgClearWatch();
              renderOffline();
              ensureOfflinePack();
            }
          });
        }
      });
    }
  });
})();
