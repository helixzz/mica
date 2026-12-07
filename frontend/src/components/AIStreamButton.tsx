import { StopOutlined, ThunderboltOutlined, UndoOutlined } from '@ant-design/icons'
import { Button, Space, Tooltip } from 'antd'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/api'

interface Props {
  feature: 'pr_description_polish' | 'sku_suggest'
  body: { draft?: string; query?: string }
  onChunk: (text: string) => void
  onStart?: () => void
  onDone?: () => void
  onUndo?: () => void
  canUndo?: boolean
  disabled?: boolean
  disabledHint?: string
  available?: boolean
  size?: 'small' | 'middle' | 'large'
  label?: string
}

export function AIStreamButton({
  feature,
  body,
  onChunk,
  onStart,
  onDone,
  onUndo,
  canUndo = false,
  disabled,
  disabledHint,
  available = true,
  size = 'middle',
  label,
}: Props) {
  const { t } = useTranslation()
  const [running, setRunning] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const click = async () => {
    if (running) {
      abortRef.current?.abort()
      setRunning(false)
      return
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setRunning(true)
    onStart?.()
    try {
      await api.aiStream(
        feature,
        body,
        onChunk,
        () => {
          setRunning(false)
          onDone?.()
        },
        ctrl.signal,
      )
    } catch {
      setRunning(false)
    }
  }

  const isDisabled = !running && (disabled || !available)
  const tooltipText = !available
    ? t('message.ai_not_configured')
    : disabled && disabledHint
      ? disabledHint
      : undefined

  const btn = (
    <Button
      size={size}
      icon={
        running ? (
          <StopOutlined className="mica-ai-pulse" />
        ) : (
          <ThunderboltOutlined />
        )
      }
      onClick={() => void click()}
      disabled={isDisabled}
      danger={running}
      style={isDisabled ? { opacity: 0.6 } : undefined}
    >
      {running ? t('message.ai_thinking') : label || t('button.ai_polish')}
    </Button>
  )

  return (
    <Space size={6}>
      {canUndo && onUndo && !running && (
        <Button size={size} type="text" icon={<UndoOutlined />} onClick={onUndo}>
          {t('button.undo', '撤销')}
        </Button>
      )}
      {tooltipText ? (
        <Tooltip title={tooltipText}>
          <span style={{ display: 'inline-block' }}>{btn}</span>
        </Tooltip>
      ) : (
        btn
      )}
    </Space>
  )
}
