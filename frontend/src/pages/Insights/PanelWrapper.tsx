import { Component, Suspense, useCallback, useState, type ErrorInfo, type ReactNode } from 'react'
import { Alert, Button, Skeleton, Tooltip, Typography, theme } from 'antd'
import {
  CloseOutlined,
  ColumnWidthOutlined,
  DragOutlined,
  ReloadOutlined,
} from '@ant-design/icons'
import { useTranslation } from 'react-i18next'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import { type PanelConfig } from '../../api'
import { type PanelDefinition } from './PanelRegistry'

class PanelErrorBoundary extends Component<
  { children: ReactNode; resetKey: number; fallbackTitle: string },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Render error' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Insights panel render error:', error, info)
  }

  componentDidUpdate(prevProps: { resetKey: number }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' })
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 14 }}>
          <Alert type="warning" showIcon message={this.props.fallbackTitle} description={this.state.message} />
        </div>
      )
    }
    return this.props.children
  }
}

interface PanelWrapperProps {
  panelDef: PanelDefinition
  config: PanelConfig
  isEditMode: boolean
  globalRefreshKey: number
  onRemove?: (id: string) => void
  onToggleWidth?: (id: string) => void
}

export default function PanelWrapper({
  panelDef,
  config,
  isEditMode,
  globalRefreshKey,
  onRemove,
  onToggleWidth,
}: PanelWrapperProps) {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const [localRefreshKey, setLocalRefreshKey] = useState(0)
  const [headerExtra, setHeaderExtra] = useState<ReactNode>(null)

  const handleHeaderExtra = useCallback((node: ReactNode) => {
    setHeaderExtra(node)
  }, [])

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: config.panel_id,
    disabled: !isEditMode,
  })

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    height: '100%',
    zIndex: isDragging ? 10 : 0,
    opacity: isDragging ? 0.55 : 1,
  }

  const PanelComponent = panelDef.component
  const isFullWidth = config.w >= 12
  const effectiveRefreshKey = globalRefreshKey + localRefreshKey

  return (
    <div ref={setNodeRef} style={style} {...attributes}>
      <section
        style={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          background: token.colorBgContainer,
          border: isEditMode
            ? `1px dashed var(--color-primary-400)`
            : `1px solid ${token.colorBorderSecondary}`,
          borderRadius: 'var(--radius-lg)',
          overflow: 'hidden',
        }}
      >
        {/* Single compact 44px panel header — panels never render an inner Card/header */}
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '8px 14px',
            minHeight: 44,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            background: 'var(--color-bg-subtle)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            {isEditMode && (
              <span
                {...listeners}
                style={{
                  cursor: 'grab',
                  display: 'inline-flex',
                  alignItems: 'center',
                  color: token.colorTextTertiary,
                }}
              >
                <DragOutlined />
              </span>
            )}
            <Typography.Text
              strong
              ellipsis
              style={{
                fontSize: 14,
                fontWeight: 600,
                letterSpacing: 'var(--tracking-heading-sm)',
              }}
            >
              {t(panelDef.titleKey)}
            </Typography.Text>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {!isEditMode && headerExtra}
            {!isEditMode && (
              <Tooltip title={t('common.refresh', '刷新')}>
                <Button
                  type="text"
                  size="small"
                  icon={<ReloadOutlined />}
                  onClick={() => setLocalRefreshKey((k) => k + 1)}
                  aria-label={t('common.refresh', '刷新')}
                />
              </Tooltip>
            )}
            {isEditMode && onToggleWidth && (
              <Tooltip
                title={
                  isFullWidth
                    ? t('insights.width_half', '切换为半宽 (50%)')
                    : t('insights.width_full', '切换为全宽 (100%)')
                }
              >
                <Button
                  type="text"
                  size="small"
                  icon={<ColumnWidthOutlined />}
                  onClick={() => onToggleWidth(config.panel_id)}
                >
                  {isFullWidth ? '100%' : '50%'}
                </Button>
              </Tooltip>
            )}
            {isEditMode && onRemove && (
              <Tooltip title={t('button.delete')}>
                <Button
                  type="text"
                  danger
                  size="small"
                  icon={<CloseOutlined />}
                  onClick={() => onRemove(config.panel_id)}
                  aria-label={t('button.delete')}
                />
              </Tooltip>
            )}
          </div>
        </header>

        {/* Single body surface with clean density */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            padding: panelDef.flushBody ? 0 : '12px 14px',
          }}
        >
          <PanelErrorBoundary
            resetKey={effectiveRefreshKey}
            fallbackTitle={t('error.load_failed')}
          >
            <Suspense
              fallback={
                <div style={{ padding: 14 }}>
                  <Skeleton active paragraph={{ rows: 4 }} />
                </div>
              }
            >
              <PanelComponent
                width={config.w}
                height={config.h}
                refreshKey={effectiveRefreshKey}
                onHeaderExtra={handleHeaderExtra}
              />
            </Suspense>
          </PanelErrorBoundary>
        </div>
      </section>
    </div>
  )
}
