import { mdiChevronLeft, mdiChevronRight } from '@mdi/js'
import { MdiIcon } from './MdiIcon'
import type { ColumnResizeControls } from '../useColumnWidths'

export function ColumnResizer({
  columnKey,
  label,
  controls
}: {
  columnKey: string
  label: string
  controls: ColumnResizeControls
}): React.JSX.Element {
  return (
    <span
      className={`db-col-resizer${controls.resizingKey === columnKey ? ' active' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label} column`}
      title="Drag to resize · double-click to reset"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        controls.resetWidth(columnKey)
      }}
      onPointerDown={(e) => controls.startResize(columnKey, e)}
      onPointerMove={controls.moveResize}
      onPointerUp={controls.endResize}
      onPointerCancel={controls.endResize}
      onLostPointerCapture={controls.endResize}
    />
  )
}

export function GridPager({
  summary,
  page,
  totalPages,
  canPrev,
  canNext,
  onPrev,
  onNext
}: {
  summary: string
  page: number
  totalPages: number
  canPrev: boolean
  canNext: boolean
  onPrev: () => void
  onNext: () => void
}): React.JSX.Element {
  return (
    <div className="db-pager">
      <span className="db-row-summary">{summary}</span>
      <button
        type="button"
        className="icon-btn"
        title="Previous page"
        disabled={!canPrev}
        onClick={onPrev}
      >
        <MdiIcon path={mdiChevronLeft} size={16} />
      </button>
      <span className="db-page-info">
        Page {page}
        {totalPages > 1 ? ` of ${totalPages}` : ''}
      </span>
      <button
        type="button"
        className="icon-btn"
        title="Next page"
        disabled={!canNext}
        onClick={onNext}
      >
        <MdiIcon path={mdiChevronRight} size={16} />
      </button>
    </div>
  )
}
