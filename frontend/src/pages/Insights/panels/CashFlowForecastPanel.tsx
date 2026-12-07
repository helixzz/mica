import { useEffect, useMemo, useState } from 'react'
import { Col, Empty, Row, Select, Skeleton, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useTranslation } from 'react-i18next'

import { api, type CashFlowData, type CashFlowMonth } from '@/api'
import { fmtAmountNode } from '@/utils/format'

import { type PanelProps } from '../PanelRegistry'

const { Text } = Typography

const PLANNED_COLOR = 'var(--color-primary-300)'
const CONFIRMED_COLOR = 'var(--color-state-success-500)'

export default function CashFlowForecastPanel({ refreshKey = 0, onHeaderExtra }: PanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<CashFlowData | null>(null)
  const [currency, setCurrency] = useState('CNY')

  useEffect(() => {
    let cancelled = false
    const fetchData = async () => {
      try {
        setLoading(true)
        const result = await api.getInsightsCashFlow(3, currency)
        if (!cancelled) setData(result)
      } catch (err) {
        console.error('Failed to fetch cash flow forecast:', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void fetchData()
    return () => {
      cancelled = true
    }
  }, [currency, refreshKey])

  const activeCurrency = data?.currency ?? currency
  const availableCurrencies = data?.available_currencies ?? ['CNY']

  useEffect(() => {
    if (!onHeaderExtra) return
    if (availableCurrencies.length > 1) {
      onHeaderExtra(
        <Select
          size="small"
          value={currency}
          onChange={setCurrency}
          style={{ width: 82 }}
          options={availableCurrencies.map((c) => ({ value: c, label: c }))}
        />,
      )
    } else {
      onHeaderExtra(null)
    }
    return () => onHeaderExtra(null)
  }, [onHeaderExtra, currency, availableCurrencies.join(',')])

  const maxValue = useMemo(() => {
    if (!data || !data.months.length) return 0
    return Math.max(...data.months.map((m) => m.planned + m.confirmed))
  }, [data])

  const columns: ColumnsType<CashFlowMonth> = [
    {
      title: t('dashboard.forecast_month_col'),
      dataIndex: 'month',
      key: 'month',
      render: (m: string) => <span style={{ fontFamily: 'var(--font-mono)' }}>{m}</span>,
    },
    {
      title: t('insights.planned_amount'),
      dataIndex: 'planned',
      key: 'planned',
      align: 'right',
      render: (val: number) => (
        <Text style={{ color: 'var(--color-primary-600)' }}>
          {fmtAmountNode(val, activeCurrency)}
        </Text>
      ),
    },
    {
      title: t('insights.confirmed_amount'),
      dataIndex: 'confirmed',
      key: 'confirmed',
      align: 'right',
      render: (val: number) => (
        <Text style={{ color: 'var(--color-state-success-600)' }}>
          {fmtAmountNode(val, activeCurrency)}
        </Text>
      ),
    },
    {
      title: t('insights.net_outflow'),
      dataIndex: 'net_outflow',
      key: 'net_outflow',
      align: 'right',
      render: (val: number) => <Text strong>{fmtAmountNode(val, activeCurrency)}</Text>,
    },
  ]

  if (loading) {
    return <Skeleton active paragraph={{ rows: 5 }} />
  }

  if (!data || data.months.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Row gutter={10}>
        <Col span={12}>
          <div
            style={{
              background: 'var(--color-bg-subtle)',
              border: '1px solid var(--color-border-hairline)',
              borderRadius: 'var(--radius-md)',
              padding: '8px 10px',
            }}
          >
            <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
              {t('insights.planned_amount')}
            </Text>
            <Text strong style={{ fontSize: 16, color: 'var(--color-primary-600)' }}>
              {fmtAmountNode(data.total_planned, activeCurrency)}
            </Text>
          </div>
        </Col>
        <Col span={12}>
          <div
            style={{
              background: 'var(--color-bg-subtle)',
              border: '1px solid var(--color-border-hairline)',
              borderRadius: 'var(--radius-md)',
              padding: '8px 10px',
            }}
          >
            <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
              {t('insights.confirmed_amount')}
            </Text>
            <Text strong style={{ fontSize: 16, color: 'var(--color-state-success-600)' }}>
              {fmtAmountNode(data.total_confirmed, activeCurrency)}
            </Text>
          </div>
        </Col>
      </Row>

      <div style={{ height: 124, width: '100%' }}>
        <BarChart months={data.months} maxValue={maxValue} />
      </div>

      <Table<CashFlowMonth>
        dataSource={data.months}
        columns={columns}
        rowKey="month"
        pagination={false}
        size="small"
      />
    </div>
  )
}

function BarChart({ months, maxValue }: { months: CashFlowMonth[]; maxValue: number }) {
  const width = 560
  const height = 124
  const padTop = 8
  const padBottom = 24
  const padLeft = 52
  const padRight = 10
  const innerW = width - padLeft - padRight
  const innerH = height - padTop - padBottom

  const scale = maxValue > 0 ? innerH / maxValue : 0
  const groupW = innerW / Math.max(months.length, 1)
  const barW = Math.min(36, groupW * 0.55)

  const yTicks = 3
  const tickValues = Array.from({ length: yTicks + 1 }, (_, i) => (maxValue * i) / yTicks)

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: '100%', height: '100%', overflow: 'visible' }}
    >
      {tickValues.map((v, i) => {
        const y = padTop + innerH - v * scale
        return (
          <g key={i}>
            <line
              x1={padLeft}
              x2={padLeft + innerW}
              y1={y}
              y2={y}
              stroke="var(--color-viz-grid)"
              strokeDasharray={i === 0 ? '' : '4 4'}
            />
            <text
              x={padLeft - 8}
              y={y + 4}
              fontSize={12}
              textAnchor="end"
              fill="var(--color-text-tertiary)"
            >
              {formatCompact(v)}
            </text>
          </g>
        )
      })}

      {months.map((m, i) => {
        const cx = padLeft + groupW * i + groupW / 2
        const plannedH = m.planned * scale
        const confirmedH = m.confirmed * scale

        return (
          <g key={m.month}>
            <rect
              x={cx - barW / 2}
              y={padTop + innerH - confirmedH}
              width={barW}
              height={confirmedH}
              fill={CONFIRMED_COLOR}
              rx={2}
            />
            <rect
              x={cx - barW / 2}
              y={padTop + innerH - confirmedH - plannedH}
              width={barW}
              height={plannedH}
              fill={PLANNED_COLOR}
              rx={2}
            />
            <text
              x={cx}
              y={padTop + innerH + 18}
              fontSize={12}
              textAnchor="middle"
              fill="var(--color-text-secondary)"
            >
              {m.month}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function formatCompact(v: number): string {
  if (v === 0) return '0'
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`
  return v.toFixed(0)
}
