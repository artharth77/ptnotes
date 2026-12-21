import { useEffect, useState } from 'react'
import { mdiBackupRestore, mdiContentSaveOutline, mdiTrashCanOutline } from '@mdi/js'
import { DATABASE_MAX_BACKUPS, type DatabaseBackup } from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal, Modal } from './Modal'
import { MdiIcon } from './MdiIcon'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes
  let index = -1
  do {
    value /= 1024
    index++
  } while (value >= 1024 && index < units.length - 1)
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
}

export function DatabaseBackupsModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const project = useDatabaseStore((s) => s.project)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const databases = useDatabaseStore((s) => s.databases)
  const restoreBackup = useDatabaseStore((s) => s.restoreBackup)

  const [backups, setBackups] = useState<DatabaseBackup[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmRestore, setConfirmRestore] = useState<DatabaseBackup | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<DatabaseBackup | null>(null)

  const dbName = databases.find((d) => d.id === activeDbId)?.name ?? activeDbId ?? ''

  useEffect(() => {
    let cancelled = false
    if (!project || !activeDbId) return
    window.ptnotes.database
      .listBackups(project, activeDbId)
      .then((list) => {
        if (cancelled) return
        setBackups(list)
        setLoading(false)
      })
      .catch((e) => {
        if (cancelled) return
        setError(friendlyError(e))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [project, activeDbId])

  async function handleBackupNow(): Promise<void> {
    if (!project || !activeDbId || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setBackups(await window.ptnotes.database.createBackup(project, activeDbId))
      setNotice('Backup created.')
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleRestore(): Promise<void> {
    const target = confirmRestore
    if (!target || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await restoreBackup(target.filename)
      if (project && activeDbId) {
        setBackups(await window.ptnotes.database.listBackups(project, activeDbId))
      }
      setConfirmRestore(null)
      setNotice(`Restored the backup from ${formatTime(target.createdAt)}.`)
    } catch (e) {
      setConfirmRestore(null)
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(): Promise<void> {
    const target = confirmDelete
    if (!target || !project || !activeDbId || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setBackups(await window.ptnotes.database.deleteBackup(project, activeDbId, target.filename))
      setConfirmDelete(null)
    } catch (e) {
      setConfirmDelete(null)
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Modal title={`Backups — ${dbName}`} className="db-backups-modal" onClose={onClose}>
        <div className="db-backups-toolbar">
          <span className="db-backups-hint">
            A backup is saved automatically before every write; the newest {DATABASE_MAX_BACKUPS}{' '}
            are kept.
          </span>
          <button
            className="btn small"
            title="Back up this database now"
            disabled={busy}
            onClick={() => void handleBackupNow()}
          >
            <MdiIcon path={mdiContentSaveOutline} size={14} /> Back up now
          </button>
        </div>
        {error && <div className="db-action-error">{error}</div>}
        {notice && <div className="db-backups-notice">{notice}</div>}
        {loading ? (
          <div className="db-backups-empty">Loading backups…</div>
        ) : backups.length === 0 ? (
          <div className="db-backups-empty">No backups yet.</div>
        ) : (
          <div className="db-backups-list">
            {backups.map((backup) => (
              <div key={backup.filename} className="db-backup-row">
                <div className="db-backup-info">
                  <span className="db-backup-label">{backup.label}</span>
                  <span className="db-backup-meta">
                    {formatTime(backup.createdAt)} · {formatBytes(backup.size)}
                  </span>
                  <span className="db-backup-file" title={backup.filename}>
                    {backup.filename}
                  </span>
                </div>
                <div className="db-backup-actions">
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      setNotice('')
                      setConfirmRestore(backup)
                    }}
                  >
                    <MdiIcon path={mdiBackupRestore} size={14} /> Restore
                  </button>
                  <button
                    className="icon-btn small danger"
                    title="Delete backup"
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      setNotice('')
                      setConfirmDelete(backup)
                    }}
                  >
                    <MdiIcon path={mdiTrashCanOutline} size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
      {confirmRestore && (
        <ConfirmModal
          title="Restore Backup"
          message={`Replace the current database with the backup from ${formatTime(confirmRestore.createdAt)}? The current state is backed up first, so this can be undone.`}
          confirmLabel="Restore"
          disabled={busy}
          onClose={() => setConfirmRestore(null)}
          onConfirm={() => void handleRestore()}
        />
      )}
      {confirmDelete && (
        <ConfirmModal
          title="Delete Backup"
          message={`Delete the backup "${confirmDelete.filename}"? This cannot be undone.`}
          confirmLabel="Delete"
          disabled={busy}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </>
  )
}
