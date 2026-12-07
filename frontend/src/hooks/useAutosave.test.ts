import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAutosave } from './useAutosave'

describe('useAutosave', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does NOT trigger hasAutosave restore banner from current-session saves', () => {
    const { result } = renderHook(() => useAutosave('pr-new-test', 500))
    expect(result.current.hasAutosave).toBe(false)

    act(() => {
      result.current.save({ title: 'GPU Rack Purchase', currency: 'CNY' })
    })
    expect(result.current.status).toBe('saving')

    act(() => {
      vi.advanceTimersByTime(600)
    })

    // Saved silently in localStorage, status is 'saved', but restore banner must stay false!
    expect(result.current.status).toBe('saved')
    expect(result.current.lastSavedAt).not.toBeNull()
    expect(result.current.hasAutosave).toBe(false)
  })

  it('ignores default-only payloads (currency/requester_id/empty line)', () => {
    const { result } = renderHook(() => useAutosave('pr-new-empty', 200))
    act(() => {
      result.current.save({
        currency: 'CNY',
        requester_id: 'u-1',
        title: '',
        items: [{ item_id: null, item_name: '', unit_price: 0, qty: 1 }],
      })
      vi.advanceTimersByTime(300)
    })
    expect(localStorage.getItem('mica:autosave:pr-new-empty')).toBeNull()
    expect(result.current.hasAutosave).toBe(false)
  })

  it('offers restore only when a meaningful draft existed prior to mount and dismisses on edit', () => {
    localStorage.setItem(
      'mica:autosave:pr-new-prev',
      JSON.stringify({
        savedAt: Date.now() - 120_000,
        formValues: { title: 'Previous Unsaved PR', currency: 'CNY' },
      }),
    )

    const { result } = renderHook(() => useAutosave('pr-new-prev', 500))
    expect(result.current.hasAutosave).toBe(true)

    act(() => {
      result.current.save({ title: 'Started typing fresh PR', currency: 'CNY' })
    })
    // Once the user starts typing, the stale restore prompt disappears automatically.
    expect(result.current.hasAutosave).toBe(false)
  })
})
