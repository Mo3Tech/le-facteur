# Alinéa, étape 1 : plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un wiki personnel utilisable seul, avec pages imbriquées, éditeur à blocs et recherche à la lettre près.

**Architecture:** Un serveur Node unique sert l'API et l'interface. SQLite contient les pages et trois index FTS5, mis à jour dans la même transaction. L'interface React ne parle qu'à l'API.

**Tech Stack:** Node 26, TypeScript, Fastify 5, `node:sqlite`, React 19, Vite 8, BlockNote 0.59.0, `node --test`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-wiki-recherche-design.md`

## Global Constraints

- Le serveur écoute sur `127.0.0.1` seulement. Port par défaut : 4310.
- Données dans `data/` (variable `ALINEA_DATA`), exclu de Git.
- BlockNote figé à `0.59.0` exactement. Aucun paquet `@blocknote/xl-*`.
- `node:sqlite` n'est importé que dans `server/db.ts`.
- Aucun appel réseau vers l'extérieur à l'exécution. Aucun nom, logo ou dessin de Notion.
- Interface en français. Espacements multiples de 4 px, cibles d'au moins 44 px, WCAG 2.2 AA.
- Couleurs, rayons et tailles viennent uniquement de `web/theme.css`.
- Recherche : 95 % des requêtes sous 50 ms avec 20 000 pages et 100 000 mots distincts.
- Commits : Conventional Commits.

## Review Focus

1. Accents décomposés (NFD, fréquents dans les fichiers venus d'Apple) : `Réunion` est trouvé quelle que soit la forme. → Tâche 2
2. Requête faite seulement de symboles ou de guillemets non fermés : jamais d'erreur 500. → Tâche 2
3. Coupure réseau pendant la saisie, puis fermeture de l'onglet : le texte est proposé à la réouverture. → Tâche 7
4. Page supprimée qui a des sous-pages ou qui est ciblée par des liens : la branche entière va à la corbeille et le lien indique « page supprimée ». → Tâches 1 et 7
5. Export Notion avec deux pages de même titre ou des chemins très longs : aucune page écrasée. → Tâche 9

## Structure

```
shared/types.ts          Types communs au serveur et à l'interface
server/db.ts             Ouverture, migrations, transaction
server/pages.ts          Pages, arbre, corbeille, liens, révisions
server/blocks.ts         Blocs BlockNote vers texte et liens
server/search/           normalize.ts, query.ts, index.ts, typo.ts, snippet.ts
server/auth.ts           Mot de passe et sessions
server/files.ts          Images des pages
server/backup.ts         Sauvegarde et restauration
server/transfer/         markdown.ts, export.ts, import.ts
server/app.ts, main.ts   Routes HTTP, démarrage
web/                     theme.css, api.ts, ui/, home/, editor/, search/, settings/
tests/server, tests/e2e  Tests
scripts/                 bench-search.ts, Register-AlineaTask.ps1
```

---

### Tâche 1 : Base de données et pages

**Files:** Create `package.json`, `tsconfig.json`, `.gitignore`, `shared/types.ts`, `server/db.ts`, `server/pages.ts`, `server/blocks.ts` · Test `tests/server/pages.test.ts`

**Interfaces — Produces:**
```ts
type Block = { id: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: Block[] }
type PageMeta = { id: string; parentId: string | null; title: string; icon: string | null; favorite: boolean; position: number; updatedAt: number; openedAt: number | null }
type Page = PageMeta & { blocks: Block[]; revision: number }
openDb(path: string): Db            // Db.tx<T>(fn: () => T): T
blocksToText(blocks: Block[]): string          // une ligne par bloc
blockLines(blocks: Block[]): { blockId: string; text: string }[]
linkedPageIds(blocks: Block[]): string[]       // contenu { type: 'pageLink', props: { pageId } }
class PageStore {
  constructor(db: Db, onChange?: (id: string) => void)  // appelé dans la transaction
  create(i: { parentId?: string; title?: string; icon?: string; blocks?: Block[] }): Page
  get(id: string): Page | null
  tree(): PageMeta[]; recents(limit: number): PageMeta[]; backlinks(id: string): PageMeta[]
  update(id: string, revision: number, p: { title?: string; icon?: string | null; favorite?: boolean; blocks?: Block[] }): Page  // ConflictError(current: Page)
  move(id: string, parentId: string | null, position: number): void  // CycleError
  trash(id: string): string[]; restore(id: string): void; trashed(): PageMeta[]; purge(before: number): number
}
```

- [ ] **Étape 1 :** `git init`, `package.json` (`type: module`, Node >= 26), dépendances, puis commit de la conception et du plan.
- [ ] **Étape 2 :** Écrire les tests qui échouent :
  - `update avec une révision périmée` : lance `ConflictError`, dont `current.revision === 2`; le contenu enregistré ne change pas.
  - `déplacer une page dans sa descendance` : lance `CycleError`.
  - `trash` d'un parent renvoie les identifiants de toute la branche; `tree()` ne les contient plus; `restore` les ramène toutes.
  - `restore` d'une page dont le parent est encore à la corbeille : `parentId === null`.
  - `purge` ne supprime que les pages mises à la corbeille avant la date donnée.
  - `backlinks` suit un `pageLink` et reste juste après un renommage.
  - `blocksToText` lit les blocs imbriqués, les tableaux et le code.
- [ ] **Étape 3 :** `node --test tests/server/pages.test.ts` → échec, module introuvable.
- [ ] **Étape 4 :** Implémenter. WAL et clés étrangères activés; identifiants par `crypto.randomUUID()`.
- [ ] **Étape 5 :** Même commande → tout passe. Commit `feat: add page store`.

### Tâche 2 : Recherche exacte et par fragments

**Files:** Create `server/search/{normalize,query,index,snippet}.ts` · Test `tests/server/search.test.ts`

**Interfaces — Consumes:** `Db`, `PageStore`, `blockLines`. **Produces:**
```ts
fold(s: string): string    // NFD sans diacritiques, minuscules
type Term = { text: string; phrase: boolean }
parseQuery(q: string): Term[]
type Hit = { kind: 'page'; pageId: string; title: string; icon: string | null; path: string[]; blockId: string | null; snippet: { text: string; match: boolean }[] }
type SearchResult = { hits: Hit[]; near: { term: string; hits: Hit[] } | null; tookMs: number }
class SearchIndex {
  constructor(db: Db)
  put(pageId: string): void; remove(pageId: string): void; rebuild(): void
  search(q: string, o: { exact: boolean; limit?: number }): SearchResult   // limit 30
}
```

- [ ] **Étape 1 :** Écrire un tableau de cas `[requête, exact, titres attendus]` sur un corpus fixe : « PowerShell : Get-ADUser -Filter », « le powershell de base », « Réunion réseau du mardi », « Règle pare-feu VLAN 20 », « Chemin C:\Temp\$env ».

| Requête | `exact` | Attendu |
|---|---|---|
| `p` | non | les deux PowerShell, Règle pare-feu |
| `ADUs` | non | Get-ADUser |
| `reunion` | non | Réunion |
| `reunion` | oui | aucun |
| `Ré` | oui | Réunion |
| `PowerSh` | oui | Get-ADUser seulement |
| `mardi réseau` | non | Réunion |
| `"réseau du"` | non | Réunion |
| `"du réseau"` | non | aucun |
| `-Filter` | non | Get-ADUser |
| `C:\Temp\$` | oui | Chemin |
| `"` , `***`, `AND`, 2 000 caractères | les deux | aucune exception |

- [ ] **Étape 2 :** Ajouter : titre en NFD trouvé par une requête NFC et l'inverse; deux mots dans des blocs différents trouvés ensemble; ordre titre exact, début du titre, titre, contenu; page à la corbeille absente, puis présente après `restore`; extrait dont les segments `match` recomposent la requête; `blockId` du bon bloc; `rebuild()` donne les mêmes résultats.
- [ ] **Étape 3 :** `node --test tests/server/search.test.ts` → échec.
- [ ] **Étape 4 :** Implémenter. Le texte est stocké en NFC. Chaque terme choisit son index : trigramme à partir de 3 caractères, préfixe `unicode61` sinon. Les ensembles d'identifiants sont croisés. Un terme court sans lettre ni chiffre est vérifié sur le texte des candidats des autres termes; s'il est seul, le résultat est vide. En mode exact, chaque candidat est vérifié par `includes` sur le texte d'origine.
- [ ] **Étape 5 :** Brancher `SearchIndex` sur `onChange`. Test : une erreur d'indexation annule aussi l'écriture de la page.
- [ ] **Étape 6 :** Les deux fichiers de tests passent. Commit `feat: add letter-level search`.

### Tâche 3 : Fautes de frappe et performance

**Files:** Create `server/search/typo.ts`, `scripts/bench-search.ts` · Test `tests/server/typo.test.ts`

**Interfaces — Produces:** `distance(a: string, b: string, max: number): number` (inversion = 1) · `class Vocabulary { constructor(db: Db); nearest(term: string): string | null; invalidate(): void }`

- [ ] **Étape 1 :** Tests : `powreshell`→`powershell`, `reunoin`→`reunion`, `entar`→`entra`; `abc` (3 lettres)→`null`; 1 erreur permise de 4 à 7 lettres, 2 à partir de 8; `near` absent si `exact` ou si 3 résultats ou plus; un mot ajouté devient corrigible aussitôt.
- [ ] **Étape 2 :** Lancer → échec. Implémenter : vocabulaire en mémoire groupé par longueur, chargé depuis `fts5vocab`, à égalité le mot le plus fréquent. Relancer → tout passe.
- [ ] **Étape 3 :** `bench-search.ts` : base temporaire, 20 000 pages, au moins 100 000 mots distincts **vérifiés et affichés**, 500 requêtes de tous types. Affiche p50, p95 et maximum par type; code de sortie 1 si p95 >= 50 ms. Durée visée : environ une minute, génération comprise.
- [ ] **Étape 4 :** `node scripts/bench-search.ts` → p95 sous 50 ms. Sinon, optimiser avant de continuer. Commit `feat: add typo correction and search benchmark`.

### Tâche 4 : API, mot de passe et protections

**Files:** Create `server/auth.ts`, `server/app.ts`, `server/main.ts` · Test `tests/server/api.test.ts`

**Interfaces — Produces:** `buildApp(o: { dataDir: string; allowedHosts: string[]; now?: () => number }): Promise<FastifyInstance>`

| Route | Effet |
|---|---|
| `GET /api/session` | `{ configured, authenticated }` |
| `POST /api/setup`, `/api/login`, `/api/logout`, `/api/password` | Mot de passe d'au moins 12 caractères |
| `GET /api/home` | `{ recents, favorites, tree }` |
| `POST /api/pages`; `GET`, `PATCH`, `DELETE /api/pages/:id` | Conflit : 409 `{ current }` |
| `POST /api/pages/:id/move`, `/restore`; `GET /api/trash` | |
| `GET /api/search?q=&exact=` | `SearchResult` |

- [ ] **Étape 1 :** Tests avec `app.inject` : toute route `/api` sauf session, setup et login répond 401 sans session; second `setup` : 409; témoin `HttpOnly`, `Secure`, `SameSite=Strict`; 6e essai raté en 15 minutes : 429; `Origin` étrangère sur une écriture : 403; `Host` inconnu : 403; corps invalide : 400 sans trace interne; changer le mot de passe ferme les autres sessions; les journaux ne contiennent ni mot de passe, ni témoin, ni texte cherché.
- [ ] **Étape 2 :** Lancer → échec. Implémenter : `scrypt` avec sel de 16 octets, comparaison `timingSafeEqual`, jeton de 32 octets stocké haché, session de 30 jours, politique CSP limitée à `'self'`, plus `'unsafe-inline'` pour les styles seulement si l'éditeur l'exige.
- [ ] **Étape 3 :** `main.ts` écoute sur `127.0.0.1`, purge la corbeille de plus de 30 jours au démarrage puis chaque jour, et ferme la base proprement à l'arrêt.
- [ ] **Étape 4 :** Tous les tests serveur passent. Commit `feat: add authenticated API`.

### Tâche 5 : Images et sauvegardes

**Files:** Create `server/files.ts`, `server/backup.ts` · Modify `server/app.ts`, `server/main.ts` · Test `tests/server/files.test.ts`, `tests/server/backup.test.ts`

**Interfaces — Produces:** `FileStore.save(data: Buffer, name: string): { id: string; url: string }` (`/api/files/:id`) · `backup(dataDir: string, target: string, keep: number): Promise<string>` · `restoreBackup(source: string, dataDir: string): Promise<void>`

- [ ] **Étape 1 :** Tests : JPEG, PNG et WebP acceptés d'après leurs premiers octets; SVG et HTML renommé `.png` refusés (415); plus de 50 Mo refusé (413); réponse avec `nosniff`; identifiant `../` : 404. Sauvegarde prise pendant des écritures, puis restaurée : pages, images et recherche identiques; la 15e copie retire la plus ancienne; une copie incomplète n'est jamais listée; une restauration garde l'ancien dossier de données à côté.
- [ ] **Étape 2 :** Lancer → échec. Implémenter avec `backup()` de `node:sqlite`, exposé par `server/db.ts`. La copie est écrite sous un nom temporaire, puis renommée. Une sauvegarde par jour, au démarrage si celle du jour manque; `ALINEA_BACKUP` choisit le dossier.
- [ ] **Étape 3 :** Tests → tout passe. Commit `feat: add images and daily backups`.

### Tâche 6 : Interface, connexion et accueil

**Files:** Create `vite.config.ts`, `web/{index.html,main.tsx,theme.css,api.ts,App.tsx}`, `web/ui/*`, `web/home/*`, `web/login/*` · Test `tests/e2e/home.spec.ts`

**Interfaces — Produces:** `api` (une fonction typée par route; `ApiError { status, body }`) · composants `IconButton`, `Section`, `Row`, `Sheet`, `EmptyState`, `Skeleton`, `ErrorState`, `Toast` · routes `/`, `/p/:id`, `/search`, `/settings`

Arbre de l'accueil : barre du haut (réglages, accueil) → Récents → Favoris → Pages (arborescence, bouton ＋) → barre du bas (recherche, nouvelle page). À 1024 px et plus : panneau latéral fixe et page à droite. La boîte de réception arrive à l'étape 2; son bouton n'est pas affiché avant.

- [ ] **Étape 1 :** Invoquer `ui-consistency:finding-patterns`, puis `ui-consistency:planning`, avec l'arbre ci-dessus et la section 4 de la conception.
- [ ] **Étape 2 :** Tests e2e : premier démarrage, création du mot de passe, connexion; créer une page et une sous-page; replier une section, état conservé après rechargement; accueil vide, en chargement et en erreur avec Réessayer; navigation complète au clavier; aucun débordement horizontal à 375, 768, 1280 et 1920 px, avec un titre de 200 caractères.
- [ ] **Étape 3 :** Lancer → échec. Implémenter. Thème `light`, `dark` ou système.
- [ ] **Étape 4 :** e2e → tout passe. Regarder les captures aux quatre largeurs, dans les deux thèmes. Commit `feat: add home screen`.

### Tâche 7 : Éditeur

**Files:** Create `web/editor/{PageView,Editor,PageLink,ConflictDialog}.tsx`, `web/editor/schema.ts`, `web/editor/useAutosave.ts` · Test `tests/server/autosave.test.ts`, `tests/e2e/editor.spec.ts`

**Interfaces — Produces:** `schema` (blocs par défaut et `pageLink`), réutilisé par la tâche 9 · `createAutosave(o: { save, storage, delayMs: 1000 })` sans dépendance à React, avec `status: 'saved' | 'dirty' | 'saving' | 'offline' | 'conflict'`

- [ ] **Étape 1 :** Tests d'`autosave`, horloge simulée : une seule écriture après 1 s sans frappe; jamais deux écritures simultanées; une frappe pendant l'envoi est enregistrée ensuite; en échec, brouillon gardé et nouvelle tentative; un brouillon plus récent que le serveur est proposé à la réouverture; 409 → `conflict`, aucun texte perdu.
- [ ] **Étape 2 :** Tests e2e : `/` insère un titre; `@` crée un lien qui suit un renommage; lien vers une page supprimée : « page supprimée »; réseau coupé, saisie, onglet fermé, réouverture : texte proposé; deux onglets en conflit : choix entre les deux versions, l'autre devient une nouvelle page; image collée visible après rechargement; `/p/:id#bloc` défile jusqu'au bloc.
- [ ] **Étape 3 :** Lancer → échec. Implémenter. Corbeille avec « Annuler » dans le message de confirmation.
- [ ] **Étape 4 :** Tests → tout passe, dans Chromium et WebKit au format iPhone. Commit `feat: add block editor with safe autosave`.
- [ ] **Étape 5 : point de contrôle.** L'essai sur l'iPhone réel exige Tailscale, que seul l'utilisateur peut installer. WebKit émulé ne le remplace pas : signaler ce contrôle comme non fait tant qu'il ne l'est pas.

### Tâche 8 : Écran de recherche

**Files:** Create `web/search/{SearchView,ResultRow}.tsx`, `web/search/useSearch.ts` · Test `tests/e2e/search.spec.ts`

**Interfaces — Consumes:** `SearchResult`, `Hit`, `/p/:id#bloc`.

Arbre : champ (loupe, texte, `Aa`, effacer) → résultats → « Résultats proches ». Les filtres Tout, Pages et Documents arrivent à l'étape 2, avec les documents.

- [ ] **Étape 1 :** Tests e2e : résultats dès la première lettre; `Aa` change les résultats et reste mémorisé; réponse lente de `po` arrivée après `pow` ignorée; `Ctrl+K`, flèches, Entrée, Échap; ouvrir un résultat mène au bloc, surligné brièvement; champ vide : recherches récentes; aucun résultat : message et suggestion; erreur : requête conservée; nombre de résultats annoncé aux lecteurs d'écran; un contenu `<img onerror>` s'affiche comme du texte.
- [ ] **Étape 2 :** Lancer → échec. Implémenter avec `AbortController`; surlignage par segments, jamais par HTML injecté.
- [ ] **Étape 3 :** Tests → tout passe. Commit `feat: add instant search screen`.

### Tâche 9 : Export et import

**Files:** Create `server/transfer/{markdown,export,import}.ts` · Modify `server/app.ts` · Test `tests/server/transfer.test.ts`

**Interfaces — Consumes:** `schema`, `PageStore`, `FileStore`. **Produces:** `exportAll(): Readable` (ZIP) · `importZip(path: string): Promise<{ pages: number; images: number; skipped: { path: string; reason: string }[] }>` · routes `GET /api/export`, `POST /api/import`

- [ ] **Étape 1 :** Tests : export puis import dans un wiki vide redonne hiérarchie, titres, images et liens; deux pages de même titre restent distinctes; nom Notion `Titre 32hex.md` nettoyé; sous-pages dans le dossier du même nom; lien relatif encodé converti en `pageLink`; CSV et types inconnus dans `skipped`; ZIP dans un ZIP lu sur un niveau; entrée `../x` ou absolue refusée; plus de 2 Go décompressés ou 50 000 entrées : import annulé sans rien laisser; importer ne modifie aucune page existante.
- [ ] **Étape 2 :** Lancer → échec. Implémenter avec `yauzl`, `yazl` et `ServerBlockNoteEditor`. Tout l'import tient dans une page parente « Import du AAAA-MM-JJ ».
- [ ] **Étape 3 :** Tests → tout passe. **Limite :** la forme exacte d'un export Notion n'est pas entièrement documentée; ces cas sont construits à la main et devront être confirmés avec un vrai export. Commit `feat: add Markdown export and Notion import`.

### Tâche 10 : Réglages, installation et livraison

**Files:** Create `web/settings/*`, `web/public/manifest.webmanifest`, icônes originales, `scripts/Register-AlineaTask.ps1`, `README.md` · Test `tests/e2e/settings.spec.ts`

- [ ] **Étape 1 :** Tests e2e : changer de thème; vider et restaurer la corbeille; exporter; importer et lire le rapport; changer le mot de passe; date de la dernière sauvegarde visible.
- [ ] **Étape 2 :** Lancer → échec. Implémenter. Suppression définitive : confirmation explicite.
- [ ] **Étape 3 :** `Register-AlineaTask.ps1` : `SupportsShouldProcess`, idempotent, option `-Remove`. L'agent ne l'exécute qu'avec `-WhatIf`; l'installation revient à l'utilisateur.
- [ ] **Étape 4 :** README : démarrage, Tailscale (`tailscale serve 4310`), iPhone, sauvegarde et restauration, dépannage.
- [ ] **Étape 5 :** Invoquer `ui-consistency:verifying`. Lancer en parallèle types, lint, tests serveur et build; puis e2e; puis le banc de mesure seul, pour ne pas fausser les temps. Commit `feat: add settings and installation`.
