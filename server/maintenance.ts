import type { FastifyInstance } from 'fastify'
import { loadConverter } from './converter.ts'

/** Assez court pour qu'un PC mis en veille rattrape la sauvegarde du jour. */
const CHECK_MS = 3600_000
const TRASH_MS = 30 * 24 * 3600_000
/** Après l'affichage de l'accueil, que ce chargement ralentirait. */
const WARM_UP_MS = 1500

/** Vide la corbeille de plus de 30 jours et sauvegarde une fois par jour. */
export function startMaintenance(app: FastifyInstance): void {
  const { pages, backups } = app.services
  const maintain = () => {
    const purged = pages.purge(Date.now() - TRASH_MS)
    if (purged) app.log.info(`${purged} page(s) retirée(s) de la corbeille après 30 jours`)
    // L'échec reste visible dans les réglages; il ne doit pas arrêter le wiki.
    backups.runIfDue().catch((error: unknown) => app.log.error(error, 'Sauvegarde impossible'))
  }
  maintain()
  const timer = setInterval(maintain, CHECK_MS)
  timer.unref()
  setTimeout(() => void loadConverter(), WARM_UP_MS).unref()
  app.addHook('onClose', async () => clearInterval(timer))
}
