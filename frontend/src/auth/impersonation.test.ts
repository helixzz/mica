import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/i18n', () => ({ default: { language: 'zh-CN' } }))
const replace = vi.fn()

beforeEach(() => {
  vi.resetModules()
  replace.mockClear()
  vi.stubGlobal('window', { location: { replace }, addEventListener: vi.fn() })
  localStorage.setItem('mica.token', 'admin')
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

async function enter() {
  const auth = await import('./impersonation')
  auth.startImpersonation('target')
  expect(auth.getToken()).toBeNull()
  expect(replace).toHaveBeenCalledWith('/')
  expect(localStorage.getItem('mica.token')).toBe('admin')
  vi.resetModules()
  return import('./impersonation')
}

it('switches identities only across document loads and stops with the target bearer', async () => {
  const auth = await enter()
  expect(auth.getToken()).toBe('target')
  expect(() => auth.startImpersonation('nested')).toThrow()
  const { client } = await import('@/api/client')
  const { api } = await import('@/api')
  client.defaults.adapter = async config => {
    expect(config.url).toBe('/auth/impersonate/stop')
    expect(config.method).toBe('post')
    expect(config.headers.Authorization).toBe('Bearer target')
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ok: true } }
  }
  expect(await api.stopImpersonation()).toEqual({ ok: true })
  auth.finishImpersonation()
  expect(auth.getToken()).toBeNull()
  expect(replace).toHaveBeenLastCalledWith('/admin/users')
  vi.resetModules()
  expect((await import('./impersonation')).getToken()).toBe('admin')
})

it('handles concurrent 401 responses once without clearing the original login', async () => {
  const auth = await enter()
  const { client } = await import('@/api/client')
  client.defaults.adapter = config => Promise.reject({ config, response: { status: 401 } })
  await Promise.allSettled([client.get('/auth/me'), client.get('/notifications')])
  expect(replace).toHaveBeenCalledTimes(2)
  expect(auth.getToken()).toBeNull()
  expect(sessionStorage.getItem('mica.impersonation')).toBeNull()
  expect(localStorage.getItem('mica.token')).toBe('admin')
})

it('does not borrow or clear another tab’s new login even before the storage event', async () => {
  const auth = await enter()
  localStorage.setItem('mica.token', 'someone-else')
  expect(auth.getToken()).toBeNull()
  auth.clearToken()
  expect(localStorage.getItem('mica.token')).toBe('someone-else')
})

it('logs out both identities', async () => {
  const auth = await enter()
  auth.clearToken()
  expect(auth.getToken()).toBeNull()
  expect(sessionStorage.getItem('mica.impersonation')).toBeNull()
  expect(localStorage.getItem('mica.token')).toBeNull()
})

it('fails closed if the tab override is damaged or disappears', async () => {
  sessionStorage.setItem('mica.impersonation', '{')
  const auth = await import('./impersonation')
  expect(auth.getToken()).toBeNull()
  sessionStorage.clear()
  expect(auth.getToken()).toBeNull()
})
