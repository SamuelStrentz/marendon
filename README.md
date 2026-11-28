# Lo Marendon!

Le « marendon », c'est le casse-croûte aux champs en franco-provençal.

PWA perso de suivi des calories, macros et micronutriments, sans IA et 100 % hors ligne.

- Données : table Ciqual 2025 (Anses), avec un catalogue simplifié d'aliments crus ; produits scannés via Open Food Facts.
- Stockage : base SQLite sur le téléphone (IndexedDB), avec export/import depuis le profil.

## Mise en ligne
1. Déposer tout le contenu du zip à la racine du dépôt.
2. Settings → Pages → Source : **GitHub Actions** (le fichier `.github/workflows/deploy.yml` publie à chaque envoi).
3. Ouvrir l'adresse GitHub Pages dans Chrome Android → menu ⋮ → « Installer l'application ».
