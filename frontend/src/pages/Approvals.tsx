import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Input,
  Modal,
  Skeleton,
  Space,
  Table,
  Typography,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { api, type ApprovalTask, type PurchaseRequisition } from '@/api'

type ApprovalAction = 'approve' | 'reject' | 'return'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtAmountNode, fmtDateNode, fmtQtyNode } from '@/utils/format'

function waitingHours(assignedAt: string): number {
  const ms = Date.now() - new Date(assignedAt).getTime()
  return Math.max(0, ms / 3600_000)
}

export function ApprovalsPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [tasks, setTasks] = useState<ApprovalTask[]>([])
  const [loading, setLoading] = useState(false)
  const [comment, setComment] = useState('')
  const [acting, setActing] = useState(false)
  const [prDetail, setPrDetail] = useState<PurchaseRequisition | null>(null)
  const [prLoading, setPrLoading] = useState(false)

  const deepLinkTaskId = searchParams.get('task')
  const activeTask = deepLinkTaskId ? tasks.find((row) => row.id === deepLinkTaskId) ?? null : null
  const deepLinkMissing = Boolean(deepLinkTaskId && !loading && !activeTask)

  const load = useCallback(() => {
    setLoading(true)
    api
      .myPendingApprovals()
      .then(setTasks)
      .catch(() => setTasks([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!activeTask?.biz_id || typeof api.getPR !== 'function') {
      setPrDetail(null)
      setPrLoading(false)
      return
    }
    let cancelled = false
    setPrLoading(true)
    api
      .getPR(activeTask.biz_id)
      .then((pr) => {
        if (!cancelled) setPrDetail(pr)
      })
      .catch(() => {
        if (!cancelled) setPrDetail(null)
      })
      .finally(() => {
        if (!cancelled) setPrLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeTask?.biz_id])

  const closeTask = () => {
    setComment('')
    setSearchParams((prev) => {
      prev.delete('task')
      return prev
    })
  }

  const submit = async (action: ApprovalAction) => {
    if (!activeTask) return
    setActing(true)
    try {
      await api.actOnApprovalTask(activeTask.id, { action, comment: comment || null })
      message.success(t('approvals.action_done'))
      closeTask()
      load()
    } catch {
      message.error(t('approvals.action_failed'))
    } finally {
      setActing(false)
    }
  }

  const columns: ColumnsType<ApprovalTask> = [
    {
      title: t('field.pr_number'),
      dataIndex: 'biz_number',
      render: (_, r) => (
        <ResourcePreviewLink
          type="pr"
          id={r.biz_id}
          label={r.biz_number || r.instance_id.slice(0, 8)}
        />
      ),
    },
    { title: t('field.title'), dataIndex: 'biz_title', ellipsis: true },
    { title: t('field.requester'), dataIndex: 'submitter_name' },
    {
      title: t('field.total_amount'),
      dataIndex: 'biz_amount',
      align: 'right',
      render: (v: number | null, r: ApprovalTask) =>
        v != null ? fmtAmountNode(v, r.biz_currency || 'CNY') : '—',
    },
    {
      title: t('field.status'),
      dataIndex: 'status',
      width: 110,
      render: (s) => <StatusTag status={s} variant="dot" />,
    },
    { title: t('approvals.stage'), dataIndex: 'stage_name' },
    {
      title: t('field.created_at'),
      dataIndex: 'assigned_at',
      render: (v: string) => fmtDateNode(v, true),
    },
    {
      title: '',
      key: 'actions',
      width: 110,
      render: (_, r) => (
        <Button
          size="small"
          onClick={() =>
            setSearchParams((prev) => {
              prev.set('task', r.id)
              return prev
            })
          }
        >
          {t('approvals.review')}
        </Button>
      ),
    },
  ]

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Title level={3} style={{ margin: 0 }}>
        {t('nav.approvals')}
      </Typography.Title>

      {deepLinkMissing && (
        <Alert
          type="warning"
          showIcon
          message={t('approvals.deep_link_missing')}
          action={
            <Button size="small" onClick={closeTask}>
              {t('button.close')}
            </Button>
          }
        />
      )}

      {tasks.length === 0 && !loading ? (
        <Card>
          <Empty description={t('message.no_pending_tasks')} />
        </Card>
      ) : (
        <Table<ApprovalTask>
          rowKey="id"
          dataSource={tasks}
          columns={columns}
          loading={loading}
          pagination={false}
        />
      )}

      <Modal
        open={Boolean(activeTask)}
        width={680}
        title={t('approvals.task_detail')}
        onCancel={closeTask}
        footer={
          <Space>
            <Button onClick={closeTask} disabled={acting}>
              {t('button.cancel')}
            </Button>
            <Button danger loading={acting} onClick={() => submit('reject')}>
              {t('approvals.reject')}
            </Button>
            <Button loading={acting} onClick={() => submit('return')}>
              {t('button.return')}
            </Button>
            <Button type="primary" loading={acting} onClick={() => submit('approve')}>
              {t('button.approve')}
            </Button>
          </Space>
        }
      >
        {activeTask && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label={t('field.pr_number')}>
                <ResourcePreviewLink
                  type="pr"
                  id={activeTask.biz_id}
                  label={activeTask.biz_number || '—'}
                  placement="bottomLeft"
                />
              </Descriptions.Item>
              <Descriptions.Item label={t('field.total_amount')}>
                {activeTask.biz_amount != null
                  ? fmtAmountNode(activeTask.biz_amount, activeTask.biz_currency || 'CNY')
                  : '—'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.title')} span={2}>
                {activeTask.biz_title || '—'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.requester')}>
                {activeTask.submitter_name || '—'}
              </Descriptions.Item>
              <Descriptions.Item label={t('approvals.stage')}>
                {activeTask.stage_name}
              </Descriptions.Item>
              {prDetail?.business_reason && (
                <Descriptions.Item label={t('field.business_reason')} span={2}>
                  <Typography.Paragraph style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                    {prDetail.business_reason}
                  </Typography.Paragraph>
                </Descriptions.Item>
              )}
            </Descriptions>

            {prLoading ? (
              <Skeleton active title={false} paragraph={{ rows: 2 }} />
            ) : (
              prDetail &&
              prDetail.items &&
              prDetail.items.length > 0 && (
                <Table
                  size="small"
                  rowKey="id"
                  pagination={false}
                  dataSource={prDetail.items}
                  scroll={{ y: 180 }}
                  columns={[
                    { title: t('field.item_name'), dataIndex: 'item_name', ellipsis: true },
                    {
                      title: t('field.qty'),
                      dataIndex: 'qty',
                      width: 80,
                      align: 'right',
                      render: (v: string, r) => (
                        <span>
                          {fmtQtyNode(v)} {r.uom}
                        </span>
                      ),
                    },
                    {
                      title: t('field.amount'),
                      dataIndex: 'amount',
                      width: 120,
                      align: 'right',
                      render: (v: string) => fmtAmountNode(v, prDetail.currency || 'CNY'),
                    },
                  ]}
                />
              )
            )}

            <Typography.Text type="secondary">
              {t('approvals.waiting_hours', {
                hours: waitingHours(activeTask.assigned_at).toFixed(1),
              })}
            </Typography.Text>
            <Input.TextArea
              rows={3}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder={t('approvals.comment_placeholder')}
            />
            <Link to={`/purchase-requisitions/${activeTask.biz_id}`}>
              {t('approvals.open_in_mica')}
            </Link>
          </Space>
        )}
      </Modal>
    </Space>
  )
}
