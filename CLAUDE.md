# Procédures de forage MRI — consignes pour Claude

Site 100 % statique (vanilla JS, aucune compilation), déployé sur GitHub Pages
depuis `main`. Le contenu est mis en cache hors-ligne par un service worker :
sans bump de version, les appareils gardent l'ancienne version à jamais.

## Règle obligatoire : TOUJOURS mettre à jour la version du site

À chaque modification d'un fichier servi (HTML, CSS, JS, données, images…),
lancer `node bump-version.js` avant le commit final. Le script synchronise en
une commande :

- les `?v=NNN` de cache-busting dans `index.html` ;
- la version `vX.YY` et la date affichées au pied de page ;
- `VERSION = 'mri-proc-vNN'` dans `service-worker.js`.

Ne jamais éditer ces numéros à la main (ils doivent bouger ensemble), et un
seul bump par lot de changements — pas un par commit.

## Synchronisation Airtable (PDF officiels)

Le workflow `.github/workflows/airtable-sync.yml` exécute `sync-airtable.js`
toutes les heures : si un PDF a été remplacé dans Airtable (base « Documents »,
table « Procédures »), il met à jour `pdf/`, `images/pages/`, `pages.js`,
`pdftext.js` et la `date_revision` de la fiche, PUIS fait lui-même le bump de
version et le redéploiement. Ne pas éditer `.github/airtable/state.json` à la
main (empreintes des pièces jointes, maintenu par le workflow). L'app affiche
un badge « Mise à jour » sur toute fiche dont la `date_revision` change — c'est
donc elle qu'il faut mettre à jour quand on révise une fiche à la main. Voir
`AIRTABLE-SYNC.md`.

## Vidéos et audios de formation

Registre : `medias.js` (`window.MEDIAS`, par id de fiche) ; fichiers dans
`videos/`, `audio/` (aperçus `images/videos/`). Le propriétaire en ajoute
depuis l'app (page `#/medias`, jeton GitHub sur son appareil) : l'envoi est
déposé sur la branche `media-incoming`, puis le workflow
`.github/workflows/media-ingest.yml` (`media-ingest.js`, ffmpeg) compresse,
met à jour `medias.js`, bump la version et redéploie. Ne pas éditer
`.github/media/log.json` à la main. Un média ajouté ici à la main va aussi
dans `medias.js` (pas dans les data*.js).

## Publication : automatique (demande du propriétaire)

Une fois un lot terminé et vérifié (`node --check`, tests, bump de version),
le fusionner dans `main` et pousser SANS redemander : c'est ce qui publie le
site (GitHub Pages). Si `main` a avancé (commits « Sync Airtable »), fusionner
d'abord `main` dans la branche. Vérifier ensuite que le workflow « Deploy
static content to Pages » se termine en succès, et le dire.

## Autres vérifications avant de pousser

- `node --check` sur chaque fichier JS modifié.
- Si des `<script>` sont ajoutés/retirés d'`index.html` : mettre à jour la
  liste `APP_FILES` d'`app.js` ET la liste CORE de `service-worker.js`.
- Tester le rendu mobile (~412 px de large) : la barre d'app et les listes ne
  doivent jamais déborder horizontalement.

## Outil 3D du plancher (PRO-DD-ST-003)

Choix du propriétaire (2026-12-10) : le bouton principal « Voir en 3D » ouvre
`#/3d/pro-dd-st-003/visite`, la Visite-Plancher-MRI (dernière version publiée)
dans un cadre plein écran, et choisit pour lui « Construire le plancher » (18
étapes) sur sa première page (`P3D_VISITE` dans `app.js` ; même origine
github.io, sinon l'accueil de la visite reste affiché). Le second bouton
« 3D hors ligne » ouvre l'outil décrit ci-dessous.


Bouton « Voir en 3D » de la fiche → route `#/3d/pro-dd-st-003`, module
`plancher-3d/outil.js` chargé à la demande (three.js copié dans
`vendor/three/`, pas de CDN). Textes et cadrages : `plancher-3d/etapes.js`.
Le modèle (`plancher.glb`) et `plancher-etiquettes.json` viennent du dépôt
pieces-3d : `node scripts/export-plancher-app.mjs plancher.glb plancher-etiquettes.json`.
Après un réexport, monter leur `?v=` dans `outil.js` (MODELE, ETIQUETTES) :
ils sont gardés dans le cache persistant des médias du service worker.
`outil.js` et `etapes.js` suivent le `?v=` du site (bump-version suffit).
Écran « Variante : 6 × 6 de 8 pi » (après l'étape 11) : pièces de 8 pi et
pièces de 16 pi remplacées marquées dans le .glb par l'export (fonctions
variante8, jonction8, variante8Sec2 de pieces-3d, branche
plancher-montage-pieces tant qu'elle n'est pas sur main).
