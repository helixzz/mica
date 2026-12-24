const TOKEN_KEY = 'mica.token'
const LOGIN_KEY = 'mica.loginId'
const OVERRIDE_KEY = 'mica.impersonation'

// Bind the page to one identity, even before a cross-tab storage event arrives.
// Never let a late request from the old React tree pick up the next identity.
let login = localStorage.getItem(TOKEN_KEY)
let loginId = localStorage.getItem(LOGIN_KEY)
let override = sessionStorage.getItem(OVERRIDE_KEY)
let leaving = false

export function isImpersonating() {
  return override !== null
}

function unchanged() {
  return !leaving && login === localStorage.getItem(TOKEN_KEY) &&
    loginId === localStorage.getItem(LOGIN_KEY) && override === sessionStorage.getItem(OVERRIDE_KEY)
}

export function getToken(): string | null {
  if (!unchanged() || !login) return null
  if (override === null) return login
  try {
    const session = JSON.parse(override)
    return session.loginId === loginId && typeof session.token === 'string' && session.token
      ? session.token : null
  } catch {
    return null
  }
}

export function setToken(token: string) {
  if (!unchanged()) throw new Error('Login changed')
  sessionStorage.removeItem(OVERRIDE_KEY)
  override = null
  loginId = crypto.getRandomValues(new Uint32Array(4)).join('-')
  localStorage.setItem(LOGIN_KEY, loginId)
  localStorage.setItem(TOKEN_KEY, token)
  login = token
}

export function clearToken() {
  if (!unchanged()) return
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(LOGIN_KEY)
  sessionStorage.removeItem(OVERRIDE_KEY)
  login = loginId = override = null
}

export function startImpersonation(token: string) {
  if (!token?.trim() || !getToken() || isImpersonating() || token === login) {
    throw new Error('Invalid impersonation session')
  }
  sessionStorage.setItem(OVERRIDE_KEY, JSON.stringify({ token, loginId }))
  leaving = true
  window.location.replace('/')
}

export function finishImpersonation() {
  if (!unchanged() || !isImpersonating()) return
  leaving = true
  sessionStorage.removeItem(OVERRIDE_KEY)
  window.location.replace('/admin/users')
}

function checkIdentity() {
  if (leaving || unchanged()) return
  leaving = true
  if (override === sessionStorage.getItem(OVERRIDE_KEY)) sessionStorage.removeItem(OVERRIDE_KEY)
  window.location.replace('/login')
}

window.addEventListener('storage', checkIdentity)
window.addEventListener('pageshow', checkIdentity)
