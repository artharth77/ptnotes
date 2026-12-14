import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface WikiLinkStatusOptions {
  /** True when the link name has no matching note. */
  isMissing: (name: string) => boolean
}

export const wikiLinkStatusKey = new PluginKey('wikiLinkStatus')

/**
 * Marks wiki links whose note does not exist yet with `data-wiki-missing`, so
 * the editor can render them as broken links. Dispatch a transaction with
 * `setMeta(wikiLinkStatusKey, true)` when the note list changes.
 */
export const WikiLinkStatus = Extension.create<WikiLinkStatusOptions>({
  name: 'wikiLinkStatus',

  addOptions() {
    return { isMissing: () => false }
  },

  addProseMirrorPlugins() {
    const isMissing = this.options.isMissing
    const build = (state: EditorState): DecorationSet => {
      const decorations: Decoration[] = []
      state.doc.descendants((node, pos) => {
        if (node.type.name !== 'wikiLink') return
        const name = String(node.attrs.name ?? '')
        if (!name || !isMissing(name)) return
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { 'data-wiki-missing': 'true' }))
      })
      return DecorationSet.create(state.doc, decorations)
    }
    return [
      new Plugin({
        key: wikiLinkStatusKey,
        state: {
          init: (_config, state) => build(state),
          apply: (tr, value, _oldState, newState) =>
            tr.docChanged || tr.getMeta(wikiLinkStatusKey) ? build(newState) : value
        },
        props: {
          decorations: (state) => wikiLinkStatusKey.getState(state)
        }
      })
    ]
  }
})
