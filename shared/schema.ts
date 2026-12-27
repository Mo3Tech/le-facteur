import { BlockNoteSchema, createInlineContentSpec, defaultBlockSpecs, defaultInlineContentSpecs } from '@blocknote/core'
import type { InlineContentSpec } from '@blocknote/core'

/** Le lien ne garde que l'identifiant : le titre affiché est toujours celui du moment. */
export const pageLinkConfig = {
  type: 'pageLink',
  propSchema: { pageId: { default: '' } },
  content: 'none',
} as const

// Le serveur n'accepte que des images : ces blocs échoueraient à chaque envoi.
const { audio: _audio, video: _video, file: _file, ...blockSpecs } = defaultBlockSpecs

export const buildSchema = (pageLink: InlineContentSpec<typeof pageLinkConfig>) =>
  BlockNoteSchema.create({ blockSpecs, inlineContentSpecs: { ...defaultInlineContentSpecs, pageLink } })

/** Version sans React, pour convertir des pages côté serveur. L'interface ajoute son propre rendu du lien. */
export const schema = buildSchema(createInlineContentSpec(pageLinkConfig, {
  render: ({ props }) => {
    const dom = document.createElement('a')
    dom.href = `/p/${props.pageId}`
    dom.textContent = props.pageId
    return { dom }
  },
}))
