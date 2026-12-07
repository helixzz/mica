import { useEffect, useMemo, useState } from 'react'
import { Col, Empty, Row, Skeleton, Space, Typography } from 'antd'
import {
  CheckSquareOutlined,
  FileTextOutlined,
  ShoppingCartOutlined,
} from '@ant-design/icons'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { api, type ApprovalTask, type PRListItem, type PurchaseOrderListItem } from '@/api'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'

import { type PanelProps } from '../PanelRegistry'

dayjs.extend(relativeTime)

const { Text } = Typography

interface WorkflowKanbanPanelProps extends PanelProps {
  maxItemsPerColumn?: number
}

interface KanbanItem {
  key: string
  type: 'pr' | 'po' | 'approval'
  entityId: string
  number: string
  title: string
  date: string
  status: string
  url: string
}

export default function WorkflowKanbanPanel({
  maxItemsPerColumn = 12,
  refreshKey = 0,
  onHeaderExtra,
}: WorkflowKanbanPanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [columns, setColumns] = useState<{
    todo: KanbanItem[]
    inProgress: KanbanItem[]
    waiting: KanbanItem[]
    done: KanbanItem[]
  }>({
    todo: [],
    inProgress: [],
    waiting: [],
    done: [],
  })

  useEffect(() => {
    let cancelled = false
    async function fetchData() {
      try {
        setLoading(true)
        const [prs, pos, approvals] = await Promise.all([
          api.listPRs().catch(() => [] as PRListItem[]),
          api.listPOs().catch(() => [] as PurchaseOrderListItem[]),
          api.myPendingApprovals
            ? api.myPendingApprovals().catch(() => [] as ApprovalTask[])
            : Promise.resolve([] as ApprovalTask[]),
        ])
        if (cancelled) return

        const todo: KanbanItem[] = []
        const inProgress: KanbanItem[] = []
        const waiting: KanbanItem[] = []
        const done: KanbanItem[] = []
        const recentCutoff = dayjs().subtract(14, 'day')

        approvals.forEach((app) => {
          if (app.status === 'pending') {
            todo.push({
              key: `app-${app.id}`,
              type: 'approval',
              entityId: app.biz_id || app.id,
              number: app.biz_number || t('insights.approval_task'),
              title: app.biz_title || app.stage_name,
              date: app.assigned_at,
              status: 'pending',
              url: `/approvals?task=${app.id}`,
            })
          }
        })

        prs.forEach((pr) => {
          const item: KanbanItem = {
            key: `pr-${pr.id}`,
            type: 'pr',
            entityId: pr.id,
            number: pr.pr_number,
            title: pr.title,
            date: pr.created_at,
            status: pr.status,
            url: `/purchase-requisitions/${pr.id}`,
          }
          if (pr.status === 'draft' || pr.status === 'returned') {
            todo.push(item)
          } else if (pr.status === 'submitted' || pr.status === 'partially_converted') {
            inProgress.push(item)
          } else if (
            ['approved', 'converted'].includes(pr.status) &&
            dayjs(pr.created_at).isAfter(recentCutoff)
          ) {
            done.push(item)
          }
        })

        pos.forEach((po) => {
          const item: KanbanItem = {
            key: `po-${po.id}`,
            type: 'po',
            entityId: po.id,
            number: po.po_number,
            title: po.pr_title || po.supplier_name || po.po_number,
            date: po.created_at || new Date().toISOString(),
            status: po.status,
            url: `/purchase-orders/${po.id}`,
          }
          if (po.status === 'confirmed') {
            inProgress.push(item)
          } else if (['shipped', 'partially_received', 'in_transit', 'pending'].includes(po.status)) {
            waiting.push(item)
          } else if (
            ['fully_received', 'closed'].includes(po.status) &&
            dayjs(item.date).isAfter(recentCutoff)
          ) {
            done.push(item)
          }
        })

        const sortByDate = (a: KanbanItem, b: KanbanItem) =>
          dayjs(b.date).valueOf() - dayjs(a.date).valueOf()

        setColumns({
          todo: todo.sort(sortByDate).slice(0, maxItemsPerColumn),
          inProgress: inProgress.sort(sortByDate).slice(0, maxItemsPerColumn),
          waiting: waiting.sort(sortByDate).slice(0, maxItemsPerColumn),
          done: done.sort(sortByDate).slice(0, maxItemsPerColumn),
        })
      } catch (error) {
        console.error('Failed to fetch kanban data:', error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void fetchData()
    return () => {
      cancelled = true
    }
  }, [maxItemsPerColumn, refreshKey, t])

  const totalActive = useMemo(
    () => columns.todo.length + columns.inProgress.length + columns.waiting.length,
    [columns],
  )

  useEffect(() => {
    if (!onHeaderExtra) return
    onHeaderExtra(
      <Text type="secondary" style={{ fontSize: 12 }}>
        {t('insights.active_count', { count: totalActive })}
      </Text>,
    )
    return () => onHeaderExtra(null)
  }, [onHeaderExtra, totalActive, t])

  const getTypeIcon = (type: KanbanItem['type']) => {
    if (type === 'pr') return <FileTextOutlined style={{ color: 'var(--color-primary-500)' }} />
    if (type === 'po') return <ShoppingCartOutlined style={{ color: 'var(--color-state-info-500)' }} />
    return <CheckSquareOutlined style={{ color: 'var(--color-state-warning-500)' }} />
  }

  const renderColumn = (title: string, items: KanbanItem[], accentVar: string) => (
    <Col xs={24} sm={12} xl={6}>
      <div
        style={{
          background: 'var(--color-bg-subtle)',
          border: '1px solid var(--color-border-hairline)',
          borderRadius: 'var(--radius-md)',
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          height: 320,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingBottom: 8,
            marginBottom: 8,
            borderBottom: '1px solid var(--color-border-hairline)',
          }}
        >
          <Space size={6}>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: accentVar,
                display: 'inline-block',
              }}
            />
            <Text strong style={{ fontSize: 13 }}>
              {title}
            </Text>
          </Space>
          <Text
            type="secondary"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            {items.length}
          </Text>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {items.length === 0 ? (
            <div style={{ margin: 'auto' }}>
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('message.no_data')} />
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.key}
                style={{
                  background: 'var(--color-bg-base)',
                  border: '1px solid var(--color-border-hairline)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '7px 9px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Space size={5} style={{ minWidth: 0 }}>
                    {getTypeIcon(item.type)}
                    {item.type === 'approval' ? (
                      <Link
                        to={item.url}
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12,
                          fontWeight: 500,
                        }}
                      >
                        {item.number}
                      </Link>
                    ) : (
                      <ResourcePreviewLink
                        type={item.type}
                        variant="primary"
                        id={item.entityId}
                        label={item.number}
                      />
                    )}
                  </Space>
                  <StatusTag
                    status={item.status}
                    domain={item.type === 'po' ? 'po' : undefined}
                    variant="dot"
                  />
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <Text
                    ellipsis={{ tooltip: item.title }}
                    style={{ fontSize: 12, flex: 1, minWidth: 0 }}
                  >
                    {item.title}
                  </Text>
                  <Text
                    type="secondary"
                    style={{ fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}
                  >
                    {dayjs(item.date).fromNow()}
                  </Text>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Col>
  )

  if (loading) {
    return <Skeleton active paragraph={{ rows: 5 }} />
  }

  return (
    <Row gutter={[10, 10]}>
      {renderColumn(t('insights.todo'), columns.todo, 'var(--color-state-error-500)')}
      {renderColumn(t('insights.in_progress'), columns.inProgress, 'var(--color-state-warning-500)')}
      {renderColumn(t('insights.waiting'), columns.waiting, 'var(--color-state-info-500)')}
      {renderColumn(t('insights.done_recently'), columns.done, 'var(--color-state-success-500)')}
    </Row>
  )
}
