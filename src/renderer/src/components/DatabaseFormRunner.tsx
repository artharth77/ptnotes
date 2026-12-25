import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { mdiFormSelect, mdiPencilOutline, mdiPlayOutline, mdiTrashCanOutline } from '@mdi/js'
import type { FormLayout } from '@shared/databaseForms'
import {
  allFormElements,
  formOptionQueryTargets,
  validateDatabaseForm,
  type DatabaseForm,
  type FormValidationIssue
} from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { ConfirmModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { FormDesigner } from './DatabaseFormDesigner'
import { FormUse } from './DatabaseFormUse'
import { friendlyError } from '../errors'

type FormMode = 'design' | 'use'

function initialFormPlan(
  form: DatabaseForm,
  table: Parameters<typeof validateDatabaseForm>[1]
): { mode: FormMode; pendingCheck: boolean; hasErrors: boolean } {
  const base = validateDatabaseForm({ object: form.object, layout: form.layout }, table)
  const eligible = allFormElements(form.layout).length > 0 && base.errors.length === 0
  const pendingCheck = eligible && formOptionQueryTargets(form.layout).length > 0
  return {
    mode: eligible && !pendingCheck ? 'use' : 'design',
    pendingCheck,
    hasErrors: base.errors.length > 0
  }
}

export function FormRunner({ form }: { form: DatabaseForm }): React.JSX.Element {
  const schema = useDatabaseStore((s) => s.schema)
  const deleteForm = useDatabaseStore((s) => s.deleteForm)
  const project = useDatabaseStore((s) => s.project)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const table = schema?.tables.find((item) => item.name === form.object) ?? null

  const [draft, setDraft] = useState<{ name: string; layout: FormLayout }>(() => ({
    name: form.name,
    layout: form.layout
  }))
  const syncedFormNameRef = useRef(form.name)
  useEffect(() => {
    const previousName = syncedFormNameRef.current
    if (previousName === form.name) return
    syncedFormNameRef.current = form.name
    setDraft((previous) =>
      previous.name === previousName || previous.name.trim() === previousName
        ? { ...previous, name: form.name }
        : previous
    )
  }, [form.name])
  const [useDirty, setUseDirty] = useState(false)
  const [useStatus, setUseStatus] = useState('')
  const [pendingDesign, setPendingDesign] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const baseValidation = useMemo(
    () => validateDatabaseForm({ object: form.object, layout: draft.layout }, table),
    [form.object, draft.layout, table]
  )

  const [initialPlan] = useState(() => initialFormPlan(form, table))
  const [mode, setMode] = useState<FormMode>(() => initialPlan.mode)
  const [openingCheck, setOpeningCheck] = useState(() => initialPlan.pendingCheck)
  const [showIssues, setShowIssues] = useState(
    () => initialPlan.pendingCheck || initialPlan.hasErrors
  )
  const [pendingUse, setPendingUse] = useState(false)
  const [sqlCheck, setSqlCheck] = useState<{
    signature: string
    checking: boolean
    issues: FormValidationIssue[]
  }>(() => ({ signature: '[]', checking: false, issues: [] }))

  const allSqlTargets = useMemo(() => formOptionQueryTargets(draft.layout), [draft.layout])
  const staticErrorKey = useMemo(() => {
    const ids = new Set<string>()
    for (const issue of baseValidation.errors) {
      if (issue.elementId) ids.add(issue.elementId)
    }
    return [...ids].sort().join('|')
  }, [baseValidation.errors])
  const preflightTargets = useMemo(() => {
    if (!table || table.kind !== 'table') return []
    const blocked = new Set(staticErrorKey ? staticErrorKey.split('|') : [])
    return allSqlTargets.filter((target) => target.sql.trim() && !blocked.has(target.elementId))
  }, [allSqlTargets, staticErrorKey, table])
  const preflightSignature = useMemo(
    () =>
      JSON.stringify(
        preflightTargets.map((target) => [
          target.elementId,
          target.column,
          target.sql,
          target.params.map((param) => [param.name, param.column])
        ])
      ),
    [preflightTargets]
  )
  const baseErrorCount = baseValidation.errors.length
  const openingCheckRef = useRef(initialPlan.pendingCheck)
  const pendingUseRef = useRef(false)
  const sqlSeq = useRef(0)

  useEffect(() => {
    const signature = preflightSignature
    if (signature === '[]') {
      const seq = ++sqlSeq.current
      const timer = window.setTimeout(() => {
        if (seq !== sqlSeq.current) return
        setSqlCheck((previous) =>
          previous.signature === '[]' && !previous.checking && previous.issues.length === 0
            ? previous
            : { signature: '[]', checking: false, issues: [] }
        )
        if (openingCheckRef.current) {
          openingCheckRef.current = false
          setOpeningCheck(false)
          setShowIssues(true)
          setMode('design')
          return
        }
        if (pendingUseRef.current) {
          pendingUseRef.current = false
          setPendingUse(false)
          const canUse = baseErrorCount === 0
          setShowIssues(!canUse)
          setMode(canUse ? 'use' : 'design')
        }
      }, 0)
      return () => window.clearTimeout(timer)
    }
    const targets = preflightTargets
    const seq = ++sqlSeq.current
    let cancelled = false
    const settle = (issues: FormValidationIssue[]): void => {
      if (cancelled || seq !== sqlSeq.current) return
      setSqlCheck({ signature, checking: false, issues })
      const canUse = baseErrorCount === 0 && issues.length === 0
      if (openingCheckRef.current) {
        openingCheckRef.current = false
        setOpeningCheck(false)
        setShowIssues(!canUse)
        setMode(canUse ? 'use' : 'design')
        return
      }
      if (pendingUseRef.current) {
        pendingUseRef.current = false
        setPendingUse(false)
        setShowIssues(!canUse)
        setMode(canUse ? 'use' : 'design')
      }
    }
    const run = async (): Promise<void> => {
      setSqlCheck((previous) => ({
        signature,
        checking: true,
        issues: previous.signature === signature ? previous.issues : []
      }))
      if (!project || !activeDbId) {
        settle(
          targets.map((target) => ({
            severity: 'error',
            elementId: target.elementId,
            column: target.column,
            message: 'SQL options could not be checked because the database is not open.'
          }))
        )
        return
      }
      const issues: FormValidationIssue[] = []
      for (const target of targets) {
        if (cancelled || seq !== sqlSeq.current) return
        try {
          await window.ptnotes.database.runFormOptionQuery(project, activeDbId, {
            sql: target.sql,
            params: {},
            prepareOnly: true
          })
        } catch (error) {
          if (cancelled || seq !== sqlSeq.current) return
          issues.push({
            severity: 'error',
            elementId: target.elementId,
            column: target.column,
            message: `SQL options could not be prepared: ${friendlyError(error)}`
          })
        }
      }
      settle(issues)
    }
    const delay = openingCheckRef.current || pendingUseRef.current ? 0 : 250
    const timer = window.setTimeout(() => {
      void run()
    }, delay)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [preflightSignature, preflightTargets, project, activeDbId, baseErrorCount])

  const sqlChecking =
    preflightSignature !== '[]' && (sqlCheck.signature !== preflightSignature || sqlCheck.checking)
  const sqlIssues = useMemo(
    () => (sqlCheck.signature === preflightSignature ? sqlCheck.issues : []),
    [sqlCheck.signature, sqlCheck.issues, preflightSignature]
  )

  const validation = useMemo(() => {
    const issues = [...baseValidation.issues, ...sqlIssues]
    return {
      issues,
      errors: issues.filter((issue) => issue.severity === 'error'),
      warnings: issues.filter((issue) => issue.severity === 'warning')
    }
  }, [baseValidation, sqlIssues])

  const onDraftChange = useCallback((name: string, layout: FormLayout): void => {
    pendingUseRef.current = false
    setPendingUse(false)
    setDraft({ name, layout })
  }, [])

  const showingDesign = mode === 'design' || validation.errors.length > 0
  const checkingForm = openingCheck || pendingUse

  function requestMode(next: FormMode): void {
    if (openingCheck) return
    if (next === 'use') {
      if (mode === 'use' && validation.errors.length === 0 && !sqlChecking) return
      if (validation.errors.length > 0) {
        pendingUseRef.current = false
        setPendingUse(false)
        setShowIssues(true)
        setMode('design')
        return
      }
      if (sqlChecking) {
        pendingUseRef.current = true
        setPendingUse(true)
        setMode('design')
        return
      }
      pendingUseRef.current = false
      setPendingUse(false)
      setShowIssues(false)
      setMode('use')
      return
    }
    pendingUseRef.current = false
    setPendingUse(false)
    if (mode === 'design') return
    if (showingDesign) {
      setMode('design')
      setUseDirty(false)
      setShowIssues(validation.errors.length > 0)
      return
    }
    if (useDirty) {
      setPendingDesign(true)
      return
    }
    setMode('design')
    setShowIssues(validation.errors.length > 0)
  }

  async function confirmDelete(): Promise<void> {
    setDeleteOpen(false)
    await deleteForm(form.id)
  }

  const displayName = draft.name.trim() || form.name
  const elementCount = allFormElements(draft.layout).length
  const meta = table
    ? `Table ${table.name} · ${elementCount} element${elementCount === 1 ? '' : 's'}`
    : `Table ${form.object} (missing)`

  return (
    <div className="db-workspace db-form-workspace">
      <div className="db-header db-fd-header">
        <div className="db-header-title">
          <MdiIcon path={mdiFormSelect} size={18} />
          <h2>{displayName}</h2>
          <span className="db-badge form">Form</span>
          <span className="db-header-meta">
            {meta}
            {checkingForm
              ? ' · Checking form…'
              : !showingDesign && useStatus
                ? ` · ${useStatus}`
                : ''}
            {!showingDesign && useDirty ? ' · Unsaved changes' : ''}
          </span>
        </div>
        <div className="db-header-actions db-form-header-actions">
          <div className="view-toggle" role="group" aria-label="Form mode">
            <button
              type="button"
              className={`view-btn${showingDesign ? ' active' : ''}`}
              title="Design form"
              disabled={openingCheck}
              onClick={() => requestMode('design')}
            >
              <MdiIcon path={mdiPencilOutline} size={15} />
              <span>Design</span>
            </button>
            <button
              type="button"
              className={`view-btn${!showingDesign ? ' active' : ''}`}
              title={
                validation.errors.length > 0
                  ? 'Fix validation issues before using this form'
                  : 'Use form'
              }
              disabled={openingCheck}
              onClick={() => requestMode('use')}
            >
              <MdiIcon path={mdiPlayOutline} size={15} />
              <span>Use</span>
              {validation.errors.length > 0 && (
                <span className="db-fd-mode-issue">{validation.errors.length}</span>
              )}
            </button>
          </div>
          <button
            type="button"
            className="icon-btn danger"
            title="Delete form"
            onClick={() => setDeleteOpen(true)}
          >
            <MdiIcon path={mdiTrashCanOutline} size={16} />
            <span>Delete form</span>
          </button>
        </div>
      </div>

      {openingCheck ? (
        <div className="db-form-checking">
          <span className="db-form-checking-spinner" />
          <span>Checking form…</span>
        </div>
      ) : showingDesign ? (
        <FormDesigner
          form={form}
          initialName={draft.name}
          initialLayout={draft.layout}
          table={table}
          validation={validation}
          showIssues={showIssues}
          onDraftChange={onDraftChange}
          onDismissIssues={() => setShowIssues(false)}
        />
      ) : (
        <FormUse
          layout={draft.layout}
          table={table!}
          onDirtyChange={setUseDirty}
          onStatusChange={setUseStatus}
        />
      )}

      {pendingDesign && (
        <ConfirmModal
          title="Unsaved changes"
          message="This record has unsaved changes. Discard them and switch to Design?"
          confirmLabel="Discard and switch"
          onClose={() => setPendingDesign(false)}
          onConfirm={() => {
            setPendingDesign(false)
            setUseDirty(false)
            setMode('design')
            setShowIssues(validation.errors.length > 0)
          }}
        />
      )}
      {deleteOpen && (
        <ConfirmModal
          title="Delete Form"
          message={`Delete the form "${displayName}"? The table and its records are not changed.`}
          confirmLabel="Delete"
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  )
}
