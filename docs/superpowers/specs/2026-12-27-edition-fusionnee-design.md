# Édition simultanée fusionnée

**But.** Une page ouverte à plusieurs endroits ne perd jamais de texte et ne demande jamais de choisir une version.

**Approche retenue.** Chaque page a un document Yjs, qui fusionne des modifications dans n'importe quel ordre. Écartées : un brouillon par onglet (les conflits restent), un seul onglet modifiable (bloquant), un serveur WebSocket (un canal de plus à sécuriser, inutile tant que les onglets d'un même navigateur se parlent directement).

- **Serveur.** `pages.doc` garde le document; `pages.blocks`, `title`, `icon` et `favorite` en sont déduits à chaque envoi, pour la recherche, les liens et l'export. Le document est créé à la première ouverture.
- **Envoi.** `POST /api/pages/:id/sync` reçoit ce que le serveur n'a pas et répond ce que l'onglet n'a pas. Répéter un envoi est sans effet.
- **Onglets.** `BroadcastChannel` transmet chaque frappe aux autres onglets du même navigateur. Un autre navigateur reçoit les changements à son prochain envoi ou au retour sur l'onglet.
- **Hors ligne.** Chaque onglet garde ses modifications non confirmées sous sa propre clé. À l'ouverture, toutes sont fusionnées, sans question.
- **`epoch`.** Identifie la lignée du document. Fusionner deux lignées doublerait le texte : si elle a changé (sauvegarde restaurée), le texte local devient une nouvelle page.

**Limite assumée.** Titre, icône et favori ne fusionnent pas lettre par lettre : la dernière modification gagne.
