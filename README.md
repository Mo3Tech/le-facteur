<div align="center">

<img src="desktop/assets/icon.png" width="112" alt="">

# Le Facteur

**Votre base de connaissances, livrée à la lettre près.**

Wiki personnel pour Windows : éditeur à blocs façon Notion, recherche exacte en quelques millisecondes
et terminal PowerShell intégré. Tout reste sur votre PC.

![Windows 11](https://img.shields.io/badge/Windows-11-2b4fd0)
![Electron 45](https://img.shields.io/badge/Electron-45-2b4fd0)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-2b4fd0)
![SQLite FTS5](https://img.shields.io/badge/SQLite-FTS5-2b4fd0)
![Licence MIT](https://img.shields.io/badge/licence-MIT-2b4fd0)

[Fonctions](#fonctions) · [Installation](#installation) · [Utilisation](#utilisation) · [Architecture](#architecture) · [Sécurité](#sécurité-et-confidentialité) · [Développement](#développement)

<img src="docs/images/page-sombre.png" width="820" alt="Une page du wiki en thème sombre : panneau latéral translucide bleu royal et contenu à blocs">

</div>

> *Le Facteur is a local-first personal wiki for Windows: a Notion-style block editor, letter-exact full-text search, live-merging tabs and an embedded PowerShell terminal. The interface and the documentation are in French.*

## Pourquoi

Les outils de prises de notes cherchent souvent « à peu près ». Quand on note des commandes, des noms de serveurs ou des numéros de VLAN, à peu près ne suffit pas.

Le Facteur part de la recherche : une seule lettre trouve déjà les mots qui commencent ainsi, trois lettres suffisent au milieu d'un mot, et l'on peut exiger la casse et les accents exacts. Le reste suit la même idée : rapide, local, sans compte.

## Fonctions

| | |
|---|---|
| 🔎 **Recherche à la lettre près** | Début de mot dès la première lettre, milieu de mot dès trois lettres, avec ou sans accents. Mode exact `Aa`, phrases entre guillemets, proposition en cas de faute de frappe. |
| 📝 **Éditeur à blocs** | Titres, listes, cases à cocher, citations, code, tableaux et images. `/` insère un bloc, `@` crée un lien vers une page. |
| 🗂️ **Pages imbriquées** | Favoris, pages récentes, icônes, déplacement, rétroliens et corbeille de 30 jours. |
| 🔀 **Édition fusionnée** | La même page ouverte dans plusieurs onglets se met à jour en direct. Aucun conflit à résoudre, même après une coupure. |
| 💻 **Terminal PowerShell** | Votre PowerShell, avec votre profil, dans un panneau de l'application. |
| 📦 **Import et export** | Import d'un export Notion (Markdown, ZIP), export complet en Markdown. |
| 🛟 **Sauvegarde quotidienne** | Une copie par jour, 14 gardées, vérifiées à la restauration. |
| 🪟 **Verre translucide** | Teinte bleu royal, thèmes clair et sombre, respect du réglage Windows de réduction de transparence. |

<table>
<tr>
<td width="50%"><img src="docs/images/recherche.png" alt="Résultats de recherche avec le terme surligné"><br><sub>Recherche avec extrait surligné</sub></td>
<td width="50%"><img src="docs/images/terminal.png" alt="Terminal PowerShell ouvert sous une page"><br><sub>PowerShell sous la page ouverte</sub></td>
</tr>
</table>

## Performances

Mesurées avec `npm run bench` sur 20 000 pages et 119 358 mots distincts, sur un PC de bureau :

| Recherche | Médiane | 95 % des cas |
|---|---:|---:|
| Une lettre | 2,8 ms | 4,3 ms |
| Mot courant | 4,6 ms | 7,7 ms |
| Milieu de mot | 6,2 ms | 21,9 ms |
| Deux mots | 8,8 ms | 32,1 ms |
| Mot avec faute de frappe | 11,0 ms | 20,2 ms |
| **Toutes confondues** | **3,8 ms** | **17,8 ms** |

Le banc échoue si un type de recherche dépasse 50 ms au 95e centile.

## Installation

### Télécharger

Depuis la page [**Releases**](https://github.com/Mo3Tech/le-facteur/releases/latest) :

| Fichier | Usage |
|---|---|
| `Le-Facteur-Installation-<version>.exe` | **Recommandé.** Installe pour votre compte, avec raccourcis, sans droits d'administrateur |
| `Le-Facteur-Portable-<version>.exe` | Sans installation, mais 10 à 30 s à chaque démarrage |

> [!NOTE]
> Les exécutables ne sont pas signés : Windows SmartScreen peut afficher un avertissement au premier lancement.
> Pour vérifier un fichier, comparez `Get-FileHash <fichier>` à l'empreinte SHA-256 donnée dans les notes de version.

### Depuis les sources

Prérequis : Windows 11 (x64) et [Node.js](https://nodejs.org) 26 ou plus récent. Depuis le dossier du projet :

```powershell
npm install
npm run desktop        # compiler et ouvrir
npm run package        # produire les .exe dans release/
```

## Utilisation

| Action | Commande |
|---|---|
| Rechercher | `Ctrl` + `K` |
| Ouvrir ou masquer le terminal | `` Ctrl + ` `` |
| Insérer un bloc | `/` |
| Lier une page | `@` |
| Annuler | `Ctrl` + `Z` |

### Syntaxe de recherche

| Saisie | Trouve |
|---|---|
| `reseau` | Réseau, réseaux, RÉSEAU |
| `oxmo` | Pr**oxmo**x |
| `vlan proxmox` | Les pages qui contiennent les deux |
| `"vlan 20"` | Cette suite exacte de mots |
| `Aa` activé | Casse et accents exacts |

### Venir de Notion

1. Dans Notion : **Exporter**, format **Markdown & CSV**, sous-pages incluses.
2. Dans Le Facteur : **Réglages → Importer un fichier ZIP**.
3. Lire le rapport : il liste ce qui n'a pas été repris.

Tout arrive sous une page « Import du… ». Vos pages existantes ne changent pas.

## Données et sauvegardes

```text
%APPDATA%\Le Facteur
├── data
│   ├── facteur.db        base SQLite : pages, index, documents
│   └── files             images
└── sauvegardes           une copie par jour, 14 gardées
```

Désinstaller l'application ne supprime pas ce dossier.

> [!IMPORTANT]
> Les sauvegardes sont sur le même disque que le wiki. Copiez-les ailleurs pour survivre à une panne.

**Restaurer**, application fermée, depuis le dossier du projet :

```powershell
$env:FACTEUR_DATA = "$env:APPDATA\Le Facteur\data"; node scripts/restore.ts "$env:APPDATA\Le Facteur\sauvegardes\facteur-AAAA-MM-JJ.db"
```

La copie est vérifiée avant d'être utilisée, et les données remplacées sont gardées dans un dossier voisin.

## Architecture

```mermaid
flowchart LR
  subgraph Fenêtre
    UI[Interface React] --> E[Éditeur BlockNote]
    E --> Y[Document Yjs]
    X[xterm.js]
  end
  subgraph Processus principal
    S[Routes Fastify en mémoire]
    P[PowerShell via ConPTY]
    D[(SQLite + FTS5)]
  end
  UI -- "app:// (aucun port)" --> S
  Y -- modifications --> S
  X -- IPC --> P
  S --> D
```

| Choix | Raison |
|---|---|
| **Protocole `app://` au lieu d'un serveur local** | Aucun port ouvert : aucun autre programme ne peut joindre le wiki par le réseau. |
| **Index trigramme FTS5** | Trouve un fragment de trois lettres ou plus au milieu d'un mot. Un index de mots prend le relais pour une ou deux lettres. |
| **Documents Yjs** | Des modifications concurrentes fusionnent dans n'importe quel ordre, et répéter un envoi est sans effet. |
| **`node:sqlite`** | SQLite fourni par Node : aucun module de base de données à compiler. |
| **TypeScript exécuté directement** | Node lit les fichiers `.ts` du serveur sans étape de compilation. |

### Comment les modifications fusionnent

```mermaid
sequenceDiagram
  participant A as Onglet A
  participant B as Onglet B
  participant S as Serveur
  A->>B: frappe (BroadcastChannel)
  B->>A: frappe (BroadcastChannel)
  A->>S: ce que le serveur n'a pas
  S-->>A: ce que A n'a pas
  Note over S: blocs, titre et index<br/>déduits du document fusionné
```

Tant que le serveur n'a pas confirmé, chaque onglet garde sa propre copie locale. Elle est fusionnée automatiquement à la prochaine ouverture. Détails : [conception de l'édition fusionnée](docs/superpowers/specs/2026-12-27-edition-fusionnee-design.md).

## Sécurité et confidentialité

- **Aucun port réseau, aucun compte, aucune télémétrie** ajoutée par l'application.
- L'interface s'exécute dans un bac à sable, sans accès à Node.js, avec une politique de contenu (CSP) stricte.
- Les liens externes s'ouvrent dans votre navigateur, jamais dans l'application.
- Les requêtes SQL sont paramétrées; les images importées sont vérifiées selon leur contenu, pas leur extension.
- Le terminal n'accepte que les commandes venant de la fenêtre de l'application.

**À savoir :** les données ne sont pas chiffrées par l'application. Elles sont protégées par votre session Windows, et par BitLocker s'il est actif. Le terminal a les mêmes droits que vous.

## Développement

```powershell
npm test               # serveur, recherche, synchronisation
npm run build
npm run test:e2e       # interface, dans Chromium
npm run build:desktop
npm run test:desktop   # application Windows
npm run lint
npm run bench          # recherche sur 20 000 pages
```

Les tests d'interface demandent Chromium une première fois : `npx playwright install chromium`.

| Dossier | Rôle |
|---|---|
| [`desktop/`](desktop) | Fenêtre, terminal et pont vers l'interface |
| [`server/`](server) | Pages, documents, recherche, import, export et sauvegardes |
| [`web/`](web) | Interface React |
| [`shared/`](shared) | Types et règles communes |
| [`tests/`](tests) | Tests serveur, interface et application |
| [`docs/`](docs) | Conception et décisions |

## Dépannage

| Symptôme | Solution |
|---|---|
| « Windows a protégé votre ordinateur » | L'exécutable n'est pas signé. **Informations complémentaires → Exécuter quand même**, si vous l'avez compilé vous-même ou si vous faites confiance à sa source. |
| La version portable tarde à s'ouvrir | Normal : elle se décompresse à chaque lancement. Préférez l'installateur. |
| Le terminal ouvre Windows PowerShell 5.1 | PowerShell 7 (`pwsh`) est introuvable dans le `PATH`. |
| « Non enregistré » reste affiché | Le texte est gardé localement et renvoyé toutes les 5 secondes. |
| « Base créée par une version plus récente » | Mettez l'application à jour. |

## Limites connues

- Windows 11 x64 seulement, pour une personne : il n'y a ni comptes ni partage de pages.
- Deux navigateurs différents ne se voient pas en direct : ils se synchronisent à l'enregistrement et au retour sur l'onglet.
- Titre, icône et favori ne fusionnent pas lettre par lettre : la dernière modification gagne.
- L'export Markdown perd les icônes, favoris, couleurs et soulignements. Les sauvegardes gardent tout.
- L'import Notion a été testé sur des fichiers fabriqués, pas encore sur un vrai export.

## Feuille de route

- [x] Pages, éditeur et recherche
- [x] Application Windows et terminal
- [x] Édition fusionnée entre onglets
- [ ] Documents PDF et bureautiques, avec OCR
- [ ] Boîte de réception pour classer les nouveaux documents
- [ ] Exécutables signés

## Licence

[MIT](LICENSE) © 2026 Mo3Tech. Les bibliothèques utilisées gardent leur propre licence.

## Remerciements

Construit avec [BlockNote](https://www.blocknotejs.org) (MPL-2.0), [Yjs](https://yjs.dev), [Electron](https://www.electronjs.org), [React](https://react.dev), [Fastify](https://fastify.dev), [xterm.js](https://xtermjs.org), [node-pty](https://github.com/microsoft/node-pty) et [SQLite](https://sqlite.org).

Projet indépendant, sans lien avec Notion Labs ni Microsoft.
