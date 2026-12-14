# HOLOCOTE · la cote quotidienne des cartes à collectionner

Dashboard quotidien du marché des cartes Pokémon aux **États-Unis** (TCGplayer, en $) et en **Europe** (Cardmarket, en €), mis à jour automatiquement chaque jour.

- Indice global du marché (base 100), par marché et par tranche de prix
- Top hausses et top baisses sur 1, 7 ou 30 jours
- Classement des cartes les plus chères, avec recherche
- Tranches de prix : 0–100, 100–1 000, plus de 1 000
- Prix en dollars et en euros (taux de change BCE du jour)
- Filtres : prix minimum, liquidité minimum, masquage des anomalies

Données : [API TCGdex](https://tcgdex.dev) (gratuite, sans clé), images complémentaires issues des données ouvertes [Pokémon TCG API](https://github.com/PokemonTCG/pokemon-tcg-data), et [Frankfurter](https://frankfurter.dev) pour le taux de change.

## Comment ça marche

| Élément | Rôle |
|---|---|
| `.github/workflows/update.yml` | Tous les jours à 14 h 17 UTC, GitHub lance la mise à jour puis publie le site |
| `scripts/update.py` | Télécharge les prix des ~24 000 cartes (≈ 5 min), calcule variations et indice |
| `data/history/AAAA-MM-JJ.csv` | Un fichier de prix par jour, conservé dans le dépôt (sert aux variations) |
| `data/cards_meta.json` | Nom, extension, image de chaque carte |
| `data/fx.json` | Taux de change USD → EUR de chaque jour |
| `data/alt_images.json`, `data/lang_images.json` | Images de secours quand TCGdex n'a pas d'image (sinon, image de remplacement) |
| `site/` | Le site publié sur GitHub Pages (`site/data/` est généré automatiquement) |

## Opérations courantes

- **Forcer une mise à jour maintenant** : onglet **Actions** → « Mise à jour quotidienne et déploiement » → **Run workflow**.
- **Changer l'heure de mise à jour** : modifier la ligne `cron` dans `.github/workflows/update.yml` (heure UTC).
- **Changer les filtres par défaut** : en haut de `site/app.js`, ligne `DEFAULTS`.
- **Changer les seuils d'anomalie ou de l'indice** : en haut de `scripts/update.py`.

## Méthode

- **Prix US** : prix de marché TCGplayer de la variante de référence (Holo, sinon Normale, sinon Unlimited / 1re édition / Reverse).
- **Prix EU** : prix tendance Cardmarket.
- **Liquidité (0–100)** : TCGdex ne fournit pas de volume de ventes ; ce score le remplace (ventes récentes à 24 h / 7 j / 30 j, prix de marché issu des ventes, cohérence entre offre la plus basse et prix de marché).
- **Anomalies** : écart US/EU supérieur à ×3, ou même produit de marché rattaché à plusieurs cartes.
- **Indice** : chaîné jour après jour, pondéré par les prix, sur les cartes ≥ 1 (devise du marché), liquidité ≥ 50, hors anomalies et hors variations journalières supérieures à ×3.

Données indicatives, sans garantie ; ce n'est pas un conseil d'investissement. Projet indépendant, non affilié ni approuvé par The Pokémon Company, Nintendo, TCGplayer ou Cardmarket. Le nom, le logo et les illustrations du site sont originaux.
