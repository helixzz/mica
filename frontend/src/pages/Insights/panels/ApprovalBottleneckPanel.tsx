import { useEffect, useState } from 'react'
import { Col, Empty, Progress, Row, Skeleton, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useTranslation } from 'react-i18next'

import { api, type ApprovalBottleneckData } from '@/api'

import { type PanelProps } from '../PanelRegistry'

const { Text } = Typography

export default function ApprovalBottleneckPanel({ refreshKey = 0 }: PanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<ApprovalBottleneckData | null>(null)

  useEffect(() => {
    let cancelled = false
    async function fetchData() {
      try {
        setLoading(true)
        const result = await api.getInsightsApprovalBottleneck()
        if (!cancelled) setData(result)
      } catch (error) {
        console.error('Failed to fetch approval bottleneck data:', error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void fetchData()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  if (loading) {
    return <Skeleton active paragraph={{ rows: 5 }} />
  }

  if (!data) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
  }

  const maxStageHours = Math.max(...(data.stages || []).map((s) => Number(s.avg_hours ?? 0)), 1)
  const avgApproveHours = Number(data.avg_time_to_approve ?? 0)

  const columns: ColumnsType<ApprovalBottleneckData['top_pending_approvers'][number]> = [
    {
      title: t('field.display_name'),
      dataIndex: 'display_name',
      key: 'display_name',
      ellipsis: true,
    },
    {
      title: t('insights.pending_approvals'),
      dataIndex: 'pending_count',
      key: 'pending_count',
      align: 'right',
      width: 72,
      render: (v: number) => <span style={{ fontFamily: 'var(--font-mono)' }}>{v}</span>,
    },
    {
      title: t('insights.avg_hours'),
      dataIndex: 'avg_age_hours',
      key: 'avg_age_hours',
      align: 'right',
      width: 84,
      render: (hours: number | null | undefined) => {
        if (hours == null || !Number.isFinite(Number(hours))) return <Text type="secondary">—</Text>
        const n = Number(hours)
        return (
          <Text type={n > 48 ? 'danger' : undefined} style={{ fontFamily: 'var(--font-mono)' }}>
            {n.toFixed(1)}h
          </Text>
        )
      },
    },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Compact KPI strip */}
      <Row gutter={10}>
        {[
          {
            label: t('insights.pending_approvals'),
            value: String(data.total_pending),
            color: undefined,
          },
          {
            label: t('insights.approved_30d'),
            value: String(data.total_approved_30d),
            color: 'var(--color-state-success-600)',
          },
          {
            label: t('insights.avg_hours'),
            value: `${avgApproveHours.toFixed(1)}h`,
            color: avgApproveHours > 48 ? 'var(--color-state-error-600)' : undefined,
          },
        ].map((kpi) => (
          <Col span={8} key={kpi.label}>
            <div
              style={{
                background: 'var(--color-bg-subtle)',
                border: '1px solid var(--color-border-hairline)',
                borderRadius: 'var(--radius-md)',
                padding: '8px 10px',
              }}
            >
              <Text type="secondary" style={{ fontSize: 12, display: 'block' }} ellipsis>
                {kpi.label}
              </Text>
              <Text
                strong
                style={{
                  fontSize: 18,
                  fontWeight: 600,
                  fontFamily: 'var(--font-mono)',
                  color: kpi.color,
                }}
              >
                {kpi.value}
              </Text>
            </div>
          </Col>
        ))}
      </Row>

      <Row gutter={[14, 14]}>
        <Col xs={24} md={11}>
          <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
            {t('insights.stages_analysis')}
          </Text>
          {data.stages.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {data.stages.map((stage) => {
                const hrs = Number(stage.avg_hours ?? 0)
                return (
                <div key={stage.stage_label}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                    <Text style={{ fontSize: 12 }}>{stage.stage_label}</Text>
                    <Text
                      type={hrs > 48 ? 'danger' : 'secondary'}
                      style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }}
                    >
                      {hrs.toFixed(1)}h
                    </Text>
                  </div>
                  <Progress
                    percent={(hrs / maxStageHours) * 100}
                    showInfo={false}
                    size="small"
                    strokeColor={
                      hrs > 48
                        ? 'var(--color-state-error-500)'
                        : 'var(--color-primary-500)'
                    }
                    style={{ marginBottom: 0 }}
                  />
                </div>
                )
              })}
            </div>
          )}
        </Col>
        <Col xs={24} md={13}>
          <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
            {t('insights.top_pending')}
          </Text>
          <Table
            columns={columns}
            dataSource={data.top_pending_approvers}
            rowKey="user_id"
            pagination={false}
            size="small"
            scroll={{ y: 170 }}
          />
        </Col>
      </Row>
    </div>
  )
}
