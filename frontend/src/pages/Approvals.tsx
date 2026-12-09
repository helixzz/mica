import { CheckOutlined } from '@ant-design/icons'
import {
  Alert,
  Badge,
  Button,
  Card,
  Descriptions,
  Empty,
  Input,
  Modal,
  Radio,
  Skeleton,
  Space,
  Table,
  Tabs,
  Typography,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { api, type ApprovalTask, type PurchaseRequisition } from '@/api'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtAmount, fmtAmountNode, fmtDateNode, fmtQtyNode } from '@/utils/format'

type ApprovalAction = 'approve' | 'reject' | 'return'

function waitingHours(assignedAt: string): number {
  const ms = Date.now() - new Date(assignedAt).getTime()
  return Math.max(0, ms / 3600_000)
}

export function ApprovalsPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [tasks, setTasks] = useState<ApprovalTask[]>([])
  const [historyTasks, setHistoryTasks] = useState<ApprovalTask[]>([])
  const [loading, setLoading] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [activeTab, setActiveTab] = useState<'pending' | 'history'>('pending')
  const [comment, setComment] = useState('')
  const [returnTarget, setReturnTarget] = useState<'requester' | 'procurement' | null>(null)
  const [returnPicking, setReturnPicking] = useState(false)
  const [acting, setActing] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([])
  const [prDetail, setPrDetail] = useState<PurchaseRequisition | null>(null)
  const [prLoading, setPrLoading] = useState(false)

  const deepLinkTaskId = searchParams.get('task')
  const activeTaskIndex = deepLinkTaskId ? tasks.findIndex((row) => row.id === deepLinkTaskId) : -1
  const activeTask = activeTaskIndex >= 0 ? tasks[activeTaskIndex] : null
  const deepLinkMissing = Boolean(deepLinkTaskId && !loading && !activeTask)

  const load = useCallback(() => {
    setLoading(true)
    api
      .myPendingApprovals()
      .then((list) => {
        setTasks(list)
        setSelectedTaskIds((prev) => prev.filter((id) => list.some((r) => r.id === id)))
      })
      .catch(() => setTasks([]))
      .finally(() => setLoading(false))
  }, [])

  const loadHistory = useCallback(() => {
    if (typeof api.myApprovalHistory !== 'function') return
    setHistoryLoading(true)
    api
      .myApprovalHistory(50)
      .then(setHistoryTasks)
      .catch(() => setHistoryTasks([]))
      .finally(() => setHistoryLoading(false))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (activeTab === 'history') {
      loadHistory()
    }
  }, [activeTab, loadHistory])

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
    setReturnTarget(null)
    setReturnPicking(false)
    setSearchParams((prev) => {
      prev.delete('task')
      return prev
    })
  }

  const openTaskById = (taskId: string) => {
    setComment('')
    setReturnTarget(null)
    setReturnPicking(false)
    setSearchParams((prev) => {
      prev.set('task', taskId)
      return prev
    })
  }

  const supportsDirectedReturn = Boolean(
    prDetail && (prDetail.intake_track === 'employee' || prDetail.procurement_reviewed_at),
  )

  const submit = async (action: ApprovalAction, advanceNext = false) => {
    if (!activeTask) return
    if (action === 'return' && supportsDirectedReturn && !returnTarget) {
      setReturnPicking(true)
      void message.warning(t('approvals.select_return_target'))
      return
    }
    if ((action === 'reject' || action === 'return') && !comment.trim()) {
      void message.warning(t('approvals.reason_required', '退回或拒绝请先填写审批意见'))
      return
    }
    const nextTask =
      advanceNext && tasks.length > 1
        ? tasks.find((row) => row.id !== activeTask.id) ?? null
        : null
    setActing(true)
    try {
      await api.actOnApprovalTask(activeTask.id, {
        action,
        comment: comment || null,
        ...(action === 'return' ? { return_target: returnTarget ?? 'requester' } : {}),
      })
      message.success(t('approvals.action_done'))
      if (nextTask) {
        openTaskById(nextTask.id)
      } else {
        closeTask()
      }
      load()
    } catch {
      message.error(t('approvals.action_failed'))
    } finally {
      setActing(false)
    }
  }

  const selectedTotals = useMemo(() => {
    const idSet = new Set(selectedTaskIds)
    const totals: Record<string, number> = {}
    for (const row of tasks) {
      if (!idSet.has(row.id) || row.biz_amount == null) continue
      const cur = row.biz_currency || 'CNY'
      totals[cur] = (totals[cur] || 0) + Number(row.biz_amount)
    }
    return totals
  }, [tasks, selectedTaskIds])

  const handleBatchApprove = () => {
    if (selectedTaskIds.length === 0) return
    const count = selectedTaskIds.length
    Modal.confirm({
      title: t('approvals.batch_approve_confirm', { count }),
      content: (
        <Space direction="vertical" size={4}>
          {Object.entries(selectedTotals).map(([cur, amt]) => (
            <Typography.Text key={cur} strong>
              {fmtAmountNode(amt, cur)}
            </Typography.Text>
          ))}
        </Space>
      ),
      okText: t('button.approve'),
      cancelText: t('button.cancel'),
      onOk: async () => {
        setBatchBusy(true)
        let ok = 0
        let failed = 0
        for (const tid of selectedTaskIds) {
          try {
            await api.actOnApprovalTask(tid, { action: 'approve', comment: null })
            ok += 1
          } catch {
            failed += 1
          }
        }
        setBatchBusy(false)
        if (ok > 0) void message.success(t('approvals.batch_done', { ok, failed }))
        if (failed > 0 && ok === 0) void message.error(t('approvals.action_failed'))
        setSelectedTaskIds([])
        load()
      },
    })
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
        <Button size="small" onClick={() => openTaskById(r.id)}>
          {t('approvals.review')}
        </Button>
      ),
    },
  ]

  const historyColumns: ColumnsType<ApprovalTask> = [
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
    { title: t('approvals.stage'), dataIndex: 'stage_name' },
    {
      title: t('field.status'),
      dataIndex: 'status',
      width: 110,
      render: (s) => <StatusTag status={s} variant="dot" />,
    },
    { title: t('approvals.comment_col', '审批意见'), dataIndex: 'comment', ellipsis: true, render: (v) => v || '—' },
    {
      title: t('approvals.acted_at', '处理时间'),
      dataIndex: 'acted_at',
      render: (v: string | null) => (v ? fmtDateNode(v, true) : '—'),
    },
  ]

  const hasNextTask = tasks.length > 1

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('nav.approvals')}
        </Typography.Title>
        {activeTab === 'pending' && selectedTaskIds.length > 0 && (
          <Space wrap>
            {Object.entries(selectedTotals).map(([cur, amt]) => (
              <Typography.Text key={cur} strong>
                {fmtAmountNode(amt, cur)}
              </Typography.Text>
            ))}
            <Button
              type="primary"
              icon={<CheckOutlined />}
              loading={batchBusy}
              onClick={handleBatchApprove}
            >
              {t('approvals.batch_approve_btn', { count: selectedTaskIds.length })}
            </Button>
          </Space>
        )}
      </div>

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

      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as 'pending' | 'history')}
        items={[
          {
            key: 'pending',
            label: (
              <Space size={6}>
                <span>{t('approvals.tab_pending', '待我审批')}</span>
                {tasks.length > 0 && <Badge count={tasks.length} color="var(--color-primary-500)" />}
              </Space>
            ),
            children:
              tasks.length === 0 && !loading ? (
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
                  rowSelection={{
                    selectedRowKeys: selectedTaskIds,
                    onChange: (keys) => setSelectedTaskIds(keys as string[]),
                  }}
                />
              ),
          },
          {
            key: 'history',
            label: t('approvals.tab_history', '我已处理'),
            children: (
              <Table<ApprovalTask>
                rowKey="id"
                dataSource={historyTasks}
                columns={historyColumns}
                loading={historyLoading}
                pagination={{ pageSize: 20, showSizeChanger: false }}
                locale={{ emptyText: t('message.no_data') }}
              />
            ),
          },
        ]}
      />

      <Modal
        open={Boolean(activeTask)}
        width={700}
        title={
          <Space>
            <span>{t('approvals.task_detail')}</span>
            {activeTask && tasks.length > 1 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                ({activeTaskIndex + 1} / {tasks.length})
              </Typography.Text>
            )}
          </Space>
        }
        onCancel={closeTask}
        footer={
          <Space wrap>
            <Button onClick={closeTask} disabled={acting}>
              {t('button.cancel')}
            </Button>
            <Button danger loading={acting} onClick={() => submit('reject')}>
              {t('approvals.reject')}
            </Button>
            <Button loading={acting} onClick={() => submit('return')}>
              {t('button.return')}
            </Button>
            {hasNextTask && (
              <Button loading={acting} onClick={() => submit('approve', true)}>
                {t('approvals.approve_and_next', '通过并审下一条')}
              </Button>
            )}
            <Button type="primary" loading={acting} onClick={() => submit('approve', false)}>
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
              {prDetail && (prDetail.cost_center_name || prDetail.expense_type_name) && (
                <Descriptions.Item label={t('approvals.accounting_context')} span={2}>
                  {[prDetail.cost_center_name, prDetail.expense_type_name, prDetail.procurement_category_name]
                    .filter(Boolean)
                    .join(' · ')}
                </Descriptions.Item>
              )}
              {prDetail?.it_review_comment && (
                <Descriptions.Item label={t('journey.it_review')} span={2}>
                  {prDetail.it_review_comment}
                </Descriptions.Item>
              )}
              {prDetail &&
                prDetail.requester_estimated_total &&
                Number(prDetail.requester_estimated_total) > 0 &&
                Math.abs(Number(prDetail.total_amount) - Number(prDetail.requester_estimated_total)) >= 1 && (
                  <Descriptions.Item label={t('approvals.price_calibration')} span={2}>
                    <Typography.Text type="warning" strong>
                      {fmtAmount(prDetail.requester_estimated_total, prDetail.currency)} →{' '}
                      {fmtAmount(prDetail.total_amount, prDetail.currency)}
                    </Typography.Text>
                    {prDetail.procurement_review_comment ? (
                      <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                        {prDetail.procurement_review_comment}
                      </Typography.Text>
                    ) : null}
                  </Descriptions.Item>
                )}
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
                    {
                      title: t('field.item_name'),
                      dataIndex: 'item_name',
                      ellipsis: true,
                      render: (v: string, r) =>
                        r.item_id ? (
                          <ResourcePreviewLink
                            type="item"
                            id={r.item_id}
                            label={v}
                            mono={false}
                            placement="bottomLeft"
                          />
                        ) : (
                          v
                        ),
                    },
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
            {supportsDirectedReturn && (returnPicking || returnTarget !== null) && (
              <div
                style={{
                  padding: '8px 12px',
                  border: '1px solid var(--color-border-secondary)',
                  borderRadius: 6,
                }}
              >
                <Typography.Text strong style={{ display: 'block', marginBottom: 6, fontSize: 13 }}>
                  {t('approvals.return_target_label')}
                </Typography.Text>
                <Radio.Group
                  value={returnTarget}
                  onChange={(e) => setReturnTarget(e.target.value)}
                  style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                >
                  <Radio value="requester">{t('approvals.return_to_requester')}</Radio>
                  <Radio value="procurement">{t('approvals.return_to_procurement')}</Radio>
                </Radio.Group>
              </div>
            )}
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
