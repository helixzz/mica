import { Alert, Button, message, theme } from 'antd'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { api, type User } from '@/api'
import { finishImpersonation, isImpersonating } from '@/auth/impersonation'

export function ImpersonationBanner({ user }: { user: User }) {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const [stopping, setStopping] = useState(false)
  const navigate = useNavigate()
  const active = isImpersonating()

  // noopener tabs don't inherit sessionStorage. Keep internal links, including
  // preview links rendered in portals and modified clicks, in this tab.
  useEffect(() => {
    if (!active) return
    const keepInTab = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest('a[href]')
      if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin || link.hasAttribute('download')) return
      if (event.button > 1 || (link.target !== '_blank' && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.button)) return
      event.preventDefault()
      event.stopPropagation()
      navigate(link.pathname + link.search + link.hash)
    }
    document.addEventListener('click', keepInTab, true)
    document.addEventListener('auxclick', keepInTab, true)
    return () => {
      document.removeEventListener('click', keepInTab, true)
      document.removeEventListener('auxclick', keepInTab, true)
    }
  }, [active, navigate])

  if (!active) return null

  const stop = async () => {
    setStopping(true)
    try {
      const result = await api.stopImpersonation()
      if (result.ok !== true) throw new Error('Unexpected stop response')
      finishImpersonation()
    } catch {
      void message.error(t('impersonation.stopFailed'))
      setStopping(false)
    }
  }

  return (
    <Alert
      banner
      type="warning"
      showIcon
      style={{ position: 'sticky', top: 56, zIndex: token.zIndexPopupBase - 1, overflowWrap: 'anywhere' }}
      message={t('impersonation.active', { name: `${user.display_name} (${user.username})` })}
      action={<Button size="small" onClick={stop} loading={stopping}>{t('impersonation.stop')}</Button>}
    />
  )
}
