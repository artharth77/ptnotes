import { useEffect, useState } from 'react'
import type { DatabaseBlobPreview, DatabaseSqlParam } from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { Modal } from './Modal'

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

export function DatabaseBlobModal({
  object,
  column,
  rowKey,
  onClose
}: {
  object: string
  column: string
  rowKey: DatabaseSqlParam[]
  onClose: () => void
}): React.JSX.Element {
  const project = useDatabaseStore((s) => s.project)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const keyText = JSON.stringify(rowKey)
  const [preview, setPreview] = useState<DatabaseBlobPreview | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    if (!project || !activeDbId) return
    const key = JSON.parse(keyText) as DatabaseSqlParam[]
    window.ptnotes.database
      .readBlob(project, activeDbId, { object, column, key })
      .then((result) => {
        if (!cancelled) setPreview(result)
      })
      .catch((e) => {
        if (!cancelled) setError(friendlyError(e))
      })
    return () => {
      cancelled = true
    }
  }, [project, activeDbId, object, column, keyText])

  return (
    <Modal title={`BLOB — ${column}`} className="db-blob-modal" onClose={onClose}>
      {error && <div className="db-action-error">{error}</div>}
      {!preview && !error && <div className="db-blob-loading">Loading binary data…</div>}
      {preview && (
        <>
          <div className="db-blob-meta">
            {formatBytes(preview.size)}
            {preview.mime ? ` · ${preview.mime}` : ''}
            {preview.truncated ? ' · preview truncated' : ''}
          </div>
          {preview.kind === 'image' && preview.dataUrl ? (
            <div className="db-blob-image-wrap">
              <img className="db-blob-image" src={preview.dataUrl} alt={`${column} preview`} />
            </div>
          ) : (
            <pre className={`db-blob-text${preview.kind === 'binary' ? ' db-blob-hex' : ''}`}>
              {preview.text ?? ''}
            </pre>
          )}
        </>
      )}
    </Modal>
  )
}
