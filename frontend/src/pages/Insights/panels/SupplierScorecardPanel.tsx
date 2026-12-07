import { useEffect, useState } from 'react'
import { Empty, Progress, Skeleton, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useTranslation } from 'react-i18next'

import { api, type SupplierScorecardItem } from '@/api'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtAmountNode } from '@/utils/format'

import { type PanelProps } from '../PanelRegistry'

export default function SupplierScorecardPanel({ refreshKey = 0 }: PanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<SupplierScorecardItem[]>([])

  useEffect(() => {
    let cancelled = false
    async function fetchData() {
      try {
        setLoading(true)
        const result = await api.getInsightsSupplierScorecard()
        if (!cancelled) {
          setData([...result].sort((a, b) => Number(b.score ?? -1) - Number(a.score ?? -1)))
        }
      } catch (error) {
        console.error('Failed to fetch supplier scorecard data:', error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void fetchData()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: ColumnsType<SupplierScorecardItem> = [
    {
      title: t('field.supplier'),
      dataIndex: 'supplier_name',
      key: 'supplier_name',
      ellipsis: true,
      render: (text: string, record) => (
        <ResourcePreviewLink
          type="supplier"
          id={record.supplier_id}
          label={text}
          mono={false}
        />
      ),
    },
    {
      title: t('insights.score'),
      dataIndex: 'score',
      key: 'score',
      width: 72,
      align: 'center',
      render: (score: number | null | undefined) => {
        if (score == null || !Number.isFinite(Number(score))) {
          return <span style={{ color: 'var(--color-text-tertiary)' }}>—</span>
        }
        const n = Number(score)
        return (
          <StatusTag state={n >= 80 ? 'success' : n >= 60 ? 'warning' : 'error'}>
            {Math.round(n)}
          </StatusTag>
        )
      },
    },
    {
      title: t('insights.on_time_rate'),
      dataIndex: 'on_time_rate',
      key: 'on_time_rate',
      width: 120,
      render: (rate: number | null | undefined) => {
        if (rate == null || !Number.isFinite(Number(rate))) {
          return <span style={{ color: 'var(--color-text-tertiary)' }}>—</span>
        }
        const n = Number(rate)
        return (
          <Progress
            percent={Math.round(n)}
            size="small"
            status={n >= 90 ? 'success' : n >= 70 ? 'normal' : 'exception'}
          />
        )
      },
    },
    {
      title: t('insights.avg_days'),
      dataIndex: 'avg_delivery_days',
      key: 'avg_delivery_days',
      width: 76,
      align: 'right',
      render: (days: number | null | undefined) =>
        days != null && Number.isFinite(Number(days)) ? (
          <span style={{ fontFamily: 'var(--font-mono)' }}>{Number(days).toFixed(1)}d</span>
        ) : (
          <span style={{ color: 'var(--color-text-tertiary)' }}>—</span>
        ),
    },
    {
      title: t('field.total_amount'),
      dataIndex: 'total_amount',
      key: 'total_amount',
      align: 'right',
      render: (amount: number | null | undefined) =>
        amount != null ? fmtAmountNode(amount) : '—',
    },
  ]

  if (loading) {
    return (
      <div style={{ padding: 14 }}>
        <Skeleton active paragraph={{ rows: 4 }} />
      </div>
    )
  }

  if (data.length === 0) {
    return (
      <div style={{ padding: 24 }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
      </div>
    )
  }

  return (
    <Table<SupplierScorecardItem>
      columns={columns}
      dataSource={data}
      rowKey="supplier_id"
      pagination={false}
      size="small"
      scroll={{ y: 270, x: 'max-content' }}
    />
  )
}
