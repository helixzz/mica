import {
  Button,
  Card,
  Descriptions,
  Input,
  Modal,
  Popover,
  Progress,
  Radio,
  Result,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
  theme,
} from 'antd'
import { CopyOutlined, DownloadOutlined, UserAddOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'

import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'

import {
  api,
  type PREmployeeFulfillment,
  type PurchaseRequisition,
  type Supplier,
} from '@/api'
import { extractError, getToken } from '@/api/client'
import { ActivityTimeline } from '@/components/ActivityTimeline'
import { ConvertToPOModal } from '@/components/PR/ConvertToPOModal'
import { AddSupplementaryFromPRModal } from '@/components/PR/AddSupplementaryFromPRModal'
import { PRJourneyBar } from '@/components/PR/PRJourneyBar'
import { PRTriagePanel } from '@/components/PR/PRTriagePanel'
import { fmtAmount, fmtAmountNode, fmtQty, fmtQtyNode } from '@/utils/format'
import { MonoId, MonoNum } from '@/components/ui/Mono'
import { useAuth } from '@/auth/useAuth'

const statusStateClass: Record<string, string> = {
  draft: 'tag-state tag-state--neutral',
  pending_it_review: 'tag-state tag-state--progress',
  pending_procurement_review: 'tag-state tag-state--progress',
  submitted: 'tag-state tag-state--progress',
  approved: 'tag-state tag-state--success',
  rejected: 'tag-state tag-state--error',
  returned: 'tag-state tag-state--warning',
  cancelled: 'tag-state tag-state--neutral',
  fulfilled_internally: 'tag-state tag-state--success',
  partially_converted: 'tag-state tag-state--info',
  converted: 'tag-state tag-state--info',
}

const poStatusStateClass: Record<string, string> = {
  draft: 'tag-state tag-state--neutral',
  confirmed: 'tag-state tag-state--success',
  shipped: 'tag-state tag-state--info',
  partially_received: 'tag-state tag-state--progress',
  fully_received: 'tag-state tag-state--success',
  closed: 'tag-state tag-state--neutral',
  cancelled: 'tag-state tag-state--error',
}

const contractStatusStateClass: Record<string, string> = {
  active: 'tag-state tag-state--success',
  superseded: 'tag-state tag-state--neutral',
  terminated: 'tag-state tag-state--error',
  expired: 'tag-state tag-state--warning',
}

const fulfillmentTypeStateClass: Record<string, string> = {
  equivalent: 'tag-state tag-state--success',
  downgraded: 'tag-state tag-state--warning',
  substitute: 'tag-state tag-state--error',
  supplementary: 'tag-state tag-state--info',
}

export function PRDetailPage() {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [pr, setPr] = useState<PurchaseRequisition | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [decisionModal, setDecisionModal] = useState<'approve' | 'reject' | 'return' | null>(null)
  const [decisionComment, setDecisionComment] = useState('')
  const [returnTarget, setReturnTarget] = useState<'requester' | 'procurement' | null>(null)
  const [employeeFulfillment, setEmployeeFulfillment] = useState<PREmployeeFulfillment | null>(null)
  const [confirmingReceipt, setConfirmingReceipt] = useState(false)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [busy, setBusy] = useState(false)
  const [activeTab, setActiveTab] = useState('details')
  const isRequester = user?.role === 'requester'
  const isProcurementRole = ['admin', 'procurement_mgr', 'it_buyer', 'finance_auditor'].includes(
    user?.role ?? '',
  )
  const [downstream, setDownstream] = useState<{
    purchase_orders: {
      id: string
      po_number: string
      status: string
      total_amount: string
      currency: string
      supplier_name: string | null
    }[]
    contracts: {
      id: string
      contract_number: string
      title: string
      status: string
      total_amount: string
      currency: string
      po_id: string
      supplier_name: string | null
    }[]
  }>({ purchase_orders: [], contracts: [] })
  const [downstreamLoaded, setDownstreamLoaded] = useState(false)
  const [collaboratorCandidates, setCollaboratorCandidates] = useState<
    { id: string; display_name: string; email: string; role: string; department_id: string | null }[]
  >([])
  const [convertOpen, setConvertOpen] = useState(false)
  const [suppOpen, setSuppOpen] = useState(false)
  const [suppItem, setSuppItem] = useState<{ id: string; line_no: number; item_name: string; qty: string | number; uom: string } | null>(null)
  const [companyModalOpen, setCompanyModalOpen] = useState(false)
  const [companyOptions, setCompanyOptions] = useState<{ id: string; name_zh: string; name_en?: string | null }[]>([])
  const [companyDraftId, setCompanyDraftId] = useState<string | null>(null)
  const [companySaving, setCompanySaving] = useState(false)

  const load = async () => {
    if (!id) return
    setLoadError(null)
    try {
      const prData = await api.getPR(id)
      setPr(prData)
    } catch (e) {
      setPr(null)
      setLoadError(extractError(e).detail || t('error.load_failed'))
    }
    if (!isRequester) {
      try {
        const d = await api.getPRDownstream(id)
        setDownstream({
          purchase_orders: d.purchase_orders,
          contracts: d.contracts,
        })
        setDownstreamLoaded(true)
      } catch {
        setDownstream({ purchase_orders: [], contracts: [] })
        setDownstreamLoaded(false)
      }
    } else {
      setDownstream({ purchase_orders: [], contracts: [] })
      setDownstreamLoaded(true)
    }
    try {
      const f = await api.getPREmployeeFulfillment(id)
      setEmployeeFulfillment(f)
    } catch {
      setEmployeeFulfillment(null)
    }
  }

  useEffect(() => {
    load()
    if (isProcurementRole) {
      void api.suppliers().then(setSuppliers).catch(() => {})
    }
  }, [id, isProcurementRole, isRequester])

  // Who may edit this PR's collaborators. Mirrors can_manage_collaborators() in
  // backend/app/services/purchase.py: when the two disagreed, a visible "add
  // collaborator" box opened onto an empty list and the user read that as
  // "this person cannot be found" (v1.73.3 report).
  const canManageCollaborators =
    !!pr &&
    !!user &&
    (pr.requester_id === user.id ||
      ['admin', 'procurement_mgr', 'it_buyer', 'dept_manager'].includes(user.role))

  useEffect(() => {
    if (!id || !canManageCollaborators) {
      setCollaboratorCandidates([])
      return
    }
    // Never swallow this failure: an empty candidate list with no message is
    // indistinguishable from "no such user", which is exactly the confusion
    // this endpoint exists to remove.
    void api
      .listCollaboratorCandidates(id)
      .then(setCollaboratorCandidates)
      .catch((err) => {
        setCollaboratorCandidates([])
        void message.warning(t('pr.collaborator_candidates_failed', '无法加载用户列表，请稍后重试'))
        console.warn('listCollaboratorCandidates failed', err)
      })
  }, [id, canManageCollaborators, t])

  const supplierMap = useMemo(
    () => Object.fromEntries(suppliers.map((s) => [s.id, s.name])),
    [suppliers]
  )

  const unconvertedPRItems = useMemo(() => {
    if (!pr) return []
    return (pr.items || []).filter((item: any) => {
      const filled = Number(item.fulfilled_qty || 0)
      const total = Number(item.qty || 0)
      return filled < total
    })
  }, [pr])

  // Whether *this* user is the one who may act on this PR right now. A role
  // check alone is not enough: the API accepts only the current task's
  // assignee (or an admin), so a role-only test hid the approve buttons from
  // the assignee whenever their role was not in the hard-coded pair, and
  // showed them to people who would get a 403.
  const [canDecideNow, setCanDecideNow] = useState(false)

  useEffect(() => {
    // Mirrors the roles accepted by POST /purchase-requisitions/{id}/decide, so
    // requesters and buyers do not fire a 403-answering request on every visit.
    const deciderRoles = ['admin', 'dept_manager', 'procurement_mgr']
    if (!pr || pr.status !== 'submitted' || !user || !deciderRoles.includes(user.role)) {
      setCanDecideNow(false)
      return
    }
    let cancelled = false
    api
      .myPendingApprovals()
      .then((tasks) => {
        if (cancelled) return
        const pending = tasks.filter((task) => task.status === 'pending' && task.biz_id === pr.id)
        setCanDecideNow(
          pending.some((task) => task.assignee_id === user.id) ||
            (user.role === 'admin' && pending.length > 0)
        )
      })
      .catch(() => {
        if (!cancelled) setCanDecideNow(false)
      })
    return () => {
      cancelled = true
    }
  }, [pr, user])

  if (loadError) {
    return (
      <Result
        status="warning"
        title={loadError}
        extra={
          <Button onClick={() => navigate('/purchase-requisitions')}>{t('button.back')}</Button>
        }
      />
    )
  }

  if (!pr) return <div>{t('message.loading')}</div>

  const isOwner = user?.id === pr.requester_id
  const isOwnerOrElevated = isOwner || user?.role === 'admin' || user?.role === 'procurement_mgr' || user?.role === 'it_buyer'
  const canSubmit = (pr.status === 'draft' || pr.status === 'returned') && isOwnerOrElevated
  const canEdit = (pr.status === 'draft' || pr.status === 'returned') && isOwnerOrElevated
  const canDelete =
    ['draft', 'returned', 'rejected', 'cancelled'].includes(pr.status) && (isOwner || user?.role === 'admin')
  const canWithdraw =
    ['pending_it_review', 'pending_procurement_review', 'submitted'].includes(pr.status) &&
    (isOwner || user?.role === 'admin')
  const canCancel =
    (
      ['pending_it_review', 'pending_procurement_review', 'submitted'].includes(pr.status) ||
      (pr.status === 'approved' && downstreamLoaded && downstream.purchase_orders.length === 0)
    ) && isOwnerOrElevated
  const canDecide = pr.status === 'submitted' && canDecideNow
  const isBuyer = user?.role === 'it_buyer' || user?.role === 'procurement_mgr' || user?.role === 'admin'
  const canSupplementQuote = pr.status === 'approved' && isBuyer
  const canChangeCompany = (canEdit && !isRequester) || canSupplementQuote
  const hasIncompleteItems = (pr.items || []).some((item: any) => !item.fulfilled_internally && (!item.unit_price || Number(item.unit_price) === 0 || !item.supplier_id))
  const canConvert =
    (pr.status === 'approved' || pr.status === 'partially_converted') &&
    isBuyer &&
    !hasIncompleteItems
  const supportsReturnToProcurement =
    pr.intake_track === 'employee' || Boolean(pr.procurement_reviewed_at)

  const runDecision = (action: 'approve' | 'reject' | 'return') => {
    setDecisionComment('')
    setReturnTarget(action === 'return' && !supportsReturnToProcurement ? 'requester' : null)
    setDecisionModal(action)
  }

  const submitDecision = async () => {
    if (!decisionModal) return
    if (decisionModal === 'return' && supportsReturnToProcurement && !returnTarget) {
      void message.warning(t('approvals.select_return_target'))
      return
    }
    if ((decisionModal === 'reject' || decisionModal === 'return') && !decisionComment.trim()) {
      void message.warning(t('approvals.comment_placeholder'))
      return
    }
    setBusy(true)
    try {
      await api.decidePR(
        pr.id,
        decisionModal,
        decisionComment.trim() || undefined,
        returnTarget ?? 'requester',
      )
      void message.success(t(`message.${decisionModal}_success` as 'message.approve_success'))
      setDecisionModal(null)
      setDecisionComment('')
      setReturnTarget(null)
      load()
    } catch (e) {
      const err = extractError(e)
      void message.error(err.detail || t('error.unexpected'))
    } finally {
      setBusy(false)
    }
  }

  const runWithdraw = () => {
    Modal.confirm({
      title: t('pr.confirm_withdraw_title'),
      content: t('pr.confirm_withdraw_body'),
      okText: t('button.withdraw'),
      cancelText: t('button.cancel'),
      onOk: async () => {
        setBusy(true)
        try {
          await api.withdrawPR(pr.id)
          void message.success(t('pr.withdraw_success'))
          load()
        } catch (e) {
          void message.error(extractError(e).detail || t('error.unexpected'))
        } finally {
          setBusy(false)
        }
      },
    })
  }

  const runConfirmReceipt = () => {
    Modal.confirm({
      title: t('journey.confirm_receipt_title'),
      content: t('journey.confirm_receipt_body'),
      okText: t('journey.confirm_receipt_btn'),
      cancelText: t('button.cancel'),
      onOk: async () => {
        setConfirmingReceipt(true)
        try {
          const updated = await api.confirmPRReceipt(pr.id, {})
          setEmployeeFulfillment(updated)
          void message.success(t('journey.receipt_confirmed_success'))
          load()
        } catch (e) {
          void message.error(extractError(e).detail || t('error.unexpected'))
        } finally {
          setConfirmingReceipt(false)
        }
      },
    })
  }

  const runSubmit = () => {
    Modal.confirm({
      title: t('message.confirm_submit'),
      onOk: async () => {
        setBusy(true)
        try {
          await api.submitPR(pr.id)
          void message.success(t('message.submit_success'))
          load()
        } catch (e) {
          const err = extractError(e)
          void message.error(err.detail || t('error.unexpected'))
        } finally {
          setBusy(false)
        }
      },
    })
  }

  const runDelete = () => {
    Modal.confirm({
      title: t('pr.confirm_delete_title'),
      content: t('pr.confirm_delete_body'),
      okText: t('button.delete'),
      okType: 'danger',
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          await api.deletePR(pr.id)
          void message.success(t('message.deleted'))
          navigate('/purchase-requisitions')
        } catch (e) {
          void message.error(extractError(e).detail)
        }
      },
    })
  }

  const runCancel = () => {
    Modal.confirm({
      title: t('pr.confirm_cancel_title'),
      content: t('pr.confirm_cancel_body'),
      okText: t('button.cancel_pr'),
      okType: 'danger',
      cancelText: t('button.back'),
      onOk: async () => {
        setBusy(true)
        try {
          await api.cancelPR(pr.id)
          void message.success(t('message.cancel_success'))
          await load()
        } catch (e) {
          void message.error(extractError(e).detail || t('error.unexpected'))
        } finally {
          setBusy(false)
        }
      },
    })
  }

  const openConvertModal = () => {
    setConvertOpen(true)
  }

  const handleConvertSuccess = (createdPOs: { id: string }[]) => {
    setConvertOpen(false)
    if (createdPOs.length > 0) {
      navigate(`/purchase-orders/${createdPOs[0].id}`)
    } else {
      void load()
    }
  }

  const tabItems = [
    {
      key: 'details',
      label: t('common.details'),
      children: (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <Card>
            <Descriptions bordered size="small" column={{ xs: 1, sm: 1, md: 2 }}>
              <Descriptions.Item label={t('field.title')}>{pr.title}</Descriptions.Item>
              <Descriptions.Item label={t('field.requester')}>
                {pr.requester_name || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.company')}>
                <Space size={8} wrap>
                  <span>{pr.company_name || '-'}</span>
                  {canChangeCompany && (
                    <Button
                      type="link"
                      size="small"
                      style={{ padding: 0, height: 'auto' }}
                      onClick={() => {
                        setCompanyDraftId(pr.company_id)
                        setCompanyModalOpen(true)
                        void api
                          .companies()
                          .then((list) => setCompanyOptions(list))
                          .catch(() => setCompanyOptions([]))
                      }}
                    >
                      {t('pr.change_company')}
                    </Button>
                  )}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label={t('field.department')}>
                {pr.department_name || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.cost_center')}>
                {pr.cost_center_name || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.total_amount')}>
                {fmtAmount(pr.total_amount, pr.currency)}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.required_date')}>
                {pr.required_date || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.expected_delivery_date')}>
                {pr.expected_delivery_date ? <span className="mono-num">{pr.expected_delivery_date}</span> : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.delivery_contact_name')}>
                {pr.delivery_contact_name || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.delivery_contact_phone')}>
                {pr.delivery_contact_phone ? <MonoNum>{pr.delivery_contact_phone}</MonoNum> : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.delivery_address')} span={2}>
                {pr.delivery_address || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.created_at')}>
                {new Date(pr.created_at).toLocaleString()}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.submitted_at')}>
                {pr.submitted_at ? new Date(pr.submitted_at).toLocaleString() : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.decided_at')}>
                {pr.decided_at ? new Date(pr.decided_at).toLocaleString() : '-'}
              </Descriptions.Item>
              {pr.status === 'submitted' && (pr.current_approver_names?.length ?? 0) > 0 && (
                <Descriptions.Item label={t('pr.current_approver_label')}>
                  {pr.current_approver_names!.join(' / ')}
                  {pr.current_approval_stage ? `（${pr.current_approval_stage}）` : ''}
                </Descriptions.Item>
              )}
              <Descriptions.Item label={t('field.currency')}>
                {pr.currency || 'CNY'}
              </Descriptions.Item>
            </Descriptions>
          </Card>

          {pr.business_reason && (
            <Card size="small" title={t('field.business_reason')}>
              <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8, margin: 0, fontSize: 14 }}>
                {pr.business_reason}
              </Typography.Paragraph>
            </Card>
          )}

          {pr.decision_comment && (
            <Card size="small" title={t('field.decision_comment')}>
              <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8, margin: 0 }}>
                {pr.decision_comment}
              </Typography.Paragraph>
              {pr.decided_at && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {new Date(pr.decided_at).toLocaleString()}
                </Typography.Text>
              )}
            </Card>
          )}

          <Card
            size="small"
            title={t('pr.collaborators', '协作者')}
            extra={
              canManageCollaborators && (
                <Select
                  size="small"
                  showSearch
                  allowClear
                  placeholder={t('pr.collaborator_search_placeholder', '搜索姓名或邮箱添加')}
                  style={{ width: 200 }}
                  optionFilterProp="label"
                  value={undefined}
                  options={collaboratorCandidates.map((u) => ({
                    value: u.id,
                    label: `${u.display_name} (${u.email})`,
                  }))}
                  onSelect={async (userId) => {
                    if (!userId) return
                    try {
                      await api.addCollaborator(pr.id, userId as string)
                      await load()
                      message.success(t('pr.collaborator_added', '已添加'))
                    } catch (e) {
                      message.error(extractError(e).detail)
                    }
                  }}
                  suffixIcon={<UserAddOutlined />}
                  popupMatchSelectWidth={false}
                  notFoundContent={t('pr.collaborator_not_found', '未找到该用户')}
                />
              )
            }
          >
            {pr.collaborators.length > 0 ? (
              <Space wrap>
                {pr.collaborators.map((c) => (
                  <Tag
                    key={c.id}
                    closable={canManageCollaborators}
                    onClose={async (e) => {
                      e.preventDefault()
                      try {
                        await api.removeCollaborator(pr.id, c.id)
                        await load()
                      } catch (err) {
                        message.error(extractError(err).detail)
                      }
                    }}
                  >
                    {c.display_name}
                  </Tag>
                ))}
              </Space>
            ) : (
              <Typography.Text type="secondary">{t('pr.no_collaborators', '暂无协作者')}</Typography.Text>
            )}
          </Card>

          <Card title={t('nav.purchase_requisitions')}>
            <Table
              rowKey="line_no"
              dataSource={pr.items}
              pagination={false}
              scroll={{ x: 720 }}
              columns={[
                { title: t('field.line_no'), dataIndex: 'line_no', width: 60 },
                {
                  title: t('field.item_name'),
                  dataIndex: 'item_name',
                  render: (v: string, r: { item_id?: string | null }) =>
                    r.item_id ? (
                      <ResourcePreviewLink type="item" id={r.item_id} label={v} mono={false} />
                    ) : (
                      v
                    ),
                },
                {
                  title: t('field.supplier'),
                  dataIndex: 'supplier_id',
                  render: (v: string | null) =>
                    v ? (
                      <ResourcePreviewLink
                        type="supplier"
                        id={v}
                        label={supplierMap[v] ?? v.slice(0, 8)}
                        mono={false}
                      />
                    ) : (
                      '-'
                    ),
                },
                { title: t('field.qty'), dataIndex: 'qty', align: 'right', render: (v: string) => fmtQtyNode(v) },
                { title: t('field.uom'), dataIndex: 'uom', width: 80 },
                { title: t('field.unit_price'), dataIndex: 'unit_price', align: 'right', render: (v: string) => fmtAmountNode(v, pr.currency) },
                { title: t('field.amount'), dataIndex: 'amount', align: 'right', render: (v: string) => fmtAmountNode(v, pr.currency) },
                {
                  title: t('fulfillment.progress'),
                  width: 180,
                  render: (_: unknown, row: any) => {
                    const total = Number(row.qty || 0)
                    const filled = Number(row.fulfilled_qty || 0)
                    if (total === 0) return '-'
                    const percent = Math.min(100, Math.round((filled / total) * 100))
                    const status = row.is_fully_fulfilled
                      ? 'success'
                      : filled > 0
                        ? 'active'
                        : 'normal'
                    const breakdown = (row.fulfillment_breakdown ?? {}) as Record<string, string>
                    const hasBreakdown = Object.values(breakdown).some(
                      (v) => Number(v) > 0,
                    )
                    const bar = (
                      <div>
                        <Progress
                          percent={percent}
                          status={status as any}
                          size="small"
                          format={() => `${fmtQty(String(filled))}/${fmtQty(String(total))}`}
                        />
                      </div>
                    )
                    if (!hasBreakdown) return bar
                    return (
                      <Popover
                        title={t('fulfillment.breakdown_title')}
                        content={
                          <Space direction="vertical" size={4}>
                            {Object.entries(breakdown)
                              .filter(([, v]) => Number(v) > 0)
                              .map(([k, v]) => (
                                <div key={k}>
                                  <span className={fulfillmentTypeStateClass[k] ?? 'tag-state tag-state--neutral'}>
                                    {t(`fulfillment_type.${k}` as 'fulfillment_type.equivalent')}
                                  </span>
                                  {' '}{fmtQty(v)}
                                </div>
                              ))}
                          </Space>
                        }
                      >
                        <span style={{ cursor: 'help' }}>{bar}</span>
                      </Popover>
                    )
                  },
                },
                ...(isBuyer && (pr.status === 'approved' || pr.status === 'partially_converted' || pr.status === 'converted')
                  ? [
                      {
                        title: t('field.actions'),
                        key: 'actions',
                        width: 140,
                        render: (_: unknown, row: any) => (
                          <Button
                            type="link"
                            size="small"
                            disabled={!row.id}
                            onClick={() => {
                              setSuppItem({
                                id: row.id,
                                line_no: row.line_no,
                                item_name: row.item_name,
                                qty: row.qty,
                                uom: row.uom,
                              })
                              setSuppOpen(true)
                            }}
                          >
                            {t('fulfillment.add_supp_for_this_row')}
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </Card>

          {(downstream.purchase_orders.length > 0 || downstream.contracts.length > 0) && (
            <Card title={t('pr.related_records_title')}>
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                {downstream.purchase_orders.length > 0 && (
                  <div>
                    <Typography.Text strong>{t('pr.related_pos_title')}</Typography.Text>
                    <Table
                      size="small"
                      rowKey="id"
                      pagination={false}
                      style={{ marginTop: 8 }}
                      dataSource={downstream.purchase_orders}
                      columns={[
                        {
                          title: t('field.po_number'),
                          dataIndex: 'po_number',
                          render: (v: string, r) => (
                            <ResourcePreviewLink type="po" id={r.id} label={v} />
                          ),
                        },
                        {
                          title: t('field.status'),
                          dataIndex: 'status',
                          render: (v: string) => <StatusTag status={v} domain="po" variant="dot" />,
                        },
                        {
                          title: t('field.supplier'),
                          dataIndex: 'supplier_name',
                          render: (v: string | null, r: any) =>
                            v && r.supplier_id ? (
                              <ResourcePreviewLink
                                type="supplier"
                                id={r.supplier_id}
                                label={v}
                                mono={false}
                              />
                            ) : (
                              v || '-'
                            ),
                        },
                        {
                          title: t('field.total_amount'),
                          dataIndex: 'total_amount',
                          align: 'right',
                          render: (v: string, r) => fmtAmountNode(v, r.currency),
                        },
                      ]}
                    />
                  </div>
                )}

                {downstream.contracts.length > 0 && (
                  <div>
                    <Typography.Text strong>{t('pr.related_contracts_title')}</Typography.Text>
                    <Table
                      size="small"
                      rowKey="id"
                      pagination={false}
                      style={{ marginTop: 8 }}
                      dataSource={downstream.contracts}
                      columns={[
                        {
                          title: t('field.contract_number'),
                          dataIndex: 'contract_number',
                          render: (v: string, r) => (
                            <ResourcePreviewLink type="contract" id={r.id} label={v} />
                          ),
                        },
                        { title: t('field.title'), dataIndex: 'title' },
                        {
                          title: t('field.status'),
                          dataIndex: 'status',
                          render: (v: string) => (
                            <span className={contractStatusStateClass[v] ?? 'tag-state tag-state--neutral'}>{t(`status.${v}` as 'status.active')}</span>
                          ),
                        },
                        {
                          title: t('field.supplier'),
                          dataIndex: 'supplier_name',
                          render: (v: string | null, r: any) =>
                            v && r.supplier_id ? (
                              <ResourcePreviewLink
                                type="supplier"
                                id={r.supplier_id}
                                label={v}
                                mono={false}
                              />
                            ) : (
                              v || '-'
                            ),
                        },
                        {
                          title: t('field.total_amount'),
                          dataIndex: 'total_amount',
                          align: 'right',
                          render: (v: string, r) => fmtAmountNode(v, r.currency),
                        },
                        {
                          title: '',
                          key: 'action',
                          width: 120,
                          render: (_: unknown, r) => (
                            <Button
                              size="small"
                              onClick={() => navigate(`/contracts/${r.id}`)}
                            >
                              {t('pr.open_contract')}
                            </Button>
                          ),
                        },
                      ]}
                    />
                  </div>
                )}
              </Space>
            </Card>
          )}
        </Space>
      ),
    },
    {
      key: 'activity',
      label: t('activity.title', '活动日志'),
      children: <ActivityTimeline resourceType="purchase_requisition" resourceId={pr.id} />,
    },
  ]

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: token.marginSM,
        }}
      >
        <Space align="center" wrap style={{ flexShrink: 0 }}>
          <div>
            <Typography.Title level={3} style={{ margin: 0 }}>
              {pr.title}
            </Typography.Title>
            <Space size={8} style={{ marginTop: 2 }}>
              <MonoId>{pr.pr_number}</MonoId>
              <span className={statusStateClass[pr.status] ?? 'tag-state tag-state--neutral'}>
                {t(`status.${pr.status}` as 'status.draft')}
              </span>
            </Space>
          </div>
        </Space>
        <Space wrap className="page-header-actions" style={{ justifyContent: 'flex-end' }}>
          <Button onClick={() => navigate('/purchase-requisitions')}>{t('button.back')}</Button>
          <Button icon={<CopyOutlined />} onClick={() => navigate(`/purchase-requisitions/new/${pr.id}`)}>
            {t('pr.copy_button')}
          </Button>
          {canWithdraw && (
            <Button onClick={runWithdraw} loading={busy}>
              {t('button.withdraw')}
            </Button>
          )}
          {canEdit && (
            <Button onClick={() => navigate(`/purchase-requisitions/${pr.id}/edit`)}>
              {t('button.edit') || '编辑'}
            </Button>
          )}
          {canDelete && (
            <Button danger onClick={runDelete}>
              {t('button.delete')}
            </Button>
          )}
          {canSubmit && (
            <Button type="primary" onClick={runSubmit} loading={busy}>
              {t('button.submit_for_approval')}
            </Button>
          )}
          {canDecide && (
            <>
              <Button danger onClick={() => runDecision('reject')} loading={busy}>
                {t('button.reject')}
              </Button>
              <Button onClick={() => runDecision('return')} loading={busy}>
                {t('button.return')}
              </Button>
              <Button type="primary" onClick={() => runDecision('approve')} loading={busy}>
                {t('button.approve')}
              </Button>
            </>
          )}
          {canConvert && (
            <Button type="primary" onClick={openConvertModal} loading={busy}>
              {t('button.convert_to_po')}
            </Button>
          )}
          {isBuyer && pr.items && pr.items.length > 0 && (
            <Button
              icon={<DownloadOutlined />}
              onClick={async () => {
                try {
                  const resp = await fetch(`/api/v1/purchase-requisitions/${pr.id}/export/rfq-sheet`, {
                    headers: { Authorization: `Bearer ${getToken() ?? ''}` },
                  })
                  if (!resp.ok) throw new Error('export failed')
                  const blob = await resp.blob()
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  const disposition = resp.headers.get('content-disposition') ?? ''
                  const match = disposition.match(/filename="?([^"]+)"?/)
                  a.download = match?.[1] ?? `RFQ-${pr.pr_number}.xlsx`
                  document.body.appendChild(a)
                  a.click()
                  a.remove()
                  URL.revokeObjectURL(url)
                } catch {
                  void message.error(t('error.unexpected'))
                }
              }}
            >
              {t('pr.export_rfq_sheet')}
            </Button>
          )}
          {canSupplementQuote && hasIncompleteItems && (
            <>
              <Button type="primary" onClick={() => navigate(`/purchase-requisitions/${pr.id}/edit`)}>{t('pr.supplement_quote')}
              </Button>
              <Typography.Text type="warning" style={{ fontSize: 12 }}>{t('pr.incomplete_items_warning')}
              </Typography.Text>
            </>
          )}
          {canSupplementQuote && !hasIncompleteItems && (
            <Button onClick={() => navigate(`/purchase-requisitions/${pr.id}/edit`)}>{t('pr.modify_quote')}
            </Button>
          )}
          {canCancel && (
            <Button danger onClick={runCancel} loading={busy}>
              {t('button.cancel_pr')}
            </Button>
          )}
        </Space>
      </div>

      <PRJourneyBar
        pr={pr}
        fulfillment={employeeFulfillment}
        isRequester={isRequester}
        onConfirmReceipt={runConfirmReceipt}
        confirmingReceipt={confirmingReceipt}
        onEditReturned={
          canEdit ? () => navigate(`/purchase-requisitions/${pr.id}/edit`) : undefined
        }
      />

      <PRTriagePanel pr={pr} onUpdated={(updated) => setPr(updated)} />

      <Tabs items={tabItems} activeKey={activeTab} onChange={setActiveTab} />

      {(canDecide || canSubmit || canSupplementQuote) && (
        <div className="mobile-action-bar" style={{
          display: 'none', position: 'fixed', bottom: 0, left: 0, right: 0,
          padding: '12px 16px', background: token.colorBgContainer,
          borderTop: `1px solid ${token.colorBorderSecondary}`,
          zIndex: 100, boxShadow: token.boxShadowSecondary,
        }}>
          <Space style={{ width: '100%', justifyContent: 'center' }}>
            {canSubmit && <Button type="primary" onClick={runSubmit} loading={busy} block>{t('button.submit_for_approval')}</Button>}
            {canDecide && (
              <>
                <Button danger onClick={() => runDecision('reject')} loading={busy}>{t('button.reject')}</Button>
                <Button onClick={() => runDecision('return')} loading={busy}>{t('button.return')}</Button>
                <Button type="primary" onClick={() => runDecision('approve')} loading={busy}>{t('button.approve')}</Button>
              </>
            )}
            {canSupplementQuote && hasIncompleteItems && (
              <Button type="primary" onClick={() => navigate(`/purchase-requisitions/${pr.id}/edit`)} block>
                {t('pr.supplement_quote')}
              </Button>
            )}
          </Space>
        </div>
      )}

      <style>{`
        @media (max-width: 768px) {
          .mobile-action-bar { display: flex !important; }
        }
      `}</style>

      <ConvertToPOModal
        open={convertOpen}
        pr={pr}
        supplierMap={supplierMap}
        suppliers={suppliers}
        onClose={() => setConvertOpen(false)}
        onSuccess={handleConvertSuccess}
      />
      <Modal
        open={companyModalOpen}
        title={t('pr.change_company_title')}
        onCancel={() => {
          if (!companySaving) setCompanyModalOpen(false)
        }}
        okText={t('button.save')}
        cancelText={t('button.cancel')}
        confirmLoading={companySaving}
        okButtonProps={{ disabled: !companyDraftId || companyDraftId === pr.company_id }}
        destroyOnHidden
        onOk={async () => {
          if (!companyDraftId || companyDraftId === pr.company_id) return
          setCompanySaving(true)
          try {
            const updated = await api.updatePRCompany(pr.id, companyDraftId)
            setPr(updated)
            setCompanyModalOpen(false)
            void message.success(t('pr.change_company_success'))
          } catch (e) {
            void message.error(extractError(e).detail || t('error.save_failed'))
          } finally {
            setCompanySaving(false)
          }
        }}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            {t('pr.change_company_hint')}
          </Typography.Text>
          <Select
            style={{ width: '100%' }}
            value={companyDraftId ?? undefined}
            onChange={(v: string) => setCompanyDraftId(v)}
            showSearch
            optionFilterProp="label"
            placeholder={t('pr.select_company')}
            options={companyOptions.map((c) => ({
              value: c.id,
              label: c.name_zh || c.name_en || c.id,
            }))}
          />
        </Space>
      </Modal>
      <AddSupplementaryFromPRModal
        open={suppOpen}
        prId={pr.id}
        prItem={suppItem}
        currency={pr.currency}
        suppliers={suppliers}
        onClose={() => {
          setSuppOpen(false)
          setSuppItem(null)
        }}
        onSuccess={() => {
          void load()
        }}
      />
      <Modal
        open={decisionModal !== null}
        title={
          decisionModal
            ? t(`message.confirm_${decisionModal}` as 'message.confirm_approve')
            : ''
        }
        onCancel={() => {
          setDecisionModal(null)
          setDecisionComment('')
          setReturnTarget(null)
        }}
        onOk={submitDecision}
        confirmLoading={busy}
        okButtonProps={{ danger: decisionModal === 'reject' }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {decisionModal === 'return' && supportsReturnToProcurement && (
            <div>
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
            value={decisionComment}
            onChange={(e) => setDecisionComment(e.target.value)}
            placeholder={t('approvals.comment_placeholder')}
          />
        </Space>
      </Modal>
    </Space>
  )
}
