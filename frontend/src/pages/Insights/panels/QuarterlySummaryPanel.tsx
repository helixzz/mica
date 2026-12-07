import { useEffect, useState } from 'react'
import { Button, Select, Skeleton, Space, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { useTranslation } from 'react-i18next'

import { api } from '@/api'
import { fmtDateNode } from '@/utils/format'

import { type PanelProps } from '../PanelRegistry'

const { Paragraph, Text } = Typography

export default function QuarterlySummaryPanel({ refreshKey = 0, onHeaderExtra }: PanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [data, setData] = useState<{
    quarter: string
    summary_text: string
    generated_at: string
  } | null>(null)

  const currentQuarter = `${dayjs().year()}-Q${Math.ceil((dayjs().month() + 1) / 3)}`
  const prevQuarterDate = dayjs().subtract(3, 'month')
  const prevQuarter = `${prevQuarterDate.year()}-Q${Math.ceil((prevQuarterDate.month() + 1) / 3)}`

  const [selectedQuarter, setSelectedQuarter] = useState(currentQuarter)

  const fetchData = async (quarter: string) => {
    try {
      setLoading(true)
      setError(false)
      const result = await api.getInsightsQuarterlySummary(quarter)
      setData(result)
    } catch (err) {
      console.error('Failed to fetch quarterly summary:', err)
      setError(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void fetchData(selectedQuarter)
  }, [selectedQuarter, refreshKey])

  useEffect(() => {
    if (!onHeaderExtra) return
    onHeaderExtra(
      <Select
        value={selectedQuarter}
        onChange={setSelectedQuarter}
        style={{ width: 108 }}
        size="small"
        options={[
          { value: currentQuarter, label: currentQuarter },
          { value: prevQuarter, label: prevQuarter },
        ]}
      />,
    )
    return () => onHeaderExtra(null)
  }, [onHeaderExtra, selectedQuarter, currentQuarter, prevQuarter])

  if (loading) {
    return (
      <Space direction="vertical" size="small" style={{ width: '100%' }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t('insights.summary_loading')}
        </Text>
        <Skeleton active paragraph={{ rows: 3 }} />
      </Space>
    )
  }

  if (error || !data) {
    return (
      <div style={{ padding: '24px 0', textAlign: 'center' }}>
        <Space direction="vertical" size="small">
          <Text type="secondary">{t('insights.summary_failed')}</Text>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => void fetchData(selectedQuarter)}>
            {t('common.refresh', '刷新')}
          </Button>
        </Space>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Paragraph style={{ margin: 0, fontSize: 13, lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>
        {data.summary_text}
      </Paragraph>
      <div
        style={{
          paddingTop: 8,
          borderTop: '1px solid var(--color-border-hairline)',
          display: 'flex',
          justifyContent: 'flex-end',
        }}
      >
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t('insights.generated_at')}: {fmtDateNode(data.generated_at, true)}
        </Text>
      </div>
    </div>
  )
}
