import { useEffect, useState } from 'react'
import { Empty, Progress, Skeleton, Space, Typography } from 'antd'
import { useTranslation } from 'react-i18next'

import { api, type BudgetExecutionItem } from '@/api'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtAmountNode } from '@/utils/format'

import { type PanelProps } from '../PanelRegistry'

const { Text } = Typography

export default function BudgetGaugePanel({ refreshKey = 0, onHeaderExtra }: PanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<BudgetExecutionItem[]>([])

  useEffect(() => {
    let cancelled = false
    async function fetchData() {
      try {
        setLoading(true)
        const result = await api.getInsightsBudgetExecution()
        if (!cancelled) {
          setData([...result].sort((a, b) => b.execution_pct - a.execution_pct))
        }
      } catch (error) {
        console.error('Failed to fetch budget execution data:', error)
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
    const atRisk = data.filter((d) => d.execution_pct >= 90).length
    onHeaderExtra(
      atRisk > 0 ? <StatusTag state="error">{t('insights.at_risk_count', { count: atRisk })}</StatusTag> : null,
    )
    return () => onHeaderExtra(null)
  }, [onHeaderExtra, data, t])

  const getProgressColor = (pct: number) => {
    if (pct >= 90) return 'var(--color-state-error-500)'
    if (pct >= 70) return 'var(--color-state-warning-500)'
    return 'var(--color-state-success-500)'
  }

  if (loading) {
    return <Skeleton active paragraph={{ rows: 4 }} />
  }

  if (data.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('insights.no_budgets')} />
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 320, overflowY: 'auto' }}>
      {data.map((item) => (
        <div key={item.budget_id}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              gap: 8,
              marginBottom: 4,
            }}
          >
            <Text strong ellipsis style={{ fontSize: 13 }}>
              {item.scope_name}
            </Text>
            <Space size={6} style={{ flexShrink: 0, fontSize: 12 }}>
              <Text type="secondary">
                {fmtAmountNode(item.actual_spend)} / {fmtAmountNode(item.budget_amount)}
              </Text>
              <Text
                strong
                style={{
                  fontFamily: 'var(--font-mono)',
                  color: getProgressColor(item.execution_pct),
                }}
              >
                {Number(item.execution_pct ?? 0).toFixed(1)}%
              </Text>
            </Space>
          </div>
          <Progress
            percent={Math.min(100, item.execution_pct)}
            strokeColor={getProgressColor(item.execution_pct)}
            showInfo={false}
            size="small"
            status={item.execution_pct >= 100 ? 'exception' : 'normal'}
            style={{ marginBottom: 0 }}
          />
        </div>
      ))}
    </div>
  )
}
