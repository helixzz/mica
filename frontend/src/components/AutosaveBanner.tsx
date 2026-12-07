import { HistoryOutlined } from '@ant-design/icons'
import { Alert, Button, Space, Typography } from 'antd'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { MonoNum } from '@/components/ui/Mono'

interface Props {
  savedAt: number | null
  onRestore: () => void
  onDismiss: () => void
}

function relativeTime(ms: number, t: TFunction): string {
  const diff = Math.max(0, Date.now() - ms)
  const minutes = Math.round(diff / 60_000)
  if (minutes < 1) return t('autosave.just_now', 'just now')
  if (minutes === 1) return t('autosave.minute_ago', '1 minute ago')
  if (minutes < 60) {
    return t('autosave.minutes_ago', { defaultValue: '{{n}} minutes ago', n: minutes }) as string
  }
  const hours = Math.round(minutes / 60)
  if (hours === 1) return t('autosave.hour_ago', '1 hour ago')
  return t('autosave.hours_ago', { defaultValue: '{{n}} hours ago', n: hours }) as string
}

export function AutosaveBanner({ savedAt, onRestore, onDismiss }: Props) {
  const { t } = useTranslation()

  return (
    <div className="mica-autosave-banner" role="status">
      <Space size={8} align="center" style={{ minWidth: 0 }}>
        <HistoryOutlined style={{ fontSize: 14, color: 'var(--color-primary-500)', flexShrink: 0 }} />
        <Typography.Text style={{ fontSize: 13, fontWeight: 500 }}>
          {t('autosave.found_title', '检测到上次未保存草稿')}
        </Typography.Text>
        {savedAt && (
          <>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              ·
            </Typography.Text>
            <MonoNum style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
              {relativeTime(savedAt, t)}
            </MonoNum>
          </>
        )}
      </Space>
      <Space size={8} style={{ flexShrink: 0 }}>
        <Button size="small" type="text" onClick={onDismiss}>
          {t('autosave.discard', 'Discard')}
        </Button>
        <Button size="small" type="primary" onClick={onRestore}>
          {t('autosave.restore', 'Restore')}
        </Button>
      </Space>
    </div>
  )
}

export function AutosaveUnavailableBanner() {
  const { t } = useTranslation()
  return (
    <Alert
      type="warning"
      showIcon
      style={{ marginBottom: 12 }}
      message={t(
        'autosave.unavailable',
        'Autosave is unavailable — your browser may be in private mode or has disabled local storage. Unsaved changes may be lost.',
      )}
      closable
    />
  )
}
