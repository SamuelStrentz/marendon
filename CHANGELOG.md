# Macroc

## À venir
- Piste : estimer les micronutriments des produits Burger King à partir de Ciqual
- Piste : photos des repas
- Piste : récupérer les pas et les activités de la montre Suunto via Health Connect

## 0.10 — 2026-12-08 — Lot 10
### Nouveautés
- Journée entière à ne pas compter : pastille sous le total du jour, la journée sort des stats et des recommandations
- Pas du jour saisis sur l'accueil : l'objectif du jour suit les vrais pas
- Bloc « Estimé ou réalisé » dans le profil : pas, activité hors sport et sport, estimés par le profil et réalisés sur 30 jours
- Scan d'un code-barres inconnu : proposition de créer sa fiche, reconnue au scan suivant
- Code-barres des fiches créées à la main transmis à Reflex
- Envoi à Reflex en double, quand on a mangé la même chose à deux (quantités × 2)
- Catalogue partagé avec le foyer Reflex : recettes, aliments perso et produits scannés communs à tout le foyer
- Rappels par notification à 8 h et 20 h via un relais Cloudflare gratuit
- Douze nouvelles phrases pour le mode chambreur

## 0.9 — 2026-12-02 — Lot 9
### Nouveautés
- Envoi de repas à Reflex comme demande de sortie de stock
- Choix par repas entier ou aliment par aliment, sur plusieurs jours
- Recettes envoyées en ingrédients, au prorata de la portion mangée
- Boissons servies par format envoyées en ml
- Notification du foyer Reflex par le relais de notifications
- Marque « Envoyé à Reflex » sur le repas, avec l'état de la demande (en attente, validé, refusé)
- Confirmation avant de renvoyer un repas déjà envoyé

## 0.8 — 2026-12-02 — Lot 8
### Nouveautés
- Synchronisation Firebase dans le même projet que Reflex, données sous macroc_users
- Connexion Google identique à Reflex
- Envoi automatique des données du téléphone à la première connexion, sans doublon
- Sauvegarde et import JSON qui ajoutent sans doublon
- Fonctionnement hors ligne conservé, SDK Firebase gardé en cache

## 0.7 — 2026-12-02 — Lot 7
### Nouveautés
- Nouveau nom : Macroc
- Carte Burger King complète
- Nutriments cliquables sur l'accueil
- Phrases taquines plus longues
### Correctifs
- Case « toute la table » retirée de la recherche
- Collision entre les identifiants Burger King et ceux des aliments perso
- Tuiles qui débordaient de l'écran

## 0.6 — 2026-12-01 — Lot 6
### Nouveautés
- Micronutriments affichés en pastilles vert, orange et rouge selon les seuils
- Rétinol ajouté aux micronutriments
### Correctifs
- Identifiants des nutriments gardés stables lors de l'ajout d'un nouveau nutriment

## 0.5 — 2026-11-30 — Lot 5
### Nouveautés
- Origine de chaque nutriment dans le détail d'un repas
- Phrases taquines quand on dépasse

## 0.4 — 2026-11-30 — Lot 4
### Nouveautés
- Saisie en parts
- Partage de recettes par export et import
- Jauge rouge en cas de dépassement
- Inversion restant et consommé
### Correctifs
- Déploiement GitHub Pages remis en workflow deploy.yml en deux étapes
- Service worker qui servait d'anciens fichiers

## 0.3 — 2026-11-29 — Lot 3
### Nouveautés
- Activités sportives
- Recommandations
- Création d'aliment perso
- Profil en sections repliables
- Nouvelles mensurations
- Onglet Stats

## 0.2 — 2026-11-28 — Lot 2
### Nouveautés
- Nom « Lo Marendon! » et logo de pain
- Bandeau en haut de l'écran
- Standards de petit-déjeuner
- Couleurs des macros
- Aliments ajoutés surlignés en vert
- Animation à l'ajout d'un aliment
- Éditeur de recettes sur l'écran de gauche
### Correctifs
- Aliments barrés supprimés
- Logo décalé
- Masques et graphiques cassés par le style des SVG

## 0.1 — 2026-11-27 — Lot 1
### Nouveautés
- Accueil avec le total calorique du jour et les tuiles de repas
- Pastille pour compter ou non un repas dans le total
- Page repas avec recherche dans Ciqual et scan Open Food Facts
- Boissons standards pour la Beuverie
- Profil métabolique complet (BMR Mifflin, NEAT, EAT, EPOC, TEF, PAL, TDEE)
- Changement d'écran par swipe
