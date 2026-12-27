# Alinéa : wiki personnel à recherche précise

- **Date :** 2026-12-26
- **Statut :** approuvé le 2026-12-26, choix laissés au concepteur
- **Nom :** provisoire

Les éléments marqués **[choix]** sont des décisions du concepteur, à confirmer ou à corriger. Les autres viennent de la demande ou d'une vérification.

## 1. Intention

Une base de connaissances personnelle, avec l'allure et la navigation de l'app mobile Notion, dont la recherche est la qualité principale. De paperless-ngx, on garde l'idée centrale : le texte des documents joints est extrait et cherchable.

**Réussite :** retrouver une page ou un document en tapant quelques lettres, même au milieu d'un mot, avec une faute, ou à la casse exacte.

## 2. Objectifs et limites

**Objectifs**
1. Écrire et organiser des pages imbriquées depuis un iPhone ou un PC.
2. Chercher à chaque frappe dans les pages et les pièces jointes.
3. Garder les données sur le PC, sauvegardées et exportables.

**Hors v1 :** multi-utilisateur, partage public, « Ask AI », calendrier, clavardage, bases de données de type Notion, historique des versions, édition hors ligne, récupération de courriels.

**À éviter absolument**
- Perdre du texte saisi.
- Une recherche qui n'affiche rien sans dire pourquoi.
- Reprendre le nom, le logo ou les illustrations de Notion.
- Dépendre d'un service infonuagique pour lire ses propres pages.

## 3. Approches

| Approche | Compromis | Décision |
|---|---|---|
| **A. Sur mesure, recherche SQLite intégrée** | Contrôle complet, un seul programme; correction des fautes à écrire | **Retenue par l'utilisateur** |
| B. Sur mesure, moteur de recherche séparé | Fautes gérées d'origine; un service de plus à maintenir | Écartée |
| C. Docmost | Rapide; interface et recherche imposées, recherche dans les PDF payante | Écartée |

## 4. Écrans

Aucun système de design n'existe : couleurs, espacements (multiples de 4 px), rayons et typographie sont définis une seule fois comme variables, en thème sombre et clair.

```
Accueil                         Recherche
(◐) (⌂) (📥)                    🔍 powersh        [Aa] ✕
Récents ⌄                       Tout · Pages · Documents
 💻 PowerShell                   💻 PowerShell, niveau 2
 🔐 Entra ID                       Admin › …ouvrir PowerSh ell…
Favoris ⌄                        📎 guide.pdf, p. 4
 📚 Procédures                     …module PowerSh ell requis…
Pages ⌄                    ＋    Résultats proches
 ▸ 🖥 Serveurs                     « powershell »
 (🔍)  ( Rechercher )  (✎)
```

**Accueil**
1. Barre du haut : réglages, accueil, boîte de réception.
2. Sections repliables : Récents, Favoris, Pages (arborescence).
3. Barre du bas : recherche et nouvelle page.

**Page**
1. Barre : retour, fil d'Ariane, favori, menu (déplacer, exporter, supprimer).
2. Icône et titre.
3. Éditeur à blocs.
4. Sous-pages, pièces jointes, pages qui pointent ici.

**Boîte de réception :** captures rapides (photo, fichier, note) à ranger dans une page, avec l'état du traitement. **[choix]**

**Réglages :** thème, sauvegardes, import, export, corbeille, mot de passe.

**PC :** à partir de 1024 px, l'accueil devient un panneau latéral fixe. `Ctrl+K` ouvre la recherche.

| Écran | Vide | Chargement | Erreur |
|---|---|---|---|
| Accueil | Créer une page ou importer | Squelette de liste | Message et bouton Réessayer |
| Page | Invitation à écrire | Squelette de texte | Texte conservé sur l'appareil, « Non enregistré » visible |
| Recherche | Dernières recherches; sinon « Aucun résultat » et suggestion proche | Anciens résultats gardés | Message, requête conservée |
| Boîte | « Tout est rangé » | Progression par fichier | Raison et Réessayer |

**Accessibilité :** clavier complet, focus visible, contraste WCAG 2.2 AA, cibles d'au moins 44 px, réduction des animations respectée.

## 5. Recherche

### Règles

| Saisie | Comportement |
|---|---|
| 1 ou 2 lettres | Débuts de mots |
| 3 lettres ou plus | N'importe où, y compris au milieu d'un mot |
| Plusieurs mots | Tous requis, dans n'importe quel ordre |
| `"texte exact"` | Suite exacte de caractères |
| `Aa` désactivé (défaut) | Majuscules et accents ignorés |
| `Aa` activé | Majuscules et accents respectés, aucune correction |
| `-`, `:`, `$`, `\`, `.` | Cherchés tels quels, jamais interprétés comme opérateurs |
| Moins de 3 résultats, `Aa` désactivé | Section distincte « Résultats proches » |

- Chaque frappe lance une recherche; une réponse périmée est ignorée.
- Ordre : titre exact, début du titre, ailleurs dans le titre, puis contenu. À égalité, pertinence puis date.
- Chaque résultat montre icône, titre, chemin et extrait surligné. L'ouvrir mène au bloc ou à la page du PDF.

### Fonctionnement

L'unité indexée est la page du wiki (titre et corps) ou la page d'un document. Deux mots placés dans des blocs différents d'une même page sont donc trouvés ensemble. Le bloc à afficher est repéré ensuite.

Trois index SQLite FTS5 :
1. `trigram remove_diacritics 1` : recherche normale, 3 lettres et plus.
2. `trigram case_sensitive 1` : mode `Aa`.
3. `unicode61` avec préfixes : 1 et 2 lettres. En mode `Aa`, ses candidats sont filtrés ensuite sur le texte d'origine.

Correction des fautes : distance d'édition, inversion de lettres comprise, sur le vocabulaire de l'index. Une erreur est permise de 4 à 7 lettres, deux à partir de 8.

Les index sont mis à jour dans la même transaction que la page. Une commande permet de les reconstruire.

### Mesures déjà faites

Tests en mémoire sur ce PC, avec 20 000 pages fictives :
- Recherche dans un mot : moins de 1 ms; terme présent dans toutes les pages : 22 ms.
- Débuts de mots : moins de 1 ms. `powreshell` → `powershell` et `reunoin` → `reunion` : 2 ms ou moins.
- **Limite :** le vocabulaire du second test ne comptait que 610 mots distincts. La correction des fautes doit être mesurée de nouveau sur un vocabulaire réaliste.

**Cible :** moins de 50 ms côté serveur pour 95 % des recherches, avec 20 000 pages et 100 000 mots distincts.

## 6. Pages et documents

- Éditeur : titres, listes, cases à cocher, citation, code, tableau, image, séparateur. `/` insère un bloc, `@` crée un lien vers une page.
- Un lien suit la page si elle est renommée ou déplacée.
- Enregistrement automatique environ une seconde après la dernière frappe. Chaque page porte un numéro de révision : si un autre appareil l'a modifiée, l'app garde les deux textes et demande lequel conserver.
- Suppression : corbeille pendant 30 jours. **[choix]**
- Une page ne peut pas être déplacée dans sa propre descendance.
- Pièces jointes : PDF, JPEG, PNG, WebP et HEIC, 50 Mo au maximum. **[choix]** Le HEIC est converti; si la conversion échoue, le fichier est gardé et l'erreur affichée.
- Un PDF qui contient du texte est lu directement. Une page sans texte est convertie en image, puis lue par OCR en français et en anglais.
- L'OCR s'exécute en arrière-plan, reprend après un redémarrage et ne bloque jamais l'éditeur. L'original n'est jamais modifié.
- **Import** d'un export Notion (Markdown, ZIP) : hiérarchie, texte, images et liens. **[choix]** Un rapport liste ce qui n'a pas été repris.
- **Export** complet en Markdown avec les pièces jointes.

## 7. Technique

| Élément | Choix | Raison |
|---|---|---|
| Interface | React, TypeScript, Vite | Même base que Nacre |
| Éditeur | BlockNote (MPL-2.0) | Blocs, menu `/` et liens `@` |
| Serveur | Node.js, Fastify | Même langage partout |
| Données | SQLite par `node:sqlite` | Testé ici, rien à compiler |
| PDF | unpdf et `@napi-rs/canvas` | Texte par page et rendu en image |
| OCR | Tesseract.js, langues stockées localement | Aucun document envoyé à l'extérieur |

Quatre parties indépendantes : **pages**, **recherche**, **documents** et **interface**. La recherche ne connaît que des entrées à indexer, ce qui permet de la tester seule ou de la remplacer.

Les données vivent dans `data/`, exclu de Git, à un emplacement configurable.

## 8. Accès et sécurité

- Le serveur n'écoute que sur `127.0.0.1`.
- L'iPhone passe par **Tailscale Serve**, en HTTPS et réservé aux appareils de l'utilisateur. **[choix]** L'app fonctionne ainsi à la maison comme en 5G, sans port ouvert ni mot de passe en clair sur le Wi-Fi. Tailscale n'est pas installé; l'installation et le compte reviennent à l'utilisateur.
- Un mot de passe est exigé : haché avec scrypt, témoin de session `HttpOnly` et `Secure`, essais limités.
- Requêtes SQL paramétrées, origine des requêtes vérifiée, type réel des fichiers contrôlé, noms de fichiers générés par le serveur, ZIP protégés contre les chemins piégés et la décompression abusive.
- Le wiki n'est pas un coffre-fort : mots de passe et clés restent dans 1Password.
- Sauvegarde quotidienne de la base et des fichiers, 14 copies gardées, vers un dossier configurable. **[choix]** Un autre disque est recommandé. La restauration est testée.

- Le serveur démarre à l'ouverture de session Windows par une tâche planifiée, créée par un script que l'utilisateur lance lui-même. **[choix]**

**Contrainte :** le PC doit être allumé, et la session ouverte, pour que l'iPhone accède au wiki.

## 9. Étapes

1. **Wiki et recherche :** pages, éditeur, recherche complète, mot de passe, sauvegarde, export, import Notion. Utilisable seul.
2. **Documents :** pièces jointes, extraction PDF, OCR, boîte de réception.

## 10. Vérification

- Recherche : jeu de cas fixe couvrant chaque ligne du tableau de la section 5, y compris accents, symboles et fautes.
- Performance : mesure sur le volume cible de la section 5.
- Données : conflit entre deux appareils, coupure réseau pendant la saisie, arrêt brutal, restauration d'une sauvegarde.
- Parcours complet dans un navigateur, formats 375, 768, 1280 et 1920 px, thèmes sombre et clair.

## 11. Risques

| Risque | Réponse |
|---|---|
| Confort de l'éditeur sur iPhone non vérifié | Essai sur l'appareil réel au tout début de l'étape 1 |
| BlockNote n'a pas atteint la version 1.0 | Version figée, export Markdown indépendant |
| `node:sqlite` est au stade « release candidate » | Accès isolé dans un seul module |
| OCR faible sur des photos floues | Original conservé, relance possible |

## 12. Laissé au constructeur

Structure des fichiers, schéma SQL, format de l'API, bibliothèque de tests, icônes, valeurs exactes du thème, textes de l'interface (en français).
