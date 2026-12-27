import { blocksToText } from '../../shared/blocks.ts'
import type { Block } from '../../shared/types.ts'
import { Button } from '../ui/controls.tsx'
import { Dialog } from '../ui/Dialog.tsx'
import { pageTitle } from '../ui/PageLabel.tsx'

export type Version = { title: string; icon: string | null; blocks: Block[] }

export function VersionPreview({ label, version }: { label: string; version: Version }) {
  return (
    <section className="version" aria-label={label}>
      <h3>{label}</h3>
      <p><strong>{pageTitle(version)}</strong></p>
      <p className="version-text">{blocksToText(version.blocks) || 'Aucun texte'}</p>
    </section>
  )
}

export function ConflictDialog({ mine, theirs, busy, onKeep }: { mine: Version; theirs: Version; busy: boolean; onKeep: (choice: 'mine' | 'theirs') => void }) {
  return (
    <Dialog title="Cette page a été modifiée ailleurs">
      <p>Gardez une version ici. L’autre devient une nouvelle page : rien n’est perdu.</p>
      <div className="versions">
        <VersionPreview label="Ma version" version={mine} />
        <VersionPreview label="L’autre version" version={theirs} />
      </div>
      <div className="dialog-actions">
        <Button disabled={busy} onClick={() => onKeep('theirs')}>Garder l’autre version</Button>
        <Button kind="primary" disabled={busy} onClick={() => onKeep('mine')}>Garder ma version</Button>
      </div>
    </Dialog>
  )
}
