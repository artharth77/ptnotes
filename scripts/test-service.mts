import Module from 'node:module'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { extractNoteImageRefs } from '../src/shared/noteExport'
import { extractNoteLinks, resolveNoteByName, rewriteNoteLinks } from '../src/shared/noteLinks'

const ROOT = '/tmp/ptnotes-test-root'

const origLoad = (Module as { _load: (r: string, p: unknown, m: boolean) => unknown })._load
;(Module as { _load: (r: string, p: unknown, m: boolean) => unknown })._load = function (
  request,
  parent,
  isMain
) {
  if (request === 'electron') {
    return { app: { getPath: () => ROOT, getAppPath: () => ROOT } }
  }
  return origLoad.call(this, request, parent, isMain)
}

const { PTNotesService } = await import('../src/main/service/PTNotesService')

await fs.rm(ROOT, { recursive: true, force: true })
const service = new PTNotesService(ROOT, join(ROOT, 'resources', 'builtin-skills'))

// Projects
let projects = await service.listProjects()
assert.deepEqual(projects, [], 'starts empty')

const proj = await service.createProject('Work')
assert.equal(proj.name, 'Work')
projects = await service.listProjects()
assert.equal(projects.length, 1)
assert.equal(projects[0].name, 'Work')
assert.equal(projects[0].noteCount, 1, 'welcome note created')

// Notes
await service.createNote('Work', 'Meeting Notes')
let notes = await service.listNotes('Work')
assert.equal(notes.length, 2, 'welcome + meeting notes')
assert.ok(
  notes.some((n) => n.name === 'welcome'),
  'welcome note is named welcome.md'
)
assert.ok(notes.some((n) => n.name === 'meeting-notes'))

await service.saveNote('Work', 'meeting-notes', '# Meeting Notes\n\nDecision: use Electron.')
const content = await service.readNote('Work', 'meeting-notes')
assert.match(content, /Decision: use Electron/)

const renamed = await service.renameNote('Work', 'meeting-notes', 'Meeting Decisions')
assert.equal(renamed.note.id, 'meeting-decisions')
notes = await service.listNotes('Work')
assert.ok(!notes.some((n) => n.name === 'meeting-notes'))
assert.ok(notes.some((n) => n.name === 'meeting-decisions'))

await service.deleteNote('Work', 'meeting-decisions')
notes = await service.listNotes('Work')
assert.equal(notes.length, 1)

// Non-Latin (Thai) note names keep their characters instead of "untitled"
const thaiNote = await service.createNote('Work', 'บันทึกการประชุม')
assert.equal(thaiNote.id, 'บันทึกการประชุม')
notes = await service.listNotes('Work')
assert.ok(
  notes.some((n) => n.name === 'บันทึกการประชุม'),
  'thai note name preserved'
)
const thaiRenamed = await service.renameNote('Work', 'บันทึกการประชุม', 'บันทึกใหม่')
assert.equal(thaiRenamed.note.id, 'บันทึกใหม่')
await service.deleteNote('Work', 'บันทึกใหม่')
notes = await service.listNotes('Work')
assert.equal(notes.length, 1)

// Renaming rewrites wiki links and .md links in every note that references it
await service.createNote('Work', 'Old Target')
await service.saveNote('Work', 'old-target', 'self link [[old-target]]\n')
await service.createNote('Work', 'Linking Note')
await service.saveNote(
  'Work',
  'linking-note',
  [
    'refs: [[old-target]] and [[Old Target]]',
    '[a](old-target.md) [b](./old-target.md#top) [c](<old%20target.md> "title")',
    '[ext](https://example.com/old-target.md) [other](other.md) [abs](/old-target.md)',
    '`[[old-target]]` and `[d](old-target.md)`',
    '```',
    '[[old-target]]',
    '[e](old-target.md)',
    '```',
    ''
  ].join('\n')
)
const renamedWithLinks = await service.renameNote('Work', 'old-target', 'New Target')
assert.equal(renamedWithLinks.note.id, 'new-target')
assert.deepEqual(
  renamedWithLinks.updated.sort(),
  ['linking-note', 'new-target'],
  'the renamed note and its referrer are rewritten'
)
const referrer = await service.readNote('Work', 'linking-note')
assert.ok(
  referrer.includes('refs: [[new-target]] and [[new-target]]'),
  'wiki links (raw and filename form) point at the new name'
)
assert.ok(referrer.includes('[a](new-target.md)'), 'plain .md link rewritten')
assert.ok(referrer.includes('[b](./new-target.md#top)'), './ prefix and fragment kept')
assert.ok(
  referrer.includes('[c](<new-target.md> "title")'),
  'angle brackets, encoding and title kept'
)
assert.ok(referrer.includes('[ext](https://example.com/old-target.md)'), 'external links untouched')
assert.ok(referrer.includes('[other](other.md)'), 'unrelated note links untouched')
assert.ok(referrer.includes('[abs](/old-target.md)'), 'absolute paths untouched')
assert.ok(referrer.includes('`[[old-target]]` and `[d](old-target.md)`'), 'inline code untouched')
assert.ok(
  referrer.includes('```\n[[old-target]]\n[e](old-target.md)\n```'),
  'fenced code untouched'
)
assert.ok(
  (await service.readNote('Work', 'new-target')).includes('[[new-target]]'),
  'self references in the renamed note are rewritten'
)

// pure helper: extension case, label preservation, unmatched names
assert.equal(
  rewriteNoteLinks('[x](OLD-TARGET.MD) [[Old Target]]', 'old-target', 'new-target'),
  '[x](new-target.MD) [[new-target]]',
  'extension case is preserved'
)
await service.deleteNote('Work', 'new-target')
await service.deleteNote('Work', 'linking-note')
notes = await service.listNotes('Work')
assert.equal(notes.length, 1)

// Note export: gallery images referenced from the note ride along in a zip
assert.deepEqual(
  extractNoteImageRefs(
    [
      '![a](images/one.png "title")',
      '![b](./images/two%20space.png)',
      '<img src="images/one.png">',
      '[link](images/three.png)',
      '![bad](../../secret.png)',
      '![remote](https://example.com/images/x.png)'
    ].join('\n')
  ),
  ['images/one.png', 'images/two space.png', 'images/three.png'],
  'only local gallery refs are collected, deduped'
)

const imageName = await service.importGalleryImageData(
  'Work',
  'shot.png',
  Buffer.from([1, 2, 3, 4])
)
await service.saveNote('Work', 'welcome', `# Welcome\n\n![shot](images/${imageName})\n`)
const bundled = await service.buildNoteExport('Work', 'welcome')
assert.equal(bundled.fileName, 'welcome.zip')
assert.equal(bundled.mime, 'application/zip')
const exportZip = await JSZip.loadAsync(bundled.data)
assert.ok(exportZip.file('welcome.md'), 'note markdown is in the zip')
const exportedImage = exportZip.file(`images/${imageName}`)
assert.ok(exportedImage, 'referenced image is in the zip')
assert.deepEqual([...(await exportedImage.async('nodebuffer'))], [1, 2, 3, 4], 'image bytes match')

await service.saveNote('Work', 'welcome', '![missing](images/missing.png)\n')
const fallbackExport = await service.buildNoteExport('Work', 'welcome')
assert.equal(fallbackExport.fileName, 'welcome.md', 'missing images fall back to markdown')
assert.equal(await fallbackExport.data.toString('utf8'), '![missing](images/missing.png)\n')

// Kanban
let board = await service.loadKanban('Work')
assert.equal(board.cards.length, 0)
assert.equal(board.columns.length, 4, 'default columns')

board = await service.createKanbanCard('Work', { title: 'Buy milk', priority: 'high' })
assert.equal(board.cards.length, 1)
assert.equal(board.cards[0].columnId, 'backlog', 'defaults to the first column')
assert.equal(board.cards[0].priority, 'high')

board = await service.createKanbanCard('Work', { title: 'Pay rent', column: 'Backlog' })
assert.equal(board.cards[1].columnId, 'backlog', 'column matched by title')
board = await service.createKanbanCard('Work', { title: 'Buy milk' })
assert.equal(board.cards.length, 3)
assert.equal(new Set(board.cards.map((c) => c.id)).size, 3, 'unique card ids')

const firstMilk = board.cards.find((c) => c.title === 'Buy milk')!
await service.updateKanbanCard('Work', firstMilk.id, { priority: 'low', storyPoints: 3 })
board = await service.loadKanban('Work')
const milkCards = board.cards.filter((c) => c.title === 'Buy milk')
assert.equal(milkCards.length, 2)
assert.equal(milkCards.filter((c) => c.priority === 'low').length, 1, 'only first milk updated')
assert.equal(milkCards.filter((c) => c.storyPoints === 3).length, 1)

await service.deleteKanbanCard('Work', firstMilk.id)
board = await service.loadKanban('Work')
assert.equal(board.cards.length, 2)
assert.equal(board.cards.filter((c) => c.title === 'Buy milk').length, 1)

// Move a card to another column
const rentId = board.cards.find((c) => c.title === 'Pay rent')!.id
board = await service.moveKanbanCard('Work', rentId, 'in-progress')
assert.equal(board.cards.find((c) => c.id === rentId)!.columnId, 'in-progress')

// board.json is persisted as valid JSON
const rawBoard = await fs.readFile(join(ROOT, 'Work', 'kanban', 'board.json'), 'utf8')
const parsedBoard = JSON.parse(rawBoard)
assert.equal(parsedBoard.version, 1)
assert.match(rawBoard, /Pay rent/)

// Kanban archive: archived cards move to a separate kanban/archive.json (no columns)
const archive = await service.loadKanbanArchive('Work')
assert.deepEqual(archive, { version: 1, cards: [] }, 'archive starts empty')
await assert.rejects(service.archiveKanbanCard('Work', 'nope'), /not found/)

const archived = await service.archiveKanbanCard('Work', rentId)
assert.equal(
  archived.board.cards.some((c) => c.id === rentId),
  false,
  'card left the board'
)
assert.equal(archived.archive.cards.length, 1)
assert.equal(archived.archive.cards[0].id, rentId)
assert.equal(archived.archive.cards[0].columnId, 'in-progress', 'archive keeps the column id')
assert.deepEqual(
  await service.loadKanbanArchive('Work'),
  archived.archive,
  'archive persisted to disk'
)
await assert.rejects(
  service.archiveKanbanCard('Work', rentId),
  /not found/,
  'an archived card is no longer on the board'
)

const rawArchive = await fs.readFile(join(ROOT, 'Work', 'kanban', 'archive.json'), 'utf8')
const parsedArchive = JSON.parse(rawArchive)
assert.equal(parsedArchive.version, 1)
assert.ok(!('columns' in parsedArchive), 'archive file defines no columns')
assert.match(rawArchive, /Pay rent/)

// restore: back to the original column when it still exists
const back = await service.restoreKanbanCard('Work', rentId)
assert.equal(back.archive.cards.length, 0)
assert.equal(back.board.cards.find((c) => c.id === rentId)?.columnId, 'in-progress')
await assert.rejects(service.restoreKanbanCard('Work', rentId), /not found/, 'cannot restore twice')

// restore falls back to the first column when the original column no longer exists
await service.archiveKanbanCard('Work', rentId)
board = await service.loadKanban('Work')
await service.saveKanban('Work', {
  ...board,
  columns: board.columns.filter((c) => c.id !== 'in-progress')
})
const fallback = await service.restoreKanbanCard('Work', rentId)
assert.equal(
  fallback.board.cards.find((c) => c.id === rentId)?.columnId,
  'backlog',
  'restore falls back to the first column'
)

// delete an archived card permanently
await service.archiveKanbanCard('Work', rentId)
await assert.rejects(service.deleteArchivedKanbanCard('Work', 'nope'), /not found/)
const afterArchiveDelete = await service.deleteArchivedKanbanCard('Work', rentId)
assert.equal(afterArchiveDelete.cards.length, 0)
board = await service.loadKanban('Work')
assert.equal(
  board.cards.some((c) => c.id === rentId),
  false,
  'board untouched by archive delete'
)

// batch archive restore/delete and clear
const batchA = (await service.createKanbanCard('Work', { title: 'Batch A' })).cards.find(
  (c) => c.title === 'Batch A'
)!.id
const batchB = (await service.createKanbanCard('Work', { title: 'Batch B' })).cards.find(
  (c) => c.title === 'Batch B'
)!.id
const batchC = (await service.createKanbanCard('Work', { title: 'Batch C' })).cards.find(
  (c) => c.title === 'Batch C'
)!.id
await service.archiveKanbanCard('Work', batchA)
await service.archiveKanbanCard('Work', batchB)
await service.archiveKanbanCard('Work', batchC)
await assert.rejects(service.restoreKanbanCards('Work', [batchA, 'nope']), /not found/)
assert.equal(
  (await service.loadKanbanArchive('Work')).cards.length,
  3,
  'failed batch restore leaves archive unchanged'
)
const restoredBatch = await service.restoreKanbanCards('Work', [batchA, batchC])
assert.equal(restoredBatch.archive.cards.length, 1)
assert.equal(restoredBatch.archive.cards[0].id, batchB)
assert.ok(restoredBatch.board.cards.some((c) => c.id === batchA))
assert.ok(restoredBatch.board.cards.some((c) => c.id === batchC))
assert.ok(!restoredBatch.board.cards.some((c) => c.id === batchB))
await assert.rejects(
  service.deleteArchivedKanbanCards('Work', [batchB, batchA]),
  /not found/,
  'a board card is not in the archive'
)
assert.equal(
  (await service.loadKanbanArchive('Work')).cards.length,
  1,
  'failed batch delete leaves archive unchanged'
)
const deletedBatch = await service.deleteArchivedKanbanCards('Work', [batchB])
assert.equal(deletedBatch.cards.length, 0)
await service.archiveKanbanCard('Work', batchA)
await service.archiveKanbanCard('Work', batchC)
const clearedArchive = await service.clearKanbanArchive('Work')
assert.equal(clearedArchive.cards.length, 0)
assert.deepEqual(
  await service.loadKanbanArchive('Work'),
  { version: 1, cards: [] },
  'cleared archive persisted'
)

// Legacy TODO.md → kanban migration (simulate a pre-kanban project: no board.json)
await service.createProject('Migrate')
await fs.rm(join(ROOT, 'Migrate', 'kanban', 'board.json'), { force: true })
await fs.writeFile(
  join(ROOT, 'Migrate', 'TODO.md'),
  '# Todo\n\n- [ ] Legacy open\n- [x] Legacy done\n- not a task\n',
  'utf8'
)
board = await service.loadKanban('Migrate')
assert.equal(board.cards.length, 2, 'checklist lines migrated')
assert.equal(board.cards.filter((c) => c.columnId === 'to-do').length, 1, 'open → To Do')
assert.equal(board.cards.filter((c) => c.columnId === 'done').length, 1, 'done → Done')
assert.equal(
  await fs
    .access(join(ROOT, 'Migrate', 'TODO.md'))
    .then(() => true)
    .catch(() => false),
  false,
  'TODO.md removed after migration'
)
board = await service.loadKanban('Migrate')
assert.equal(board.cards.length, 2, 'no double migration')
await service.deleteProject('Migrate')

// Concurrent kanban writes: per-project locking must not lose updates
await service.createProject('Race')
await Promise.all(
  Array.from({ length: 20 }, (_, i) =>
    service.createKanbanCard('Race', { title: `Race ${i}`, column: 'Backlog' })
  )
)
board = await service.loadKanban('Race')
assert.equal(board.cards.length, 20, 'all concurrent creates persisted')
assert.equal(new Set(board.cards.map((c) => c.title)).size, 20, 'no lost/duplicated cards')

// Mixed concurrent mutations on distinct cards (create + update + move + archive)
const [movedId, updatedId, archivedId] = board.cards.map((c) => c.id)
await Promise.all([
  service.moveKanbanCard('Race', movedId, 'in-progress'),
  service.updateKanbanCard('Race', updatedId, { priority: 'high' }),
  service.archiveKanbanCard('Race', archivedId),
  service.createKanbanCard('Race', { title: 'Race extra' })
])
board = await service.loadKanban('Race')
assert.equal(board.cards.length, 20, '19 kept + 1 extra (1 archived)')
assert.equal(board.cards.find((c) => c.id === movedId)!.columnId, 'in-progress')
assert.equal(board.cards.find((c) => c.id === updatedId)!.priority, 'high')
assert.equal((await service.loadKanbanArchive('Race')).cards[0].id, archivedId)

// No stray tmp files left behind by the atomic writes
const kanbanFiles = await fs.readdir(join(ROOT, 'Race', 'kanban'))
assert.deepEqual(
  kanbanFiles.filter((f) => f.endsWith('.tmp')),
  [],
  'no stray tmp files'
)
await service.deleteProject('Race')

// Concurrent comment writes on one card: per-project locking must not lose comments
await service.createProject('CommentsRace')
const commentCard = await service.createKanbanCard('CommentsRace', { title: 'Commented' })
const commentCardId = commentCard.cards[commentCard.cards.length - 1].id
await Promise.all(
  Array.from({ length: 15 }, (_, i) =>
    service.addKanbanComment('CommentsRace', commentCardId, { comment: `c-${i}` })
  )
)
board = await service.loadKanban('CommentsRace')
const storedComments = board.cards.find((c) => c.id === commentCardId)!.comments
assert.equal(storedComments.length, 15, 'all concurrent comments persisted')
assert.equal(new Set(storedComments.map((c) => c.id)).size, 15, 'comment ids unique')
assert.equal(storedComments[0].commentBy, 'you', 'default commentBy')

// update + delete comments by id (server-generated ids round-trip)
const [firstComment, secondComment] = storedComments
board = await service.updateKanbanComment('CommentsRace', commentCardId, firstComment.id, {
  comment: 'edited'
})
assert.equal(
  board.cards.find((c) => c.id === commentCardId)!.comments.find((c) => c.id === firstComment.id)!
    .comment,
  'edited'
)
board = await service.deleteKanbanComment('CommentsRace', commentCardId, secondComment.id)
assert.equal(
  board.cards.find((c) => c.id === commentCardId)!.comments.length,
  14,
  'comment deleted'
)
await assert.rejects(
  service.updateKanbanComment('CommentsRace', commentCardId, 'nope', { comment: 'x' }),
  /not found/
)
await assert.rejects(
  service.addKanbanComment('CommentsRace', commentCardId, { comment: '  ' }),
  /required/
)

// updateKanbanCard honors a comments patch (replace whole array)
board = await service.updateKanbanCard('CommentsRace', commentCardId, {
  comments: [{ comment: 'patched', commentBy: 'ai' }]
})
const patchedComments = board.cards.find((c) => c.id === commentCardId)!.comments
assert.equal(patchedComments.length, 1, 'comments patch replaced the array')
assert.equal(patchedComments[0].commentBy, 'ai')

// Column operations: add, rename (card remap), move, delete (move + delete modes)
board = await service.addKanbanColumn('CommentsRace', {
  title: 'Review',
  color: '#3e63dd',
  highlightOverdue: false
})
assert.ok(board.columns.some((c) => c.id === 'review' && c.color === '#3e63dd'))
await assert.rejects(
  service.addKanbanColumn('CommentsRace', { title: 'Review', color: null, highlightOverdue: true }),
  /already exists/
)

const reviewCard = await service.createKanbanCard('CommentsRace', {
  title: 'In Review',
  column: 'Review'
})
const reviewCardId = reviewCard.cards.find((c) => c.title === 'In Review')!.id
board = await service.updateKanbanColumn('CommentsRace', 'review', { title: 'Code Review' })
assert.ok(board.columns.some((c) => c.id === 'code-review' && c.title === 'Code Review'))
assert.equal(
  board.cards.find((c) => c.id === reviewCardId)!.columnId,
  'code-review',
  'cards remapped on column rename'
)
await assert.rejects(
  service.updateKanbanColumn('CommentsRace', 'code-review', { title: 'Backlog' }),
  /already exists/
)

board = await service.moveKanbanColumn('CommentsRace', 'code-review', 0)
assert.equal(board.columns[0].id, 'code-review', 'column moved to front')

board = await service.deleteKanbanColumn('CommentsRace', 'code-review', {
  mode: 'move',
  targetColumnId: 'to-do'
})
assert.ok(!board.columns.some((c) => c.id === 'code-review'))
assert.equal(
  board.cards.find((c) => c.id === reviewCardId)!.columnId,
  'to-do',
  'cards moved out of deleted column'
)

const deleteMe = await service.addKanbanColumn('CommentsRace', {
  title: 'Sandbox',
  color: null,
  highlightOverdue: true
})
const sandboxId = deleteMe.columns[deleteMe.columns.length - 1].id
const doomed = await service.createKanbanCard('CommentsRace', {
  title: 'Doomed',
  column: 'Sandbox'
})
const deleteMeId = doomed.cards.find((c) => c.title === 'Doomed')!.id
board = await service.deleteKanbanColumn('CommentsRace', sandboxId, {
  mode: 'delete',
  targetColumnId: 'backlog'
})
assert.ok(!board.columns.some((c) => c.id === 'review'))
assert.ok(!board.cards.some((c) => c.id === deleteMeId), 'cards deleted with column')

// a board must keep at least one column
const soleColumn = (await service.loadKanban('CommentsRace')).columns[0].id
for (const col of (await service.loadKanban('CommentsRace')).columns.slice(1)) {
  await service.deleteKanbanColumn('CommentsRace', col.id, {
    mode: 'move',
    targetColumnId: soleColumn
  })
}
await assert.rejects(
  service.deleteKanbanColumn('CommentsRace', soleColumn, {
    mode: 'move',
    targetColumnId: soleColumn
  }),
  /at least one column/
)
await service.deleteProject('CommentsRace')

// Concurrent note writes: per-project locking must not lose updates or duplicate ids
await service.createProject('NotesRace')
await Promise.all(
  Array.from({ length: 10 }, (_, i) => service.createNote('NotesRace', `Note ${i}`))
)
const raceNotes = (await service.listNotes('NotesRace')).map((n) => n.id)
assert.equal(
  raceNotes.filter((n) => /^note-\d+$/.test(n)).length,
  10,
  'all concurrent note creates persisted'
)

// withNote serializes read-modify-write cycles (both appends survive)
const raceTarget = 'note-0'
await Promise.all([
  service.withNote('NotesRace', raceTarget, (raw) => `${raw}first\n`),
  service.withNote('NotesRace', raceTarget, (raw) => `${raw}second\n`)
])
const appended = await service.readNote('NotesRace', raceTarget)
assert.match(appended, /first\n/)
assert.match(appended, /second\n/)

// concurrent saveNote to one note: last write wins, file stays valid
await Promise.all(
  Array.from({ length: 8 }, (_, i) => service.saveNote('NotesRace', raceTarget, `body ${i}`))
)
assert.match(await service.readNote('NotesRace', raceTarget), /^body \d$/)

// concurrent upsertNote with the same id: exactly one file, no duplicates
await Promise.all(
  Array.from({ length: 5 }, (_, i) => service.upsertNote('NotesRace', 'dup', `dup ${i}`))
)
const afterUpsert = (await service.listNotes('NotesRace')).map((n) => n.id)
assert.equal(afterUpsert.filter((n) => n === 'dup').length, 1, 'upsert does not duplicate notes')

// Planner: concurrent withSchedule mutations all persist
await service.createProject('PlannerRace')
await service.createSchedule('PlannerRace', 'Plan')
await Promise.all(
  Array.from({ length: 10 }, (_, i) =>
    service.withSchedule('PlannerRace', 'plan', (schedule) => ({
      save: {
        ...schedule,
        tasks: [
          ...schedule.tasks,
          {
            id: `race-${i}`,
            title: `Race ${i}`,
            status: 'not-started' as const,
            owner: '',
            duration: 1,
            planStart: null,
            planEnd: null,
            actualStart: null,
            actualEnd: null,
            percentComplete: 0,
            note: '',
            children: []
          }
        ],
        updatedAt: Date.now()
      },
      value: i
    }))
  )
)
const racedSchedule = await service.readSchedule('PlannerRace', 'plan')
assert.equal(racedSchedule!.tasks.length, 10, 'all concurrent withSchedule writes persisted')

// no stray tmp files left behind in notes/ or planner/
const notesFiles = await fs.readdir(join(ROOT, 'NotesRace', 'notes'))
assert.deepEqual(
  notesFiles.filter((f) => f.endsWith('.tmp')),
  [],
  'no stray tmp files in notes/'
)
const plannerFiles = await fs.readdir(join(ROOT, 'PlannerRace', 'planner'))
assert.deepEqual(
  plannerFiles.filter((f) => f.endsWith('.tmp')),
  [],
  'no stray tmp files in planner/'
)
await service.deleteProject('NotesRace')
await service.deleteProject('PlannerRace')

// Rename project
await service.renameProject('Work', 'Office')
assert.ok((await service.listProjects()).some((p) => p.name === 'Office'))

// Delete project
await service.deleteProject('Office')
projects = await service.listProjects()
assert.equal(projects.length, 0)

// Registry: missing path detection + recreate
await service.createProject('Archive')
projects = await service.listProjects()
assert.equal(projects.length, 1)
assert.equal(projects[0].name, 'Archive')
assert.equal(projects[0].pathExists, true)

await fs.rm(join(ROOT, 'Archive'), { recursive: true, force: true })
projects = await service.listProjects()
assert.equal(projects.length, 1, 'project kept in registry after folder deleted externally')
assert.equal(projects[0].pathExists, false, 'missing path flagged')
assert.equal(projects[0].noteCount, 0)

const recreated = await service.recreateProject('Archive')
assert.equal(recreated.pathExists, true)
assert.equal(recreated.noteCount, 1, 'welcome note recreated')
projects = await service.listProjects()
assert.equal(projects.length, 1)
assert.equal(projects[0].pathExists, true)

await service.deleteProject('Archive')
projects = await service.listProjects()
assert.equal(projects.length, 0)

// PDF copy: identical upload (same name + size + hash) reuses existing file
await service.createProject('Docs')
const srcDir = join(ROOT, '_pdfsrc')
await fs.mkdir(srcDir, { recursive: true })
const pdfSrc = join(srcDir, 'report.pdf')
const contentA = 'A'.repeat(200) + 'PDF-PART-1'
await fs.writeFile(pdfSrc, contentA)
const first = await service.copyFileToProject('Docs', pdfSrc, 'report.pdf')
assert.equal(first, join(ROOT, 'Docs', 'files', 'report.pdf'))
const reuse = await service.copyFileToProject('Docs', pdfSrc, 'report.pdf')
assert.equal(reuse, first, 'identical file reuses existing copy')

const pdfSrc2 = join(srcDir, 'report-v2.pdf')
await fs.writeFile(pdfSrc2, 'B'.repeat(200) + 'PDF-PART-2')
const second = await service.copyFileToProject('Docs', pdfSrc2, 'report-v2.pdf')
assert.equal(second, join(ROOT, 'Docs', 'files', 'report-v2.pdf'))

// same name + same size, but different hash -> must NOT reuse
const pdfSrc3 = join(srcDir, 'report.pdf')
await fs.writeFile(pdfSrc3, 'C'.repeat(200) + 'PDF-PART-1')
const clash = await service.copyFileToProject('Docs', pdfSrc3, 'report.pdf')
assert.equal(
  clash,
  join(ROOT, 'Docs', 'files', 'report-2.pdf'),
  'same name+size but different hash gets a new file'
)
await service.deleteProject('Docs')

// ---- Legacy chat/modules → .data migration ----
const exists = async (p: string): Promise<boolean> =>
  fs
    .access(p)
    .then(() => true)
    .catch(() => false)

await service.createProject('Legacy')

// legacy <proj>/chat/a.json
const legacyChatDir = join(ROOT, 'Legacy', 'chat')
await fs.mkdir(legacyChatDir, { recursive: true })
await fs.writeFile(
  join(legacyChatDir, 'a.json'),
  JSON.stringify({
    sessionId: 'a',
    createdAt: 1,
    updatedAt: 2,
    messages: [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' }
    ]
  }),
  'utf8'
)

// legacy <proj>/modules/<id>.json + modules/temp/x.png
const legacyModDir = join(ROOT, 'Legacy', 'modules')
await fs.mkdir(join(legacyModDir, 'temp'), { recursive: true })
await fs.writeFile(
  join(legacyModDir, 'run-1.json'),
  JSON.stringify({
    runId: 'run-1',
    module: 'pptx',
    title: 'Legacy deck',
    prompt: 'old',
    status: 'done',
    steps: [],
    updatedAt: 3
  }),
  'utf8'
)
await fs.writeFile(join(legacyModDir, 'temp', 'x.png'), Buffer.from('fake-png'))

// merge case: .data/modules already exists with its own run before migration
const dataModDir = join(ROOT, 'Legacy', '.data', 'modules')
await fs.mkdir(dataModDir, { recursive: true })
await fs.writeFile(
  join(dataModDir, 'run-2.json'),
  JSON.stringify({
    runId: 'run-2',
    module: 'docx',
    title: 'Legacy doc',
    prompt: 'new',
    status: 'done',
    steps: [],
    updatedAt: 4
  }),
  'utf8'
)

await service.migrateLegacyFolders()

assert.equal(await exists(legacyChatDir), false, 'legacy chat dir moved')
assert.equal(await exists(legacyModDir), false, 'legacy modules dir moved')

// chat data readable through the service
const migratedSessions = await service.listChatSessions('Legacy')
assert.equal(migratedSessions.length, 1, 'migrated chat session listed')
assert.equal(migratedSessions[0].sessionId, 'a')
assert.equal((await service.readChat('Legacy', 'a')).messages.length, 2, 'migrated chat read')

// module runs merged (run-1 from legacy + run-2 from .data), temp file moved
const migratedRuns = await service.listStoredModuleRuns('Legacy')
assert.deepEqual(
  migratedRuns.map((r) => r.runId).sort(),
  ['run-1', 'run-2'],
  'legacy + existing .data runs merged without data loss'
)
await fs.access(join(dataModDir, 'temp', 'x.png'))
await assert.rejects(fs.access(join(legacyModDir, 'temp', 'x.png')))

// idempotent
await service.migrateLegacyFolders()
assert.equal(await exists(legacyChatDir), false, 'migration stays idempotent')

await service.deleteProject('Legacy')
projects = await service.listProjects()
assert.ok(!projects.some((p) => p.name === 'Legacy'), 'Legacy project deleted')

// ---- Skills ----
await service.createProject('Skills')

let skills = await service.listSkills('Skills')
assert.deepEqual(skills, { global: [], project: [], builtin: [] }, 'skills start empty')

const skillMeta = await service.saveSkill('Skills', 'project', 'Style Guide', {
  description: 'House style rules',
  content: '# Style\n\nUse sentence case.'
})
assert.equal(skillMeta.name, 'style-guide')
skills = await service.listSkills('Skills')
assert.equal(skills.project.length, 1)
assert.equal(skills.project[0].name, 'style-guide')
assert.equal(skills.project[0].description, 'House style rules')
assert.equal(skills.project[0].enabled, true, 'skills default to enabled')

const skillContent = await service.readSkill('Skills', 'project', 'style-guide')
assert.ok(skillContent, 'skill read')
assert.equal(skillContent.description, 'House style rules')
assert.equal(skillContent.content, '# Style\n\nUse sentence case.')
assert.equal(skillContent.enabled, true, 'readSkill reports enabled')

// readSkillFile: sibling file inside the skill folder (relative only, no traversal)
const skillDir = join(ROOT, 'Skills', '.data', 'skills', 'style-guide')
await fs.mkdir(join(skillDir, 'doc'), { recursive: true })
await fs.writeFile(join(skillDir, 'FORMAT.md'), '# Format\n\nUse tabs.', 'utf8')
await fs.writeFile(join(skillDir, 'doc', 'DOC.md'), '# Doc\n\nDetails.', 'utf8')
assert.equal(
  (await service.readSkillFile('Skills', 'project', 'style-guide', 'FORMAT.md'))?.content,
  '# Format\n\nUse tabs.'
)
assert.equal(
  (await service.readSkillFile('Skills', 'project', 'style-guide', 'doc/DOC.md'))?.content,
  '# Doc\n\nDetails.'
)
assert.equal(
  await service.readSkillFile('Skills', 'project', 'style-guide', 'missing.md'),
  null,
  'missing file is null'
)
assert.equal(
  await service.readSkillFile('Skills', 'project', 'style-guide', '../FORMAT.md'),
  null,
  'traversal refused'
)
assert.equal(
  await service.readSkillFile('Skills', 'project', 'style-guide', '/etc/passwd'),
  null,
  'absolute path refused'
)

// OpenAI skill-guide layout: a per-skill folder containing SKILL.md with name + description lines
const skillFolder = join(ROOT, 'Skills', '.data', 'skills', 'style-guide')
const manifestStat = await fs.stat(skillFolder)
assert.ok(manifestStat.isDirectory(), 'skill stored as a folder')
const rawSkill = await fs.readFile(join(skillFolder, 'SKILL.md'), 'utf8')
assert.match(rawSkill, /^name: style-guide$/m, 'front-matter has name line')
assert.match(rawSkill, /^description: House style rules$/m, 'front-matter has description line')
assert.match(rawSkill, /^enabled: true$/m, 'front-matter has enabled line')

// global skill
await service.saveSkill('Skills', 'global', 'Tone', {
  description: 'Concise tone',
  content: 'Be brief.'
})
skills = await service.listSkills('Skills')
assert.equal(skills.global.length, 1)
assert.equal(skills.global[0].name, 'tone')

// skills index block
const index = await service.renderSkillsIndex('Skills')
assert.match(index, /Global skills:/)
assert.match(index, /- tone — Concise tone/)
assert.match(index, /Project skills:/)
assert.match(index, /- style-guide — House style rules/)

// upsert updates in place (no duplicate)
await service.saveSkill('Skills', 'project', 'Style Guide', {
  description: 'Updated rules',
  content: '# Style\n\nv2'
})
skills = await service.listSkills('Skills')
assert.equal(skills.project.length, 1, 'upsert updates, no duplicate')
assert.equal(skills.project[0].description, 'Updated rules')

// disabling a skill excludes it from the index and flips the stored front-matter
const disabledMeta = await service.setSkillEnabled('Skills', 'project', 'style-guide', false)
assert.equal(disabledMeta.enabled, false)
const disabledIndex = await service.renderSkillsIndex('Skills')
assert.ok(!disabledIndex.includes('style-guide'), 'disabled skill excluded from the index')
assert.ok(disabledIndex.includes('tone'), 'enabled global skill still listed')
const disabledRaw = await fs.readFile(join(skillFolder, 'SKILL.md'), 'utf8')
assert.match(disabledRaw, /^enabled: false$/m, 'enabled line flips to false')
assert.equal((await service.readSkill('Skills', 'project', 'style-guide'))?.enabled, false)
await service.setSkillEnabled('Skills', 'project', 'style-guide', true)
const reEnabledIndex = await service.renderSkillsIndex('Skills')
assert.ok(reEnabledIndex.includes('style-guide'), 're-enabled skill back in the index')

// moving a skill between scopes relocates its whole folder
let moved = await service.moveSkill('Skills', 'project', 'style-guide', 'global')
assert.equal(moved.scope, 'global')
skills = await service.listSkills('Skills')
assert.equal(skills.global.length, 2, 'skill now listed under global')
assert.equal(skills.project.length, 0)
assert.equal(await service.readSkill('Skills', 'project', 'style-guide'), null)
assert.ok(
  await fs
    .stat(join(ROOT, '.skills', 'style-guide'))
    .then((s) => s.isDirectory())
    .catch(() => false),
  'folder relocated to global skills dir'
)
// moving back to project (same content preserved)
moved = await service.moveSkill('Skills', 'global', 'style-guide', 'project')
assert.equal(moved.scope, 'project')
assert.equal(moved.description, 'Updated rules')
assert.equal(
  await fs
    .stat(join(ROOT, 'Skills', '.data', 'skills', 'style-guide'))
    .then((s) => s.isDirectory())
    .catch(() => false),
  true,
  'folder back under the project'
)
// conflict guard
await service.saveSkill('Skills', 'global', 'Style Guide', {
  description: 'Global copy',
  content: 'g'
})
await assert.rejects(
  service.moveSkill('Skills', 'project', 'style-guide', 'global'),
  /already exists/,
  'moving onto an existing name throws'
)
await service.deleteSkill('Skills', 'global', 'style-guide')

// delete
assert.equal(await service.deleteSkill('Skills', 'project', 'style-guide'), true)
assert.equal(
  await service.deleteSkill('Skills', 'project', 'style-guide'),
  false,
  'deleting a missing skill returns false'
)
skills = await service.listSkills('Skills')
assert.equal(skills.project.length, 0)

// Note folders, folder-aware images/links, move flow and folder deletion
await service.createProject('Folders')
let noteFolders = await service.listFolders('Folders')
assert.deepEqual(noteFolders, [], 'project starts without note folders (root images hidden)')
noteFolders = await service.createFolder('Folders', '', 'Meetings')
assert.deepEqual(
  noteFolders.map((f) => f.path),
  ['meetings'],
  'folder creation returns the folder list'
)
await service.createFolder('Folders', 'meetings', 'Deep Work')
await service.createFolder('Folders', '', 'Empty')
noteFolders = await service.listFolders('Folders')
assert.ok(
  noteFolders.some((f) => f.path === 'empty' && f.parent === ''),
  'empty folder listed'
)
assert.ok(
  noteFolders.some((f) => f.path === 'meetings/deep-work' && f.parent === 'meetings'),
  'nested folder listed'
)
await assert.rejects(service.createFolder('Folders', '', 'images'), /reserved/i)
await assert.rejects(service.createFolder('Folders', '', 'Meetings'), /already exists/i)

const weeklyRoot = await service.createNote('Folders', 'Weekly Sync', 'meetings')
assert.equal(weeklyRoot.id, 'weekly-sync')
assert.equal(weeklyRoot.folder, 'meetings')
const weeklyDeep = await service.createNote('Folders', 'Weekly Sync', 'meetings/deep-work')
assert.equal(weeklyDeep.id, 'weekly-sync-2', 'note ids stay globally unique across folders')
assert.equal(weeklyDeep.folder, 'meetings/deep-work')
const folderRootNote = await service.createNote('Folders', 'Root Note')
assert.equal(folderRootNote.folder, '')

noteFolders = await service.renameFolder('Folders', 'meetings/deep-work', 'Archive')
assert.ok(noteFolders.some((f) => f.path === 'meetings/archive' && f.parent === 'meetings'))
assert.ok(!noteFolders.some((f) => f.path === 'meetings/deep-work'))
let folderNotes = await service.listNotes('Folders')
assert.equal(
  folderNotes.find((n) => n.id === 'weekly-sync-2')?.folder,
  'meetings/archive',
  'note folder follows renamed folder'
)
assert.equal(
  resolveNoteByName(folderNotes, 'meetings/deep-work/weekly-sync-2')?.id,
  'weekly-sync-2',
  'stale folder-qualified ref still resolves by unique name'
)

// Move impact detection + update rewriting (images, relative note links, wiki labels)
await service.createFolder('Folders', '', 'Archive')
const picName = await service.importGalleryImageData('Folders', 'pic.png', Buffer.from([9, 9, 9]))
await service.createNote('Folders', 'Target', 'archive/2025')
await service.saveNote('Folders', 'target', '# Target\n')
await service.createNote('Folders', 'Source')
await service.saveNote(
  'Folders',
  'source',
  [
    `![pic](images/${picName})`,
    '[target](archive/2025/target.md)',
    '[[archive/2025/target|Target Label]]',
    '[[target]]',
    ''
  ].join('\n')
)
await service.createNote('Folders', 'Referrer')
await service.saveNote(
  'Folders',
  'referrer',
  'see [source](source.md) and [[source|Source Note]] and [[archive/2025/target]]\n'
)
await service.createNote('Folders', 'Archive Note', 'archive/2025')
await service.saveNote('Folders', 'archive-note', '[source](../../source.md)\n')

const moveAnalysis = await service.analyzeNoteMove('Folders', 'source', 'archive/2025')
assert.equal(moveAnalysis.toFolder, 'archive/2025')
assert.deepEqual(
  moveAnalysis.imageLinks,
  [{ from: `images/${picName}`, to: `../../images/${picName}` }],
  'image path depth change reported'
)
assert.equal('noteRefs' in moveAnalysis, false, 'note references are not tracked for moves')

const firstMove = await service.moveNote('Folders', 'source', 'archive/2025', { update: true })
assert.equal(firstMove.note.folder, 'archive/2025')
assert.equal(firstMove.imagesUpdated, 1, 'one image reference rewritten')
assert.ok(firstMove.updated.includes('source'), 'moved note updated for its image paths')
let movedSource = await service.readNote('Folders', 'source')
assert.ok(movedSource.includes(`![pic](../../images/${picName})`), 'image rebased to new depth')
assert.ok(
  movedSource.includes('[target](archive/2025/target.md)'),
  'folder-qualified note link left unchanged'
)
assert.ok(
  movedSource.includes('[[archive/2025/target|Target Label]]'),
  'folder-qualified wiki link with label left unchanged'
)
const refContent = await service.readNote('Folders', 'referrer')
assert.ok(refContent.includes('[source](source.md)'), 'bare name markdown link untouched')
assert.ok(refContent.includes('[[source|Source Note]]'), 'bare wiki link keeps label')
assert.ok(
  (await service.readNote('Folders', 'archive-note')).includes('[source](../../source.md)'),
  'other notes referencing the moved note are not rewritten'
)

await service.createNote('Folders', 'Meeting Note', 'meetings')
await service.saveNote('Folders', 'source', `${movedSource}[m](../../meetings/meeting-note.md)\n`)
const secondMove = await service.moveNote('Folders', 'source', 'meetings/archive', {
  update: true
})
assert.equal(secondMove.updated.length, 0, 'same-depth move rewrites no note content')
assert.equal(secondMove.imagesUpdated, 0, 'same-depth move keeps image paths')
movedSource = await service.readNote('Folders', 'source')
assert.ok(movedSource.includes('[target](archive/2025/target.md)'), 'note link left unchanged')
assert.ok(
  movedSource.includes('[m](../../meetings/meeting-note.md)'),
  'folder-qualified link path left unchanged across branches'
)
assert.ok(
  movedSource.includes(`![pic](../../images/${picName})`),
  'image depth unchanged for same-depth move'
)

const nestedExport = await service.buildNoteExport('Folders', 'source')
assert.equal(nestedExport.fileName, 'source.zip')
const nestedZip = await JSZip.loadAsync(nestedExport.data)
assert.ok(nestedZip.file('source.md'), 'nested note markdown exported')
assert.ok(nestedZip.file(`images/${picName}`), 'relative gallery image included')
assert.ok(
  (await nestedZip.file('source.md')!.async('string')).includes(`![pic](images/${picName})`),
  'export rebases image reference to archive root'
)

const staleMove = await service.moveNote('Folders', 'source', '', { update: false })
assert.equal(staleMove.updated.length, 0, 'move without update writes no notes')
assert.equal(staleMove.note.folder, '', 'note still moves without updating links')
assert.ok(
  (await service.readNote('Folders', 'source')).includes(`![pic](../../images/${picName})`),
  'stale image path left untouched without update'
)

const targetMove = await service.moveNote('Folders', 'target', 'meetings', { update: true })
assert.equal(targetMove.updated.length, 0, 'moving target does not rewrite referencing notes')
const sourceAfterTargetMove = await service.readNote('Folders', 'source')
assert.ok(
  sourceAfterTargetMove.includes('[[archive/2025/target|Target Label]]'),
  'folder-qualified wiki link left unchanged when target moves'
)
assert.ok(sourceAfterTargetMove.includes('[[target]]'), 'bare wiki link left untouched')
assert.ok(
  sourceAfterTargetMove.includes('[target](archive/2025/target.md)'),
  'folder-qualified markdown link left unchanged when target moves'
)
assert.ok(
  sourceAfterTargetMove.includes(`![pic](../../images/${picName})`),
  'unrelated notes keep their image references'
)
const afterMoveNotes = await service.listNotes('Folders')
assert.equal(
  resolveNoteByName(afterMoveNotes, 'archive/2025/target')?.id,
  'target',
  'stale folder-qualified note reference still resolves globally after move'
)

await service.deleteFolder('Folders', 'archive')
folderNotes = await service.listNotes('Folders')
assert.ok(
  !folderNotes.some((n) => n.folder === 'archive' || n.folder.startsWith('archive/')),
  'deleting a folder removes its contained notes recursively'
)
assert.ok(
  folderNotes.some((n) => n.id === 'weekly-sync'),
  'unrelated folder note kept'
)
assert.ok(
  folderNotes.some((n) => n.id === 'root-note'),
  'root note kept'
)
await service.deleteFolder('Folders', 'empty')
assert.ok(!(await service.listFolders('Folders')).some((f) => f.path === 'empty'))
await service.deleteProject('Folders')

// Note link extraction + incoming/outgoing link graph
assert.deepEqual(
  extractNoteLinks(
    [
      '[[Target One|Alpha]] [[plain-target]] [Beta](note:target-one)',
      '[Gamma](./sub/Target%20Two.md#top) [ext](https://example.com/target-one.md)',
      '![img](target-one.md) `[[code-link]] [code](code-link.md)`',
      '```',
      '[[fenced-link]] [fenced](fenced-link.md)',
      '```',
      '[[Folder/Target Three|Delta]]'
    ].join('\n')
  ),
  [
    { target: 'target-one', label: 'Alpha' },
    { target: 'plain-target', label: '' },
    { target: 'target-one', label: 'Beta' },
    { target: 'sub/Target Two', label: 'Gamma' },
    { target: 'folder/target-three', label: 'Delta' }
  ],
  'extracts wiki, note: and relative markdown note links outside code'
)

await service.createProject('Links')
await service.createNote('Links', 'Target Note')
await service.createNote('Links', 'Source Note')
await service.createNote('Links', 'Other Note')
await service.createNote('Links', 'Deep Source', 'docs')
await service.saveNote(
  'Links',
  'target-note',
  [
    '[[source-note|Src]] [[source-note|Src]]',
    '[Self-ish](note:source-note)',
    '[[missing-future]]',
    '[[target-note|Self]]'
  ].join('\n')
)
await service.saveNote(
  'Links',
  'source-note',
  [
    '[[Target Note|Alpha]] [[target-note]]',
    '[Beta](note:target-note) [Gamma](target-note.md)',
    '[[target-note|Alpha]]'
  ].join('\n')
)
await service.saveNote('Links', 'other-note', '[Other](target-note.md)')
await service.saveNote('Links', 'deep-source', '[[target-note|Deep Label]]')
let targetLinks = await service.getNoteLinks('Links', 'target-note')
assert.deepEqual(
  targetLinks.incoming,
  [
    { noteId: 'deep-source', name: 'deep-source', folder: 'docs', labels: ['Deep Label'] },
    { noteId: 'other-note', name: 'other-note', folder: '', labels: ['Other'] },
    {
      noteId: 'source-note',
      name: 'source-note',
      folder: '',
      labels: ['Alpha', 'Beta', 'Gamma']
    }
  ],
  'incoming links group by source note with distinct labels'
)
assert.deepEqual(
  targetLinks.outgoing,
  [
    { noteId: null, name: 'missing-future', folder: '', labels: [] },
    {
      noteId: 'source-note',
      name: 'source-note',
      folder: '',
      labels: ['Src', 'Self-ish']
    },
    { noteId: 'target-note', name: 'target-note', folder: '', labels: ['Self'] }
  ],
  'outgoing links group by target and keep unresolved targets'
)

await service.saveNote('Links', 'source-note', '[[target-note]]')
targetLinks = await service.getNoteLinks('Links', 'target-note')
assert.deepEqual(
  targetLinks.incoming.find((g) => g.noteId === 'source-note')?.labels,
  [],
  'saved content refreshes the link cache'
)
await service.deleteNote('Links', 'other-note')
targetLinks = await service.getNoteLinks('Links', 'target-note')
assert.ok(
  !targetLinks.incoming.some((g) => g.noteId === 'other-note'),
  'deleted note disappears from incoming links'
)
await service.deleteProject('Links')

// changeRootDir relocates the global .skills folder alongside the registry + projects
await service.createProject('SkillsMove')
await service.saveSkill('SkillsMove', 'project', 'Local Rules', {
  description: 'Local',
  content: 'x'
})
const NEW_ROOT = '/tmp/ptnotes-skills-root-2'
await fs.rm(NEW_ROOT, { recursive: true, force: true })
await service.changeRootDir(NEW_ROOT)
skills = await service.listSkills('SkillsMove')
assert.equal(skills.global.length, 1, 'global skills moved to the new root')
assert.equal(skills.global[0].name, 'tone')
assert.equal(skills.project.length, 1, 'project skills moved with the project folder')
assert.equal(skills.project[0].name, 'local-rules')

await service.deleteProject('SkillsMove')
await fs.rm(NEW_ROOT, { recursive: true, force: true })

console.log('ALL SERVICE TESTS PASSED')
