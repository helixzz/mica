import type { ReactNode } from 'react'
import { createCache, StyleProvider } from '@ant-design/cssinjs'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { ConfigProvider, message, Modal, notification } from 'antd'
import { AxiosError, type AxiosResponse } from 'axios'
import { afterEach, beforeEach, vi } from 'vitest'

// message.*, notification.* and Modal.confirm() render outside the tree that
// renderWithProviders() wraps, so without this they would still inject AntD's
// rules into the jsdom document (see the note in utils.tsx).
const staticStyleCache = createCache()

/** Keep AntD's static popups cheap, and make sure none survives into the next test. */
export function setupStaticPopups() {
  beforeEach(() => {
    ConfigProvider.config({
      holderRender: (children: ReactNode) => (
        <StyleProvider cache={staticStyleCache} mock="server">
          {/* jsdom never ends a CSS transition, so a closed popup would stay. */}
          <ConfigProvider theme={{ token: { motion: false } }}>{children}</ConfigProvider>
        </StyleProvider>
      ),
    })
  })
  afterEach(() => {
    // destroy() would mount an empty holder when nothing was ever shown.
    act(() => {
      if (document.querySelector('.ant-message')) message.destroy()
      if (document.querySelector('.ant-notification')) notification.destroy()
      Modal.destroyAll()
    })
  })
}

/** The error axios rejects with when the backend answers `{ detail }`. */
export function apiError(status: number, detail: string): AxiosError {
  return new AxiosError(`HTTP ${status}`, undefined, undefined, undefined, {
    status,
    data: { detail },
  } as AxiosResponse)
}

/** A promise the test settles itself, to look at the UI while a request is in flight. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type FormControl = HTMLInputElement | HTMLTextAreaElement

/**
 * The control under a caption that is plain text rather than a `<label for>`:
 * the first one in the smallest box that holds both.
 */
export function controlUnder(caption: string, index = 0): FormControl {
  let box: HTMLElement | null = screen.getAllByText(caption)[index] ?? null
  while (box) {
    const control = box.querySelector<FormControl>('input, textarea')
    if (control) return control
    box = box.parentElement
  }
  throw new Error(`No form control under "${caption}"`)
}

export function type(control: HTMLElement, value: string) {
  fireEvent.change(control, { target: { value } })
  fireEvent.blur(control)
}

/** Open a Select and choose the option with this label. */
export async function pickOption(combobox: HTMLElement, label: string) {
  fireEvent.mouseDown(combobox)
  const option = await waitFor(() => {
    // rc-select gives every list the same id under test, so the list cannot be
    // looked up from the combobox. The one opened last is the last in the document.
    const match = Array.from(document.querySelectorAll<HTMLElement>('.ant-select-item-option'))
      .reverse()
      .find((el) => el.textContent?.trim() === label)
    if (!match) throw new Error(`No option "${label}"`)
    return match
  })
  fireEvent.click(option)
}

/** Type a date (YYYY-MM-DD) into a DatePicker and confirm it with Enter. */
export function typeDate(input: HTMLElement, value: string) {
  fireEvent.mouseDown(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 })
}

/** Choose a file through the Upload that wraps this trigger. */
export function chooseFile(trigger: HTMLElement, file: File) {
  let box: HTMLElement | null = trigger
  while (box) {
    const input = box.querySelector<HTMLInputElement>('input[type="file"]')
    if (input) {
      fireEvent.change(input, { target: { files: [file] } })
      return
    }
    box = box.parentElement
  }
  throw new Error('No file input around the trigger')
}

/**
 * Swallow the promise rejection of a refused form for one test.
 *
 * Some submit handlers await form.validateFields() outside their try block. The
 * user sees the right thing (field errors, nothing sent), but the rejection goes
 * unhandled and Vitest fails the whole run for it. Anything that is not a form
 * validation result is still reported. Returns the function that undoes it.
 */
export function ignoreUnhandledFormValidation(): () => void {
  const reporters = process.listeners('unhandledRejection')
  const filter = (reason: unknown, promise: Promise<unknown>) => {
    if ((reason as { errorFields?: unknown } | null)?.errorFields) return
    reporters.forEach((report) => report(reason, promise))
  }
  process.removeAllListeners('unhandledRejection')
  process.on('unhandledRejection', filter)
  return () => {
    process.off('unhandledRejection', filter)
    reporters.forEach((report) => process.on('unhandledRejection', report))
  }
}

/** jsdom has no object URLs. */
export function stubObjectUrls(url = 'blob:mock-url') {
  const createObjectURL = vi.fn(() => url)
  const revokeObjectURL = vi.fn()
  Object.defineProperty(URL, 'createObjectURL', { writable: true, value: createObjectURL })
  Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: revokeObjectURL })
  return { createObjectURL, revokeObjectURL }
}
