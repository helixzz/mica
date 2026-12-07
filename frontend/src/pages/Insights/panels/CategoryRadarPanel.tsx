import { useEffect, useState } from 'react'
import { Empty, Skeleton, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons'
import { useTranslation } from 'react-i18next'

import { api, type CategoryTrendItem } from '@/api'
import { fmtAmountNode, fmtQtyNode } from '@/utils/format'

import { type PanelProps } from '../PanelRegistry'

const { Text } = Typography

export default function CategoryRadarPanel({ refreshKey = 0 }: PanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<CategoryTrendItem[]>([])

  useEffect(() => {
    let cancelled = false
    async function fetchData() {
      try {
        setLoading(true)
        const result = await api.getInsightsCategoryTrends()
        if (!cancelled) {
          setData(
            [...result].sort(
              (a, b) => Math.abs(Number(b.change_pct ?? 0)) - Math.abs(Number(a.change_pct ?? 0)),
            ),
          )
        }
      } catch (error) {
        console.error('Failed to fetch category trends data:', error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void fetchData()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: ColumnsType<CategoryTrendItem> = [
    {
      title: t('item.category_label'),
      dataIndex: 'category_name',
      key: 'category_name',
      ellipsis: true,
      render: (text: string) => <Text strong>{text}</Text>,
    },
    {
      title: t('insights.change_pct'),
      dataIndex: 'change_pct',
      key: 'change_pct',
      align: 'right',
      width: 96,
      render: (pct: number | null | undefined) => {
        if (pct == null || !Number.isFinite(Number(pct))) {
          return <Text type="secondary">—</Text>
        }
        const n = Number(pct)
        if (n > 0) {
          return (
            <Text type="danger" style={{ fontFamily: 'var(--font-mono)' }}>
              <ArrowUpOutlined /> {n.toFixed(1)}%
            </Text>
          )
        }
        if (n < 0) {
          return (
            <Text type="success" style={{ fontFamily: 'var(--font-mono)' }}>
              <ArrowDownOutlined /> {Math.abs(n).toFixed(1)}%
            </Text>
          )
        }
        return <Text type="secondary">—</Text>
      },
    },
    {
      title: t('insights.current_price'),
      dataIndex: 'avg_price_current',
      key: 'avg_price_current',
      align: 'right',
      render: (price: number) => fmtAmountNode(price),
    },
    {
      title: t('insights.prev_price'),
      dataIndex: 'avg_price_prev',
      key: 'avg_price_prev',
      align: 'right',
      render: (price: number) => <Text type="secondary">{fmtAmountNode(price)}</Text>,
    },
    {
      title: t('insights.volume'),
      dataIndex: 'volume_current',
      key: 'volume_current',
      align: 'right',
      width: 76,
      render: (vol: number) => fmtQtyNode(vol),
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
    <Table<CategoryTrendItem>
      columns={columns}
      dataSource={data}
      rowKey="category_id"
      pagination={false}
      size="small"
      scroll={{ y: 270, x: 'max-content' }}
    />
  )
}
