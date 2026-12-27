# Le Facteur

Wiki personnel pour Windows : pages imbriquées, éditeur à blocs, recherche à la lettre près et terminal PowerShell intégré. Tout reste sur le PC; l'application n'ouvre aucun port réseau.

## Installer

| Fichier (dossier `release/`) | Usage |
|---|---|
| `Le-Facteur-Installation-0.1.0.exe` | Installe l'application pour votre compte, avec raccourcis |
| `Le-Facteur-Portable-0.1.0.exe` | Se lance sans installation; environ 30 s à chaque démarrage |

Les fichiers ne sont pas signés : Windows SmartScreen peut afficher un avertissement au premier lancement.

## Utiliser

| Action | Commande |
|---|---|
| Rechercher | `Ctrl+K` |
| Terminal PowerShell | `` Ctrl+` `` |
| Insérer un bloc | `/` |
| Lien vers une page | `@` |
| Texte exact | `"entre guillemets"` |
| Respecter majuscules et accents | bouton `Aa` |

Le terminal lance PowerShell 7 s'il est présent, sinon Windows PowerShell, avec votre profil et vos droits. Le masquer ne l'arrête pas; fermer l'application, oui.

## Données et sauvegardes

Tout est dans `%APPDATA%\Le Facteur` : `data` (base et images) et `sauvegardes` (une copie par jour, 14 gardées). Désinstaller l'application ne supprime pas ce dossier. Ces sauvegardes sont sur le même disque : copiez-les ailleurs pour survivre à une panne.

Les données ne sont pas chiffrées par l'application : elles sont protégées par votre session Windows (et BitLocker, s'il est actif).

**Restaurer**, Le Facteur fermé, depuis le dossier du projet :

```powershell
$env:FACTEUR_DATA = "$env:APPDATA\Le Facteur\data"; node scripts/restore.ts "$env:APPDATA\Le Facteur\sauvegardes\facteur-AAAA-MM-JJ.db"
```

Les données remplacées sont gardées dans un dossier voisin.

## Développer

Prérequis : Node 26 ou plus récent.

```powershell
npm install
npm run desktop        # compile et ouvre l'application
npm run package        # produit les deux .exe dans release/
npm test               # serveur
npm run test:e2e       # interface
npm run test:desktop   # application Windows
npm run bench          # recherche sur 20 000 pages
```

```mermaid
flowchart LR
  UI[Interface React] -->|app://| M[Processus principal Electron]
  UI -->|IPC| T[PowerShell]
  M --> S[Routes Fastify en mémoire]
  S --> D[(SQLite et FTS5)]
```

| Dossier | Rôle |
|---|---|
| `desktop/` | Fenêtre, terminal, pont vers la page |
| `server/` | Pages, recherche, import, sauvegardes |
| `web/` | Interface |
| `shared/` | Types et règles communes |

## Limites

- L'export Markdown perd les icônes, favoris, couleurs et soulignements. Les sauvegardes gardent tout.
- L'import Notion a été testé sur des fichiers fabriqués, pas sur un vrai export.
- Images : PNG, JPEG et WebP. Les PDF et l'OCR ne sont pas encore pris en charge.
