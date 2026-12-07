import { useCallback, useEffect, useRef, useState } from 'react'

const PREFIX = 'mica:autosave:'

interface AutosaveState {
  savedAt: number
  formValues: Record<string, unknown>
}

export type AutosaveStatus = 'idle' | 'saving' | 'saved'

export interface AutosaveOptions {
  /** Keys that represent default initial values and shouldn't alone trigger a "restorable draft". */
  ignoreKeys?: string[]
}

export interface AutosaveReturn {
  storageAvailable: boolean
  /** True ONLY when a real draft from a PREVIOUS visit exists on mount and hasn't been restored/dismissed/superseded. */
  hasAutosave: boolean
  /** Timestamp of the previous-visit restorable draft (for AutosaveBanner). */
  savedAt: number | null
  /** Live silent-save status for the current editing session (shown quietly in footer). */
  status: AutosaveStatus
  /** Timestamp of the latest silent save in the current editing session. */
  lastSavedAt: number | null
  restore: () => Record<string, unknown> | null
  /** Dismiss the previous-visit banner without clearing current work (or clear storage too). */
  clear: () => void
  save: (values: Record<string, unknown>) => void
}

const DEFAULT_IGNORE_KEYS = new Set(['currency', 'requester_id'])

function isEmptyLineObject(obj: Record<string, unknown>): boolean {
  const meaningful = ['item_id', 'item_name', 'specification', 'supplier_id']
  const hasMeaningful = meaningful.some((k) => {
    const v = obj[k]
    return v !== null && v !== undefined && String(v).trim() !== ''
  })
  const hasPrice = Number(obj.unit_price || 0) > 0
  return !hasMeaningful && !hasPrice
}

function hasMeaningfulValues(
  v: Record<string, unknown>,
  ignoreKeys: Set<string> = DEFAULT_IGNORE_KEYS,
): boolean {
  for (const k of Object.keys(v)) {
    if (ignoreKeys.has(k)) continue
    const val = v[k]
    if (val === null || val === undefined || val === '') continue
    if (typeof val === 'string' && val.trim() === '') continue
    if (Array.isArray(val)) {
      if (val.length === 0) continue
      const anyNonEmpty = val.some((entry) => {
        if (entry && typeof entry === 'object') {
          return !isEmptyLineObject(entry as Record<string, unknown>)
        }
        return entry !== null && entry !== undefined && entry !== ''
      })
      if (anyNonEmpty) return true
      continue
    }
    return true
  }
  return false
}

function _storageAvailable(): boolean {
  try {
    const key = '__mica_storage_test__'
    localStorage.setItem(key, '1')
    localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

export function useAutosave(
  key: string,
  debounceMs = 2000,
  options?: AutosaveOptions,
): AutosaveReturn {
  const fullKey = `${PREFIX}${key}`
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Previous-session draft found on mount — NEVER re-populated by current-session `save()`.
  const [restorable, setRestorable] = useState<AutosaveState | null>(null)
  const [status, setStatus] = useState<AutosaveStatus>('idle')
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null)
  const storageAvailable = useRef(_storageAvailable()).current
  const ignoreSetRef = useRef<Set<string>>(
    options?.ignoreKeys ? new Set(options.ignoreKeys) : DEFAULT_IGNORE_KEYS,
  )

  useEffect(() => {
    if (!storageAvailable) return
    try {
      const raw = localStorage.getItem(fullKey)
      if (raw) {
        const parsed = JSON.parse(raw) as AutosaveState
        if (
          parsed.savedAt &&
          parsed.formValues &&
          hasMeaningfulValues(parsed.formValues, ignoreSetRef.current)
        ) {
          setRestorable(parsed)
        } else {
          // Clean up stale empty default-only snapshots left by earlier versions.
          localStorage.removeItem(fullKey)
          setRestorable(null)
        }
      } else {
        setRestorable(null)
      }
    } catch {
      setRestorable(null)
    }
  }, [fullKey, storageAvailable])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const save = useCallback(
    (values: Record<string, unknown>) => {
      if (!storageAvailable) return
      if (!hasMeaningfulValues(values, ignoreSetRef.current)) return
      // Once the user actively types in the current session, dismiss any stale restore prompt.
      setRestorable(null)
      setStatus('saving')
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        try {
          const now = Date.now()
          const entry: AutosaveState = { savedAt: now, formValues: values }
          localStorage.setItem(fullKey, JSON.stringify(entry))
          setLastSavedAt(now)
          setStatus('saved')
        } catch {
          setStatus('idle')
        }
      }, debounceMs)
    },
    [fullKey, debounceMs, storageAvailable],
  )

  const restore = useCallback((): Record<string, unknown> | null => {
    if (!storageAvailable || !restorable) return null
    const values = restorable.formValues
    setRestorable(null)
    setLastSavedAt(restorable.savedAt)
    setStatus('saved')
    return values
  }, [storageAvailable, restorable])

  const clear = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    try {
      localStorage.removeItem(fullKey)
    } catch {
      // ignore
    }
    setRestorable(null)
    setLastSavedAt(null)
    setStatus('idle')
  }, [fullKey])

  return {
    storageAvailable,
    hasAutosave: storageAvailable && restorable !== null,
    savedAt: restorable?.savedAt ?? null,
    status,
    lastSavedAt,
    restore,
    clear,
    save,
  }
}
