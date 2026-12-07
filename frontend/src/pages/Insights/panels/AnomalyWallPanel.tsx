import { useEffect, useState } from 'react'
import { Skeleton, Space, Typography } from 'antd'
import {
  CheckCircleFilled,
  ClockCircleOutlined,
  DollarOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { useTranslation } from 'react-i18next'

import { api, type AnomalyItem } from '@/api'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'

import { type PanelProps } from '../PanelRegistry'

dayjs.extend(relativeTime)

const { Text } = Typography

const getIconForType = (type: string) => {
  switch (type) {
    case 'price_anomaly':
      return <DollarOutlined />
    case 'overdue_delivery':
      return <ClockCircleOutlined />
    case 'approval_stale':
      return <ExclamationCircleOutlined />
    default:
      return <WarningOutlined />
  }
}

export default function AnomalyWallPanel({ refreshKey = 0, onHeaderExtra }: PanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([])

  useEffect(() => {
    let cancelled = false
    const fetchData = async () => {
      try {
        setLoading(true)
        const result = await api.getInsightsAnomalyWall()
        if (cancelled) return
        const sorted = [...result.anomalies].sort((a, b) => {
          if (a.severity === 'critical' && b.severity !== 'critical') return -1
          if (a.severity !== 'critical' && b.severity === 'critical') return 1
          return dayjs(b.created_at).valueOf() - dayjs(a.created_at).valueOf()
        })
        setAnomalies(sorted)
      } catch (err) {
        console.error('Failed to fetch anomaly wall:', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void fetchData()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  useEffect(() => {
    if (!onHeaderExtra) return
    if (!loading && anomalies.length > 0) {
      onHeaderExtra(<StatusTag state="error">{anomalies.length}</StatusTag>)
    } else {
      onHeaderExtra(null)
    }
    return () => onHeaderExtra(null)
  }, [onHeaderExtra, loading, anomalies.length])

  if (loading) {
    return <Skeleton active paragraph={{ rows: 5 }} />
  }

  if (anomalies.length === 0) {
    return (
      <div
        style={{
          padding: '32px 0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          color: 'var(--color-state-success-600)',
        }}
      >
        <CheckCircleFilled style={{ fontSize: 32 }} />
        <Text strong style={{ fontSize: 14 }}>
          {t('insights.no_anomalies')}
        </Text>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
      {anomalies.map((anomaly, index) => {
        const isCritical = anomaly.severity === 'critical'
        const stripe = isCritical
          ? 'var(--color-state-error-500)'
          : 'var(--color-state-warning-500)'
        return (
          <div
            key={`${anomaly.type}-${index}`}
            style={{
              background: 'var(--color-bg-subtle)',
              border: '1px solid var(--color-border-hairline)',
              borderInlineStart: `3px solid ${stripe}`,
              borderRadius: 'var(--radius-sm)',
              padding: '8px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Space size={6} style={{ minWidth: 0 }}>
                <span style={{ color: stripe }}>{getIconForType(anomaly.type)}</span>
                <Text strong ellipsis style={{ fontSize: 13 }}>
                  {anomaly.title}
                </Text>
              </Space>
              <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}>
                {dayjs(anomaly.created_at).fromNow()}
              </Text>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text type="secondary" style={{ fontSize: 12, flex: 1 }}>
                {anomaly.description}
              </Text>
              {anomaly.entity_type && anomaly.entity_id ? (
                <ResourcePreviewLink
                  type={anomaly.entity_type}
                  id={anomaly.entity_id}
                  label={anomaly.entity_label || t('insights.view_details')}
                  mono={anomaly.entity_type !== 'supplier' && anomaly.entity_type !== 'item'}
                />
              ) : anomaly.link ? (
                <a
                  href={anomaly.link}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}
                >
                  {t('insights.view_details')} <ExportOutlined style={{ fontSize: 12 }} />
                </a>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}
