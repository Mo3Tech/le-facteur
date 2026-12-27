/**
 * Remplace les données du wiki par une sauvegarde. Arrêter Le Facteur avant.
 * Utilisation : node scripts/restore.ts <chemin de facteur-AAAA-MM-JJ.db>
 * Les données remplacées sont gardées dans un dossier voisin, jamais supprimées.
 */
import { resolve } from 'node:path'
import { restoreBackup } from '../server/backup.ts'

const file = process.argv[2]
if (!file) {
  console.error('Utilisation : node scripts/restore.ts <chemin de facteur-AAAA-MM-JJ.db>')
  process.exit(2)
}
try {
  const previous = await restoreBackup(resolve(file), resolve(process.env.FACTEUR_DATA ?? 'data'))
  console.log('Sauvegarde restaurée.')
  if (previous) console.log(`Anciennes données conservées dans ${previous}`)
} catch (error) {
  console.error(`Restauration annulée : ${(error as Error).message}`)
  console.error('Vérifiez que le fichier est une sauvegarde du Facteur et que le serveur est arrêté.')
  process.exit(1)
}
