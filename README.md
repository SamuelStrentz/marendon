# Macroc

Les macros… et le croc dans la tartine.

PWA perso de suivi des calories, macros et micronutriments, sans IA et 100 % hors ligne.

- Données : table Ciqual 2025 (Anses), avec un catalogue simplifié d'aliments crus ; produits scannés via Open Food Facts.
- Stockage : base SQLite sur le téléphone (IndexedDB) ; synchro Firebase facultative (même projet que Reflex, données sous `macroc_users/{uid}`).
- Sauvegarde : export .db (remplace tout à l'import) et export JSON (ajoute sans doublon à l'import), depuis Profil → Données.

## Mise en ligne
1. Déposer tout le contenu du zip à la racine du dépôt.
2. Settings → Pages → Source : **GitHub Actions** (le fichier `.github/workflows/deploy.yml` publie à chaque envoi).
3. Ouvrir l'adresse GitHub Pages dans Chrome Android → menu ⋮ → « Installer l'application ».

## Synchro Firebase (facultative)
1. Copier `js/firebase-config.js` de Reflex dans `js/` (ce fichier n'est jamais livré dans les zips). Sans ce fichier, ou avec `firebaseConfig = null`, l'appli reste en mode local.
2. Ajouter aux règles Firestore le bloc `macroc_users` (voir ci-dessous), sans toucher aux blocs `reflex_` ni à ceux d'Ostel.
3. Au premier lancement connecté, les données déjà saisies sur le téléphone partent automatiquement sur le compte Google, sans doublon.

```
match /macroc_users/{uid}/{document=**} {
  allow read, write: if request.auth != null && request.auth.uid == uid;
}
// Catalogue partagé (recettes, aliments perso, produits scannés) : membres du foyer Reflex
match /macroc_foyers/{foyer}/{document=**} {
  allow read, write: if request.auth != null
    && get(/databases/$(database)/documents/reflex_users/$(request.auth.uid)).data.foyer == foyer;
}
```

Quand le compte appartient à un foyer Reflex, le catalogue (`aliments`) vit sous `macroc_foyers/{foyer}/aliments` ; le journal et le profil restent personnels.

## Rappels 8 h / 20 h
Worker Cloudflare « macroc-rappels » (fichier livré à part, pas dans le dépôt) : liaison KV `RAPPELS`, déclencheur cron `0 6,7,18,19 * * *`, variable facultative `ORIGINE`. Son adresse se saisit dans Profil → Rappels.

## Envoi à Reflex
Accueil → « Envoyer des repas à Reflex » (mode synchronisé seulement) : on coche des repas, ou aliment par aliment ; une recette part en ingrédients au prorata. La demande est écrite dans `reflex_foyers/{foyer}/demandes/{id}` (foyer lu dans `reflex_users/{uid}`), le foyer est prévenu par le relais de notifications de Reflex, et le repas garde la marque « Envoyé à Reflex » avec l'état de la demande.

Modèle : `jours/{AAAA-MM-JJ}` (repas cochés, éléments consommés avec clé d'aliment, code Ciqual, EAN, nom et quantité ; activités ; mesures ; marques d'envoi à Reflex), `aliments/{clé}` (scannés, perso, recettes), `reglages/profil`.
