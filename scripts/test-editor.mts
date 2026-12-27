/**
 * Headless TipTap editor tests (jsdom) that cannot run via MarkdownManager alone.
 * Run: tsx --tsconfig tsconfig.node.json scripts/test-editor.mts
 */
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import { Editor } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import { createLowlight } from 'lowlight'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Typography from '@tiptap/extension-typography'
import { suggestLanguage } from '../src/renderer/src/editor/lowlightRegistry'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import {
  WikiLink,
  filterNoteMatches,
  findWikiLinkAtDOM,
  findWikiTrigger,
  wikiLinkName
} from '../src/renderer/src/editor/wikiLink'
import { noteNameFromMdHref, resolveNoteByName } from '../src/shared/noteLinks'
import { selectionLinkInfo } from '../src/renderer/src/editor/linkRange'
import { clipboardImageFiles } from '../src/renderer/src/editor/imagePaste'
import { WikiLinkStatus, wikiLinkStatusKey } from '../src/renderer/src/editor/wikiLinkStatus'

const lowlight = createLowlight()
const safeLanguageMermaid = (lang: string | null | undefined): string => lang || 'text'
const safeLanguageMermaidLowlight = createLowlight()

// ---- jsdom globals (mirrors MarkdownEditor's browser deps) ----
const dom = new JSDOM('<!doctype html><body></body>')
const g = dom.window as unknown as Record<string, unknown>
for (const k of [
  'window',
  'document',
  'DocumentFragment',
  'MutationObserver',
  'Element',
  'Node',
  'HTMLElement',
  'DOMParser',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame'
]) {
  globalThis[k] = g[k] as unknown
}
Object.defineProperty(globalThis, 'navigator', { value: g.navigator, configurable: true })
;(globalThis as { CSS?: unknown }).CSS = { escape: (s: string) => s }
globalThis.requestAnimationFrame = ((cb: (t: number) => void) =>
  setTimeout(() => cb(0), 0)) as unknown as typeof globalThis.requestAnimationFrame
globalThis.cancelAnimationFrame = ((id: number) =>
  clearTimeout(id)) as unknown as typeof globalThis.cancelAnimationFrame

// ---- same CodeBlockLowlight config as MarkdownEditor.tsx ----
const safeLanguage = (lang: string | null | undefined): string => lang || 'text'

const CodeBlock = CodeBlockLowlight.extend({
  addOptions() {
    return { ...this.parent?.(), lowlight, defaultLanguage: 'text' }
  },
  addAttributes() {
    // mirrors MarkdownEditor.tsx: node attribute default is '' (unlabeled),
    // while options.defaultLanguage stays 'text' for the lowlight plugin fallback
    const parentAttrs = (this.parent?.() ?? {}) as Record<string, { default?: unknown }>
    const base = parentAttrs.language ?? {}
    return { ...parentAttrs, language: { ...base, default: '' } }
  },
  parseMarkdown: (token, helpers) => {
    const isFenced =
      typeof token.raw === 'string' && (token.raw.startsWith('```') || token.raw.startsWith('~~~'))
    if (!isFenced && token.codeBlockStyle !== 'indented') {
      return []
    }
    return helpers.createNode(
      'codeBlock',
      { language: token.lang ? safeLanguage(token.lang) : '' },
      token.text ? [helpers.createTextNode(token.text)] : []
    )
  }
})

function makeEditor(content: string): Editor {
  return new Editor({
    element: dom.window.document.createElement('div') as unknown as HTMLElement,
    extensions: [
      StarterKit.configure({ codeBlock: false, history: false }),
      CodeBlock,
      Image,
      Markdown,
      Typography,
      TaskList,
      TaskItem.configure({ nested: true }),
      WikiLink
    ],
    content,
    contentType: 'markdown'
  })
}

/** Feeds text through ProseMirror's typing path so input rules run. */
function typeText(ed: Editor, text: string): void {
  for (const ch of text) {
    const view = ed.view
    const { from, to } = view.state.selection
    const handled = view.someProp('handleTextInput', (handler) => handler(view, from, to, ch))
    if (!handled) view.dispatch(view.state.tr.insertText(ch, from, to))
  }
}

/**
 * Mirrors the language <select> onChange handler in MarkdownEditor.tsx.
 * IMPORTANT: keep in sync with the component. Resolves the enclosing
 * codeBlock position from the resolved cursor so it works at every
 * cursor position (mid-text, end of block text, empty block).
 */
function changeLang(editor: Editor, nextLang: string): boolean {
  const restore = editor.state.selection
  const $from = restore.$from
  let cbPos: number | null = null
  for (let d = $from.depth; d >= 0; d--) {
    if ($from.node(d).type.name === 'codeBlock') {
      cbPos = $from.before(d)
      break
    }
  }
  if (cbPos === null) return false
  return editor
    .chain()
    .setNodeSelection(cbPos)
    .updateAttributes('codeBlock', { language: nextLang })
    .setTextSelection(restore.empty ? restore.$from.pos : { from: restore.from, to: restore.to })
    .focus()
    .run()
}

const MD = 'before\n\n```js\nlet x = 1\n```\n\nafter\n'

function cursorAtBlockEnd(ed: Editor): void {
  let cbEnd = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      cbEnd = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  assert.ok(cbEnd > 0, 'found codeBlock')
  ed.commands.setTextSelection(cbEnd)
}

// cursor mid-text
{
  const ed = makeEditor(MD)
  // cursor at offset 2 inside the code text (code content starts at doc pos 10)
  ed.commands.setTextSelection(10 + 2)
  assert.ok(ed.isActive('codeBlock'), 'mid-text cursor is inside codeBlock')
  assert.ok(changeLang(ed, 'html'), 'mid-text update succeeds')
  assert.equal(ed.getJSON().content![1].attrs.language, 'html', 'mid-text language applied')
  ed.destroy()
}

// cursor at END of the code block text (the regression: failed before)
{
  const ed = makeEditor(MD)
  cursorAtBlockEnd(ed)
  assert.ok(ed.isActive('codeBlock'), 'cursor at block end is inside codeBlock')
  assert.ok(changeLang(ed, 'html'), 'end-of-text update succeeds')
  assert.equal(ed.getJSON().content![1].attrs.language, 'html', 'end-of-text language applied')
  ed.destroy()
}

// empty codeBlock
{
  const ed = makeEditor('before\n\n```js\n\n```\n\nafter\n')
  let cbPos = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      cbPos = pos
      return false
    }
    return true
  })
  assert.ok(cbPos > 0, 'found empty codeBlock')
  ed.commands.setTextSelection(cbPos + 1)
  assert.ok(ed.isActive('codeBlock'), 'cursor in empty codeBlock')
  assert.ok(changeLang(ed, 'yaml'), 'empty-block update succeeds')
  const cb = ed.getJSON().content!.find((n) => n.type === 'codeBlock') as {
    attrs: { language?: string }
  }
  assert.equal(cb.attrs.language, 'yaml', 'empty-block language applied')
  ed.destroy()
}

// codeBlock inside a task list (nested structure)
{
  const ed = makeEditor('- [ ] item\n\n  ```js\nlet t = 1\n```\n')
  let cbPos = -1
  ed.state.doc.descendants((node, pos, parent) => {
    if (node.type.name === 'codeBlock') {
      if (parent?.type.name === 'taskItem') cbPos = pos
      return parent?.type.name !== 'taskItem'
    }
    return true
  })
  assert.ok(cbPos > 0, 'found nested codeBlock')
  ed.commands.setTextSelection(cbPos + 1)
  assert.ok(ed.isActive('codeBlock'), 'cursor inside nested codeBlock')
  assert.ok(changeLang(ed, 'python'), 'nested update succeeds')
  let found: string | undefined
  ed.state.doc.descendants((node) => {
    if (node.type.name === 'codeBlock' && !found) found = node.attrs.language as string
    return true
  })
  assert.equal(found, 'python', 'nested language applied')
  ed.destroy()
}

// serialized markdown reflects the change
{
  const ed = makeEditor(MD)
  let end = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      end = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  ed.commands.setTextSelection(end)
  changeLang(ed, 'html')
  assert.ok(ed.getMarkdown().includes('```html'), 'markdown serialization shows the new language')
  ed.destroy()
}

// cursor/selection restoration: collapse keeps the exact cursor, range keeps from..to
{
  const ed = makeEditor(MD)
  let end = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      end = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  ed.commands.setTextSelection(end - 3)
  changeLang(ed, 'html')
  assert.equal(ed.state.selection.from, end - 3, 'collapsed cursor restored to same position')
  assert.equal(ed.state.selection.to, end - 3, 'collapsed cursor stays a cursor')
  ed.destroy()
}
{
  const ed = makeEditor(MD)
  let end = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      end = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  ed.commands.setTextSelection({ from: end - 4, to: end - 2 })
  changeLang(ed, 'yaml')
  assert.equal(ed.state.selection.from, end - 4, 'range selection start restored')
  assert.equal(ed.state.selection.to, end - 2, 'range selection end restored')
  ed.destroy()
}

// unlabeled (auto) language semantics: '' attr, plain fence round-trip, no language-* class
{
  const ed = makeEditor('before\n\n```\nno lang\n```\n\nafter\n')
  const cb = ed.getJSON().content!.find((n) => n.type === 'codeBlock') as {
    attrs: { language?: string }
    content?: { text?: string }[]
  }
  assert.ok(cb, 'unlabeled fence parses into codeBlock')
  assert.equal(cb.attrs.language, '', 'unlabeled fence attr is empty string')
  const html = ed.getHTML().match(/<pre[^>]*>/)?.[0] ?? ''
  assert.ok(!html.includes('language-'), 'empty language renders no language class')
  assert.equal(
    ed.getMarkdown().trim(),
    'before\n\n```\nno lang\n```\n\nafter',
    'unlabeled fence round-trips without label'
  )
  ed.destroy()
}

// explicit text label preserved
{
  const ed = makeEditor('```text\nfixed\n```\n')
  ed.commands.setTextSelection(4)
  assert.ok(ed.isActive('codeBlock'))
  changeLang(ed, 'text')
  assert.equal(ed.getJSON().content![0].attrs.language, 'text', 'explicit text attr stays')
  assert.ok(ed.getMarkdown().includes('```text'), 'explicit text label serializes')
  ed.destroy()
}

// inserted fence without attrs uses the empty-language default
{
  const ed = makeEditor('para')
  const text = ed.state.schema.text('x')
  const cbNode = ed.state.schema.nodes.codeBlock.create(null, text)
  ed.view.dispatch(ed.state.tr.replaceWith(0, ed.state.doc.content.size, cbNode))
  const cb = ed.getJSON().content!.find((n) => n.type === 'codeBlock') as {
    attrs: { language?: string }
  }
  assert.ok(cb, 'inserted codeBlock exists')
  assert.equal(cb.attrs.language, '', 'node created with null attrs gets the empty default')
  // selecting a language then Plain Text re-labels explicitly
  let end = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      end = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  ed.commands.setTextSelection(end)
  assert.ok(changeLang(ed, 'python') && changeLang(ed, 'text'), 'two selections apply')
  assert.equal(ed.getJSON().content!.find((n) => n.type === 'codeBlock')!.attrs.language, 'text')
  ed.destroy()
}

console.log('EDITOR CODE-BLOCK LANGUAGE TESTS PASSED — mid-text, end-of-text, empty, nested')

// language suggestion helper: confident code suggests, prose/plain text stays null
{
  const jsCode = 'const a = 1\nfunction foo() { return a }\nconst b = a * 2\nconsole.log(b)\n'
  const longJs = jsCode.repeat(3)
  assert.equal(suggestLanguage(''), null, 'empty text suggests nothing')
  assert.equal(suggestLanguage(null), null, 'null text suggests nothing')
  assert.equal(suggestLanguage('   \n\n'), null, 'whitespace-only suggests nothing')
  assert.match(
    String(suggestLanguage(longJs)),
    /^javascript|typescript$/,
    'JS suggests a JS-family language'
  )
  assert.equal(
    suggestLanguage('<div id="x">hi</div>\n<p>w</p>'),
    'html',
    'HTML markup suggests html'
  )
  assert.equal(suggestLanguage('<a href="x">go</a>'), 'html', 'html with attribute suggests html')
  assert.equal(suggestLanguage('<A HREF="#">link</A>'), 'html', 'uppercase-tag html suggests html')
  assert.equal(suggestLanguage('<!DOCTYPE html>\n<html>\n</html>'), 'html', 'doctype suggests html')
  assert.equal(
    suggestLanguage('<config><item>1</item></config>'),
    'xml',
    'generic XML without HTML signals stays xml'
  )
  assert.equal(
    suggestLanguage('<Config xmlns="t">\n  <Item>1</Item>\n</Config>'),
    'xml',
    'namespaced PascalCase XML stays xml'
  )
  assert.equal(
    suggestLanguage('We should compare the value a with key b.\n'),
    null,
    'prose containing standalone a/p does not become xml'
  )
  assert.equal(
    suggestLanguage('import os\ndef main():\n    pass\n'),
    'python',
    'python suggests python'
  )
  let found = false
  for (const text of [
    'SELECT id, name FROM users WHERE id = 1;\n',
    'insert into t (a) values (1);'
  ]) {
    if (suggestLanguage(text) === 'sql') found = true
  }
  assert.ok(found, 'SQL suggests sql')
  assert.equal(
    suggestLanguage('name: build\nsteps:\n  - run: npm ci\n'),
    'yaml',
    'yaml suggests yaml'
  )
  assert.equal(suggestLanguage('{\n "name": "x",\n "n": 1\n}\n'), 'json', 'json suggests json')
  assert.equal(suggestLanguage('#!/bin/bash\necho hi\ncd /tmp\n'), 'bash', 'shebang suggests bash')
  assert.equal(
    suggestLanguage('boolean test() throws Exception {\n  int a = 5;\n  return false;\n}'),
    'java',
    'throws suggests java'
  )
  assert.equal(
    suggestLanguage('public class Hello {\n  public static void main(String[] args) {}\n}'),
    'java',
    'public class suggests java'
  )
  assert.equal(
    suggestLanguage('import java.util.List;\nList<String> xs = List.of("a");\n'),
    'java',
    'java import+generics suggests java'
  )
  assert.equal(
    suggestLanguage('The quick brown fox jumps over the lazy dog and some more text follows here.'),
    null,
    'prose suggests nothing'
  )
  assert.equal(
    suggestLanguage(
      'This is a plain English sentence about the deployment plan for next quarter and what we should do.'
    ),
    null,
    'plain prose suggests nothing'
  )
  console.log('LANGUAGE SUGGESTION TESTS PASSED — code languages detected, prose rejected')
}
{
  const { toggleCodeBlockMerged } = await import('../src/renderer/src/editor/codeBlockToggle')
  const ed = makeEditor('Aaa\n\nBbb\n\nCcc\n')
  const end = ed.state.doc.content.size - 1
  ed.commands.setTextSelection({ from: 1, to: end })
  toggleCodeBlockMerged(ed)
  const content = ed.getJSON().content ?? []
  const codeBlocks = content.filter((n) => n.type === 'codeBlock')
  const nonCode = content.filter(
    (n) => n.type !== 'codeBlock' && n.type !== 'paragraph' && (n.content?.length ?? 0) > 0
  )
  assert.equal(codeBlocks.length, 1, 'selection merges into a single codeBlock')
  assert.deepEqual(nonCode.length, 0, 'no leftover non-empty non-code blocks')
  assert.equal(
    codeBlocks[0].content?.[0]?.text,
    'Aaa\nBbb\nCcc',
    'code block keeps the three lines newline-joined'
  )
  assert.ok(ed.getMarkdown().includes('```'), 'merged block serializes as a fence')
  assert.ok(!ed.getMarkdown().includes('```\n\n```'), 'no triple-fence artifact')
  ed.destroy()
}

// toggling OFF a selected codeBlock restores paragraphs (one per line)
{
  const { toggleCodeBlockMerged } = await import('../src/renderer/src/editor/codeBlockToggle')
  const ed = makeEditor('```js\nlet a = 1\nlet b = 2\n```\n')
  const end = ed.state.doc.content.size - 1
  ed.commands.setTextSelection({ from: 1, to: end })
  toggleCodeBlockMerged(ed)
  const content = ed.getJSON().content ?? []
  const remain = content.filter(
    (n) => n.type !== 'paragraph' || ((n.content?.length ?? 0) > 0 && n.content?.[0]?.text)
  )
  assert.ok(remain.length > 0, 'code block splits into paragraphs')
  assert.ok(
    content.filter((n) => n.type === 'codeBlock').length === 0,
    'no codeBlock remains after off-toggle'
  )
  assert.deepEqual(
    content.filter((n) => n.content?.[0]?.text).map((n) => n.content?.[0]?.text),
    ['let a = 1', 'let b = 2'],
    'paragraphs carry each code line'
  )
  ed.destroy()
}

// single-block selection keeps the upstream toggle (code → paragraph, paragraph → code)
{
  const { toggleCodeBlockMerged } = await import('../src/renderer/src/editor/codeBlockToggle')
  const ed = makeEditor('```js\nlet a = 1\n```\n')
  ed.commands.setTextSelection(4)
  toggleCodeBlockMerged(ed)
  assert.ok(
    (ed.getJSON().content ?? []).every((n) => n.type === 'paragraph'),
    'empty selection toggles single code block off'
  )
  ed.destroy()
}

console.log(
  'CODE-BLOCK MERGE/OFF TESTS PASSED — range selection merges one block, off splits lines'
)

// pretty-JSON action: prettyfies valid JSON, tags language as json; invalid JSON is a no-op
{
  const { prettyJsonInCodeBlock } = await import('../src/renderer/src/editor/jsonFormat')

  // unlabeled block (suggested-json path): pretty output + language set to json
  {
    const ed = makeEditor('```\n{"b":2,"a":[1,2]}\n```\n')
    ed.commands.setTextSelection(3)
    assert.equal(prettyJsonInCodeBlock(ed), true, 'minified JSON block is prettyfied')
    const first = ed.getJSON().content?.[0]
    assert.equal(first?.type, 'codeBlock', 'block stays a codeBlock')
    assert.equal(first?.attrs.language, 'json', 'unlabeled block gets tagged json')
    assert.equal(
      first?.content?.[0]?.text,
      '{\n  "b": 2,\n  "a": [\n    1,\n    2\n  ]\n}',
      'content is pretty-printed with 2-space indent'
    )
    assert.ok(ed.getMarkdown().startsWith('```json'), 'fence serializes as ```json')
    ed.destroy()
  }

  // explicitly json block: language preserved
  {
    const ed = makeEditor('```json\n{"x":1,"y":{"z":true}}\n```\n')
    ed.commands.setTextSelection(4)
    assert.equal(prettyJsonInCodeBlock(ed), true, 'explicit json block is prettyfied')
    const first = ed.getJSON().content?.[0]
    assert.equal(first?.attrs.language, 'json', 'language attr preserved')
    assert.equal(
      first?.content?.[0]?.text,
      '{\n  "x": 1,\n  "y": {\n    "z": true\n  }\n}',
      'nested object pretty-printed'
    )
    ed.destroy()
  }

  // invalid JSON: no-op, content and language untouched
  {
    const ed = makeEditor('```js\nlet a = 1\n```\n')
    ed.commands.setTextSelection(4)
    assert.equal(prettyJsonInCodeBlock(ed), false, 'invalid JSON returns false')
    const first = ed.getJSON().content?.[0]
    assert.equal(first?.attrs.language, 'js', 'language unchanged')
    assert.equal(first?.content?.[0]?.text, 'let a = 1', 'text unchanged')
    ed.destroy()
  }

  // non-json language, even when attractive prose/json-ish text: untouched
  {
    const ed = makeEditor('```text\nnot json at all\n```\n')
    ed.commands.setTextSelection(4)
    assert.equal(prettyJsonInCodeBlock(ed), false, 'non-JSON text untouched')
    const first = ed.getJSON().content?.[0]
    assert.equal(first?.attrs.language, 'text', 'language unchanged')
    assert.equal(first?.content?.[0]?.text, 'not json at all', 'text unchanged')
    ed.destroy()
  }

  console.log('PRETTY-JSON ACTION TESTS PASSED — pretty output, json tag, invalid no-op')
}

// pretty HTML/XML action: indents markup, tags block html/xml; non-markup is a no-op
{
  const { prettyMarkupInCodeBlock, isMarkupText } =
    await import('../src/renderer/src/editor/markupFormat')

  // suggested markup detection mirrors the overlay's showPrettyMarkup gate
  assert.equal(isMarkupText('plain prose\n', 'html'), false, 'prose is not markup')
  assert.equal(
    isMarkupText('broken < xml', 'xml'),
    false,
    'malformed xml fails xml-mode validation'
  )
  assert.ok(isMarkupText('<a><b/></a>', 'xml'), 'valid xml passes validation')

  // unlabeled html block: pretty output + language tagged html
  {
    const ed = makeEditor('```\n<div><p>a</p><b>x</b><br>{"keep":1}</div>\n```\n')
    ed.commands.setTextSelection(3)
    assert.equal(prettyMarkupInCodeBlock(ed, 'html'), true, 'html block is prettyfied')
    const first = ed.getJSON().content?.[0]
    assert.equal(first?.attrs.language, 'html', 'unlabeled block gets tagged html')
    assert.equal(
      first?.content?.[0]?.text,
      ['<div>', '  <p>a</p>', '  <b>x</b>', '  <br>', '  {"keep":1}', '</div>'].join('\n'),
      'content indented with void element + text node on own lines'
    )
    assert.ok(ed.getMarkdown().startsWith('```html'), 'fence serializes as ```html')
    ed.destroy()
  }

  // explicitly xml block: language preserved, declaration + self-closing stay neutral
  {
    const ed = makeEditor(
      '```xml\n<?xml version="1.0"?><config><item id="1"/><item id="2"/></config>\n```\n'
    )
    ed.commands.setTextSelection(10)
    assert.equal(prettyMarkupInCodeBlock(ed, 'xml'), true, 'xml block is prettyfied')
    const first = ed.getJSON().content?.[0]
    assert.equal(first?.attrs.language, 'xml', 'language attr preserved')
    assert.equal(
      first?.content?.[0]?.text,
      [
        '<?xml version="1.0"?>',
        '<config>',
        '  <item id="1"/>',
        '  <item id="2"/>',
        '</config>'
      ].join('\n'),
      'declaration on own line, self-closing tags indented'
    )
    assert.ok(ed.getMarkdown().startsWith('```xml'), 'fence serializes as ```xml')
    ed.destroy()
  }

  // attributes preserved through reflow
  {
    const ed = makeEditor('```html\n<div class="a" ><span data-x="1">hi</span></div>\n```\n')
    ed.commands.setTextSelection(10)
    assert.equal(prettyMarkupInCodeBlock(ed, 'html'), true, 'html with attributes reformats')
    const text = ed.getJSON().content?.[0]?.content?.[0]?.text ?? ''
    assert.equal(
      text,
      ['<div class="a" >', '  <span data-x="1">hi</span>', '</div>'].join('\n'),
      'attribute values kept verbatim'
    )
    ed.destroy()
  }

  // html-lang block with NO markup at all: returns false untouched
  {
    const ed1 = makeEditor('```html\njust some text, no tags here\n```\n')
    ed1.commands.setTextSelection(11)
    assert.equal(prettyMarkupInCodeBlock(ed1, 'html'), false, 'prose block untouched')
    const first = ed1.getJSON().content?.[0]
    assert.equal(first?.attrs.language, 'html', 'language unchanged')
    assert.equal(first?.content?.[0]?.text, 'just some text, no tags here', 'text unchanged')
    ed1.destroy()
  }

  // <pre> interior survives unreflowed
  {
    const ed = makeEditor('```\n<div><pre>  keep\n  raw</pre></div>\n```\n')
    ed.commands.setTextSelection(3)
    assert.equal(prettyMarkupInCodeBlock(ed, 'html'), true, 'pre block prettyfied')
    const text = ed.getJSON().content?.[0]?.content?.[0]?.text ?? ''
    assert.ok(text.includes('  keep'), 'pre interior whitespace preserved')
    const lines = text.split('\n')
    assert.equal(lines[0], '<div>', 'pre open indented from parent')
    assert.equal(lines[lines.length - 1], '</div>', 'outer close emitted last')
    ed.destroy()
  }

  console.log('PRETTY-MARKUP ACTION TESTS PASSED — html/xml pretty, prose no-op, pre raw preserve')
}

// mermaid: language registry, fence round-trip, transient preview-mode attr
{
  const { safeLanguage, SUPPORTED_LANGUAGE_KEYS } =
    await import('../src/renderer/src/editor/lowlightRegistry')
  assert.equal(safeLanguage('mermaid'), 'mermaid', 'mermaid language registered in lowlight')
  assert.ok(SUPPORTED_LANGUAGE_KEYS.has('mermaid'), 'mermaid in supported keys')

  const ed = makeEditor('before\n\n```mermaid\nflowchart TD\n  A[Start] --> B[End]\n```\n\nafter\n')
  const first = ed.getJSON().content!.find((n) => n.type === 'codeBlock') as {
    attrs: { language?: string }
  }
  assert.ok(first, 'mermaid fence parses into codeBlock')
  assert.equal(first.attrs.language, 'mermaid', 'mermaid language attr kept')
  assert.ok(ed.getMarkdown().includes('```mermaid'), 'mermaid fence serializes back with its label')

  // explicit mermaid label survives a Plain-Text→Mermaid re-label cycle (as the dropdown does)
  let end = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      end = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  ed.commands.setTextSelection(end)
  assert.ok(changeLang(ed, 'mermaid'), 'lang dropdown can (re)apply mermaid')
  assert.ok(changeLang(ed, 'text') && changeLang(ed, 'mermaid'), 'away and back relabels')
  assert.equal(
    ed.getJSON().content!.find((n) => n.type === 'codeBlock')!.attrs.language,
    'mermaid',
    'language attr is mermaid after relabeling'
  )
  ed.destroy()
}
{
  // Mirrored from src/renderer/src/editor/mermaidCodeBlock.ts — the React node
  // view cannot run headless, so the schema/markdown contract is tested on the
  // same attrs/parseMarkdown config (module constants checked below).
  const MermaidCodeBlock = CodeBlockLowlight.extend({
    addOptions() {
      return { ...this.parent?.(), lowlight: safeLanguageMermaidLowlight, defaultLanguage: 'text' }
    },
    addAttributes() {
      const parentAttrs = (this.parent?.() ?? {}) as Record<
        string,
        { rendered?: boolean; default?: unknown }
      >
      const base = parentAttrs.language ?? {}
      return {
        ...parentAttrs,
        language: { ...base, rendered: false, default: '' },
        mermaidMode: {
          default: 'edit',
          rendered: false,
          parseHTML: (element: Element): string | undefined =>
            element.getAttribute('data-mermaid-mode') ?? undefined,
          renderHTML: () => ({})
        }
      }
    },
    parseMarkdown: (token, helpers) => {
      const isFenced =
        typeof token.raw === 'string' &&
        (token.raw.startsWith('```') || token.raw.startsWith('~~~'))
      if (!isFenced && token.codeBlockStyle !== 'indented') return []
      return helpers.createNode(
        'codeBlock',
        { language: token.lang ? safeLanguageMermaid(token.lang) : '', mermaidMode: 'edit' },
        token.text ? [helpers.createTextNode(token.text)] : []
      )
    }
  })
  const makeMermaidEditor = (content: string): Editor =>
    new Editor({
      element: dom.window.document.createElement('div') as unknown as HTMLElement,
      extensions: [
        StarterKit.configure({ codeBlock: false, history: false }),
        MermaidCodeBlock,
        Markdown,
        Typography,
        TaskList,
        TaskItem.configure({ nested: true })
      ],
      content,
      contentType: 'markdown'
    })

  // the module's pure constants agree with the mirrored schema
  {
    const mod = await import('../src/renderer/src/editor/mermaidCodeBlock')
    assert.equal(mod.DEFAULT_MERMAID_MODE, 'edit', 'module default mode is edit')
    assert.deepEqual(
      (mod.MERMAID_MODES as string[]).slice(),
      ['edit', 'split', 'preview'],
      'module modes list'
    )
    const ext = mod.createMermaidCodeBlock()
    assert.equal((ext as { name?: string }).name, 'codeBlock', 'extension name is codeBlock')
  }

  // preview mode attr: settable, session-only, reset to edit on re-parse
  const ed = makeMermaidEditor('```mermaid\nflowchart TD\n  A --> B\n```\n')
  let cbPos = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      cbPos = pos
      return false
    }
    return true
  })
  ed.commands.setTextSelection(cbPos + 1)
  ed.commands.updateAttributes('codeBlock', { mermaidMode: 'preview' })
  const node = ed.state.doc.nodeAt(cbPos)!
  assert.equal(node.attrs.mermaidMode, 'preview', 'preview mode attr applied')
  assert.equal(node.attrs.language, 'mermaid', 'language preserved with mode')
  assert.ok(!ed.getMarkdown().includes('mermaidMode'), 'preview mode never leaks into markdown')
  ed.commands.setContent('other', { contentType: 'markdown', emitUpdate: false })
  ed.commands.setContent('```mermaid\nflowchart TD\n  A --> B\n```\n', {
    contentType: 'markdown',
    emitUpdate: false
  })
  let cb2Pos = -1
  ed.state.doc.descendants((node2, pos) => {
    if (node2.type.name === 'codeBlock') {
      cb2Pos = pos
      return false
    }
    return true
  })
  assert.equal(
    ed.state.doc.nodeAt(cb2Pos)!.attrs.mermaidMode,
    'edit',
    're-parsed block starts in edit mode'
  )
  ed.destroy()
}

// Mod/Cmd+A scoping: caret inside a code block selects only that block's text
{
  const { codeBlockSelectAll } = await import('../src/renderer/src/editor/mermaidCodeBlock')
  const ed = makeEditor('before\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nafter\n')
  let start = -1
  let end = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      start = pos + 1
      end = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  // collapsed cursor mid-text
  ed.commands.setTextSelection(start + 8)
  assert.equal(codeBlockSelectAll(ed), true, 'caret in block runs the block select-all')
  assert.deepEqual(
    [ed.state.selection.from, ed.state.selection.to],
    [start, end],
    'block text selected exactly'
  )
  assert.equal(
    ed.state.doc.textBetween(ed.state.selection.from, ed.state.selection.to, '\n'),
    'flowchart TD\n  A --> B',
    'selection covers only the block content'
  )
  // range fully inside the block expands to the block
  ed.commands.setTextSelection({ from: start, to: start + 5 })
  assert.equal(codeBlockSelectAll(ed), true, 'partial in-block selection expands')
  assert.deepEqual([ed.state.selection.from, ed.state.selection.to], [start, end])
  // selection crossing the block boundary falls through (default select-all)
  ed.commands.setTextSelection({ from: 1, to: start + 3 })
  assert.equal(codeBlockSelectAll(ed), false, 'crossing selection falls back')
  // caret outside any code block falls through
  ed.commands.setTextSelection(1)
  assert.equal(codeBlockSelectAll(ed), false, 'caret in paragraph falls through')
  // empty block: nothing to select, falls through
  {
    const edEmpty = makeEditor('before\n\n```\n\n```\n\nafter\n')
    let emptyStart = -1
    edEmpty.state.doc.descendants((n, pos) => {
      if (n.type.name === 'codeBlock') {
        emptyStart = pos + 1
        return false
      }
      return true
    })
    edEmpty.commands.setTextSelection(emptyStart)
    assert.equal(
      codeBlockSelectAll(edEmpty),
      false,
      'empty block has no text to select, falls through'
    )
    edEmpty.destroy()
  }
  ed.destroy()
}

// mermaid suggestion markers
{
  assert.equal(
    suggestLanguage('flowchart TD\n  A[Start] --> B[End]\n'),
    'mermaid',
    'flowchart suggests mermaid'
  )
  assert.equal(
    suggestLanguage('sequenceDiagram\n  Alice->>Bob: Hi\n'),
    'mermaid',
    'sequenceDiagram suggests mermaid'
  )
  assert.equal(
    suggestLanguage('  gantt\n  title Plan\n  section S\n'),
    'mermaid',
    'indented gantt suggests mermaid'
  )
  assert.equal(
    suggestLanguage('graph TD; A-->B;'),
    'mermaid',
    'legacy graph syntax suggests mermaid'
  )
}

// image markdown round-trip (mirrors MarkdownEditor.tsx extension list)
{
  const MD = 'before\n\n![alt text](images/abc123def0456789-photo.png)\n\nafter\n'
  const ed = makeEditor(MD)
  let found: { src: unknown; alt: unknown } | null = null
  ed.state.doc.descendants((node) => {
    if (node.type.name === 'image') {
      found = node.attrs
      return false
    }
    return true
  })
  assert.ok(found, 'image markdown parses into an image node')
  const attrs = found as Record<string, unknown>
  assert.equal(attrs.src, 'images/abc123def0456789-photo.png', 'image src attr')
  assert.equal(attrs.alt, 'alt text', 'image alt attr')
  assert.ok(
    ed.getMarkdown().includes('![alt text](images/abc123def0456789-photo.png)'),
    'image node serializes back to markdown'
  )
  // setImage command inserts a node that serializes
  ed.commands.setTextSelection(ed.state.doc.content.size)
  ed.commands.setImage({ src: 'images/aaa.png', alt: 'added' })
  assert.ok(ed.getMarkdown().includes('![added](images/aaa.png)'), 'setImage serializes')
  ed.destroy()
}

console.log('MERMAID TESTS PASSED — language round-trip, transient mode attr, suggestions')

// wiki link trigger detection, insertion and markdown round-trip
{
  const ed = makeEditor('hello [[welcome]]')
  let wikiPos = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'wikiLink') {
      wikiPos = pos
      return false
    }
    return true
  })
  const el = ed.view.nodeDOM(wikiPos)
  assert.ok(el instanceof Element, 'wiki link renders an element')
  const found = findWikiLinkAtDOM(ed.view, el as Element)
  assert.equal(found?.pos, wikiPos, 'clicked wiki link DOM resolves to its node')
  assert.equal(found?.node.attrs.name, 'welcome', 'resolved node keeps link attrs')
  ed.destroy()
}

{
  const ed = makeEditor('hello [[wel')
  ed.commands.setTextSelection(ed.state.doc.content.size - 1)
  const trigger = findWikiTrigger(ed.state)
  assert.ok(trigger, 'wiki trigger detected after [[')
  assert.equal(trigger!.query, 'wel', 'wiki trigger query')
  assert.equal(trigger!.to, ed.state.selection.from, 'wiki trigger ends at the caret')
  const from = trigger!.from

  ed.chain()
    .focus()
    .insertContentAt({ from, to: trigger!.to }, { type: 'wikiLink', attrs: { name: 'welcome' } })
    .run()
  assert.equal(ed.getMarkdown().trim(), 'hello [[welcome]]', 'wiki insert serializes with brackets')
  let linked = false
  ed.state.doc.descendants((node) => {
    if (node.type.name === 'wikiLink') linked = true
    return true
  })
  assert.ok(linked, 'insertion creates a wikiLink node')
  assert.equal(findWikiTrigger(ed.state), null, 'completed link is not a trigger')
  ed.destroy()
}

{
  const ed = makeEditor('```\n[[wel\n```\n')
  let codeEnd = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      codeEnd = pos + node.nodeSize - 1
      return false
    }
    return true
  })
  ed.commands.setTextSelection(codeEnd)
  assert.equal(findWikiTrigger(ed.state), null, 'no wiki trigger inside a code block')
  ed.destroy()
}

{
  const ed = makeEditor('hello [[wel')
  ed.commands.setTextSelection({ from: 2, to: 5 })
  assert.equal(findWikiTrigger(ed.state), null, 'no wiki trigger with a non-empty selection')
  ed.destroy()
}

{
  const notes = [
    { id: 'meeting-notes', name: 'meeting-notes' },
    { id: 'weekly-meeting', name: 'weekly-meeting' },
    { id: 'archive', name: 'archive' }
  ] as Parameters<typeof filterNoteMatches>[0]
  const matches = filterNoteMatches(notes, 'meet')
  assert.deepEqual(
    matches.map((n) => n.name),
    ['meeting-notes', 'weekly-meeting'],
    'note matches rank prefix matches first'
  )
}
console.log('WIKI LINK TESTS PASSED — trigger, insertion, round-trip, matching')

// wiki link names are normalized to the note filename format (slug)
{
  assert.equal(wikiLinkName('My Note'), 'my-note', 'typed name becomes the file-name slug')
  assert.equal(wikiLinkName('  Café  Notes '), 'cafe-notes', 'accents and spacing normalize')
  assert.equal(wikiLinkName(''), '', 'blank query has no name')
  assert.equal(wikiLinkName('   '), '', 'whitespace-only query has no name')
  assert.equal(wikiLinkName('my-note'), 'my-note', 'already-normalized names are stable')
  assert.equal(wikiLinkName('!!!'), 'untitled', 'punctuation falls back like note creation')
}

// typing the closing brackets converts the whole [[...]] token (no stray text)
{
  const ed = makeEditor('hello ')
  ed.commands.setTextSelection(ed.state.doc.content.size - 1)
  typeText(ed, '[[My Note]]')
  assert.equal(ed.getMarkdown().trim(), 'hello [[my-note]]', 'typed link serializes slugged')
  const kinds: string[] = []
  ed.state.doc.descendants((node) => {
    kinds.push(node.type.name)
    return true
  })
  assert.deepEqual(kinds, ['paragraph', 'text', 'wikiLink'], 'link replaces the raw text')
  ed.destroy()
}

// links already in a note are normalized on load and stay stable on save
{
  const ed = makeEditor('see [[My Note]] and [[my-note]]')
  assert.equal(
    ed.getMarkdown().trim(),
    'see [[my-note]] and [[my-note]]',
    'parsed links normalize to the note filename'
  )
  ed.destroy()
}
console.log(
  'WIKI LINK NAME TESTS PASSED — typed links slugged, no stray brackets, load normalization'
)

// broken wiki links get the missing flag for the red styling
{
  let missing = true
  const ed = new Editor({
    element: dom.window.document.createElement('div') as unknown as HTMLElement,
    extensions: [
      StarterKit.configure({ codeBlock: false, history: false }),
      Markdown,
      WikiLink,
      WikiLinkStatus.configure({ isMissing: (name: string) => missing && name === 'missing' })
    ],
    content: '[[present]] and [[missing]]',
    contentType: 'markdown'
  })
  const flagged = (): NodeListOf<Element> =>
    ed.view.dom.querySelectorAll('[data-wiki-missing="true"]')
  assert.equal(flagged().length, 1, 'only the unresolvable link is flagged')
  assert.equal(flagged()[0]?.textContent, 'missing', 'flag lands on the missing chip')

  // the note appearing (notes list changes) clears the flag on a meta dispatch
  missing = false
  ed.view.dispatch(ed.state.tr.setMeta(wikiLinkStatusKey, true))
  assert.equal(flagged().length, 0, 'flag clears once the note exists')
  ed.destroy()
}
console.log('WIKI LINK STATUS TESTS PASSED — unresolved links carry the missing flag')

// wiki link display labels: [[target|label]] keeps the target and shows only the label
{
  const ed = makeEditor('see [[meetings/weekly|Weekly sync]] and [[welcome]]')
  let labeled = false
  let label = ''
  let name = ''
  ed.state.doc.descendants((node) => {
    if (node.type.name === 'wikiLink' && node.attrs.label) {
      labeled = true
      name = String(node.attrs.name)
      label = String(node.attrs.label)
    }
    return true
  })
  assert.ok(labeled, 'labeled wiki link parsed')
  assert.equal(name, 'meetings/weekly', 'target keeps folder prefix')
  assert.equal(label, 'Weekly sync', 'label attribute preserved')
  assert.equal(
    ed.getMarkdown().trim(),
    'see [[meetings/weekly|Weekly sync]] and [[welcome]]',
    'label round-trips through markdown'
  )
  const chip = ed.view.dom.querySelector('a[data-wikilink="true"]')
  assert.equal(chip?.textContent, 'Weekly sync', 'chip renders the label')
  ed.destroy()
}

// folder-aware note matching
{
  const notes = [
    { id: 'roadmap', name: 'roadmap', folder: 'planning' },
    { id: 'notes', name: 'notes', folder: 'meetings/weekly' }
  ] as Parameters<typeof filterNoteMatches>[0]
  assert.deepEqual(
    filterNoteMatches(notes, 'planning').map((n) => n.id),
    ['roadmap'],
    'folder query matches the note'
  )
  assert.deepEqual(
    filterNoteMatches(notes, 'meetings/weekly').map((n) => n.id),
    ['notes'],
    'folder-qualified query matches the note'
  )
  assert.equal(
    wikiLinkName('Plan/Sub Folder/My Note'),
    'plan/sub-folder/my-note',
    'folder path slugged per segment'
  )
}

// standard relative markdown links to notes: [text](note.md)
{
  assert.equal(noteNameFromMdHref('welcome.md'), 'welcome', 'plain .md link')
  assert.equal(noteNameFromMdHref('./welcome.md'), 'welcome', './ prefix stripped')
  assert.equal(noteNameFromMdHref('notes/welcome.md'), 'notes/welcome', 'folder path kept')
  assert.equal(
    noteNameFromMdHref('notes\\welcome.md'),
    'notes/welcome',
    'windows separator normalized too'
  )
  assert.equal(noteNameFromMdHref('Welcome%20Mole.md'), 'Welcome Mole', 'href is decoded')
  assert.equal(noteNameFromMdHref('welcome.md#section'), 'welcome', '#fragment ignored')
  assert.equal(noteNameFromMdHref('welcome.md?x=1'), 'welcome', '?query ignored')
  assert.equal(noteNameFromMdHref('welcome.MD'), 'welcome', 'extension is case-insensitive')
  assert.equal(noteNameFromMdHref('https://example.com/welcome.md'), null, 'http link is external')
  assert.equal(noteNameFromMdHref('note:welcome.md'), null, 'scheme link is not a file link')
  assert.equal(noteNameFromMdHref('/welcome.md'), null, 'absolute path is not a note link')
  assert.equal(noteNameFromMdHref('#welcome.md'), null, 'anchor is not a note link')
  assert.equal(noteNameFromMdHref('welcome.txt'), null, 'non-.md link is ignored')
  assert.equal(noteNameFromMdHref('.md'), null, 'bare extension has no name')

  const notes = [
    {
      id: 'test-plan',
      name: 'test-plan',
      folder: '',
      updatedAt: 0,
      createdAt: 0,
      starred: false,
      snippet: ''
    },
    {
      id: 'my-note',
      name: 'my-note',
      folder: '',
      updatedAt: 0,
      createdAt: 0,
      starred: false,
      snippet: ''
    },
    {
      id: 'weekly',
      name: 'weekly',
      folder: 'meetings',
      updatedAt: 0,
      createdAt: 0,
      starred: false,
      snippet: ''
    },
    {
      id: 'old-plan',
      name: 'old-plan',
      folder: 'archive/2025',
      updatedAt: 0,
      createdAt: 0,
      starred: false,
      snippet: ''
    }
  ]
  assert.equal(
    resolveNoteByName(notes, 'test'),
    undefined,
    'missing exact note does not fall back to a substring match'
  )
  assert.equal(
    resolveNoteByName(notes, 'My Note')?.id,
    'my-note',
    'note name resolves through the filename slug'
  )
  assert.equal(
    resolveNoteByName(notes, 'test', { substring: true })?.id,
    'test-plan',
    '.md links keep the substring fallback'
  )
  assert.equal(resolveNoteByName(notes, 'meetings/weekly')?.id, 'weekly', 'folder-qualified ref')
  assert.equal(noteNameFromMdHref('meetings/weekly.md'), 'meetings/weekly', 'md folder path')
  assert.equal(
    resolveNoteByName(notes, noteNameFromMdHref('meetings/weekly.md') ?? '')?.id,
    'weekly',
    'folder-qualified .md link resolves'
  )
  assert.equal(resolveNoteByName(notes, 'weekly')?.id, 'weekly', 'bare name resolves globally')
  assert.equal(
    resolveNoteByName(notes, 'archive/2025/old-plan')?.id,
    'old-plan',
    'nested folder ref resolves'
  )
  assert.equal(
    resolveNoteByName(notes, 'missing-folder/weekly')?.id,
    'weekly',
    'stale folder prefix falls back to unique name'
  )
  assert.equal(
    resolveNoteByName(notes, 'missing-folder/nope'),
    undefined,
    'unknown note does not resolve'
  )
}
console.log('NOTE .MD LINK TESTS PASSED — relative/decoded names, scheme and absolute rejected')

// link URL editing: any selection inside a link expands to the full link range
{
  const ed = new Editor({
    element: dom.window.document.createElement('div') as unknown as HTMLElement,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        history: false,
        link: { openOnClick: false, autolink: true }
      }),
      Markdown
    ],
    content: 'hello [link text](https://example.com) world',
    contentType: 'markdown'
  })
  let start = -1
  let linkFrom = -1
  let linkTo = -1
  ed.state.doc.descendants((node, pos) => {
    if (!node.isText) return
    if (node.text === 'hello ') linkFrom = pos + node.nodeSize
    if (node.text === 'link text') {
      start = pos
      linkTo = pos + node.nodeSize
    }
  })
  assert.ok(start >= 0 && linkFrom >= 0 && linkTo > 0, 'link fixture parsed')

  ed.commands.setTextSelection(start + 2)
  const collapsed = selectionLinkInfo(ed.state)
  assert.deepEqual(
    collapsed.link,
    { from: linkFrom, to: linkTo, href: 'https://example.com' },
    'caret inside a link resolves to the full link range'
  )
  ed.commands.setTextSelection({ from: start + 1, to: start + 4 })
  const partial = selectionLinkInfo(ed.state)
  assert.deepEqual(
    partial.link,
    { from: linkFrom, to: linkTo, href: 'https://example.com' },
    'partial selection inside a link expands to the full link range'
  )
  ed.commands.setTextSelection({ from: linkFrom, to: linkTo })
  assert.deepEqual(
    selectionLinkInfo(ed.state).link,
    { from: linkFrom, to: linkTo, href: 'https://example.com' },
    'exact full-link selection keeps the full link range'
  )
  const target = { from: partial.link!.from, to: partial.link!.to }
  ed.chain().setTextSelection(target).setLink({ href: 'https://updated.example' }).run()
  assert.equal(
    ed.getMarkdown().trim(),
    'hello [link text](https://updated.example) world',
    'updating the URL keeps the whole link text intact (no split)'
  )

  ed.commands.setTextSelection({ from: start - 2, to: start + 4 })
  const spanning = selectionLinkInfo(ed.state)
  assert.equal(spanning.link, null, 'a selection reaching outside the link keeps its own range')
  assert.equal(spanning.from, start - 2)
  assert.equal(spanning.to, start + 4)

  ed.commands.setTextSelection(1)
  assert.equal(selectionLinkInfo(ed.state).link, null, 'plain caret has no link range')
  ed.destroy()
}
console.log('LINK RANGE TESTS PASSED — collapsed/partial selection expands to whole link, no split')

// clipboard image paste: files and items, extensionless/nameless image files
{
  const named = new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' })
  const extensionless = new File([new Uint8Array([2])], 'blob', { type: 'image/png' })
  const noName = new File([new Uint8Array([3])], '', { type: 'image/jpeg' })
  const textFile = new File(['hi'], 'note.txt', { type: 'text/plain' })
  const clipboard = {
    files: [named, textFile],
    items: [
      { kind: 'file', type: 'image/png', getAsFile: () => extensionless },
      { kind: 'file', type: 'image/jpeg', getAsFile: () => noName },
      { kind: 'string', type: 'text/plain', getAsFile: () => null }
    ]
  } as unknown as Pick<DataTransfer, 'files' | 'items'>
  const imgs = clipboardImageFiles(clipboard)
  assert.deepEqual(
    imgs.map((f) => f.name),
    ['shot.png', 'blob.png', 'image.jpg'],
    'paste reads files and clipboard items and normalizes image extensions'
  )
  assert.equal(
    clipboardImageFiles({
      files: [named],
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => named }]
    } as unknown as Pick<DataTransfer, 'files' | 'items'>).length,
    1,
    'the same image in files and items is not duplicated'
  )
}
console.log('CLIPBOARD IMAGE PASTE TESTS PASSED — files + items, missing names fixed')
