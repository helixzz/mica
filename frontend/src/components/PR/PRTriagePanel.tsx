import {
  Button,
  Card,
  Checkbox,
  Col,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Table,
  Typography,
  message,
  theme,
} from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  api,
  flattenCategoryTree,
  type ClassificationItem,
  type Item,
  type PurchaseRequisition,
} from '@/api'
import { extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { fmtAmount } from '@/utils/format'

const { Text } = Typography

interface PRTriagePanelProps {
  pr: PurchaseRequisition
  onUpdated: (pr: PurchaseRequisition) => void
}

export function PRTriagePanel({ pr, onUpdated }: PRTriagePanelProps) {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const { user } = useAuth()

  const canItReview =
    pr.status === 'pending_it_review' &&
    ['admin', 'it_specialist'].includes(user?.role ?? '')
  const canProcReview =
    pr.status === 'pending_procurement_review' &&
    ['admin', 'it_buyer', 'procurement_mgr'].includes(user?.role ?? '')

  const [busy, setBusy] = useState(false)
  const [comment, setComment] = useState('')
  const [internalNote, setInternalNote] = useState(pr.internal_fulfillment_note || '')

  // IT line edits
  const [itLines, setItLines] = useState<
    Record<string, { specification: string; fulfilled_internally: boolean; internal_fulfillment_note: string }>
  >({})

  // Procurement coding & pricing edits
  const [companies, setCompanies] = useState<{ id: string; name_zh: string }[]>([])
  const [costCenters, setCostCenters] = useState<{ id: string; label_zh: string }[]>([])
  const [expenseTypes, setExpenseTypes] = useState<{ id: string; label_zh: string }[]>([])
  const [categories, setCategories] = useState<ClassificationItem[]>([])
  const [catalogItems, setCatalogItems] = useState<Item[]>([])
  const [companyId, setCompanyId] = useState<string | null>(pr.company_id)
  const [costCenterId, setCostCenterId] = useState<string | null>(pr.cost_center_id)
  const [expenseTypeId, setExpenseTypeId] = useState<string | null>(pr.expense_type_id)
  const [categoryId, setCategoryId] = useState<string | null>(pr.procurement_category_id)
  const [procPrices, setProcPrices] = useState<Record<string, number | null>>({})
  const [procItemIds, setProcItemIds] = useState<Record<string, string | null>>({})

  useEffect(() => {
    const mapIt: Record<
      string,
      { specification: string; fulfilled_internally: boolean; internal_fulfillment_note: string }
    > = {}
    const mapPrice: Record<string, number | null> = {}
    const mapItem: Record<string, string | null> = {}
    for (const line of pr.items || []) {
      if (!line.id) continue
      mapIt[line.id] = {
        specification: line.specification || '',
        fulfilled_internally: Boolean(line.fulfilled_internally),
        internal_fulfillment_note: line.internal_fulfillment_note || '',
      }
      mapPrice[line.id] = line.unit_price != null ? Number(line.unit_price) : null
      mapItem[line.id] = line.item_id
    }
    setItLines(mapIt)
    setProcPrices(mapPrice)
    setProcItemIds(mapItem)
    setCompanyId(pr.company_id)
    setCostCenterId(pr.cost_center_id)
    setExpenseTypeId(pr.expense_type_id)
    setCategoryId(pr.procurement_category_id)
  }, [pr])

  useEffect(() => {
    if (!canProcReview) return
    void api.companies().then(setCompanies).catch(() => {})
    void api.listCostCenters().then(setCostCenters).catch(() => {})
    void api.listLookupValues('expense_type').then(setExpenseTypes).catch(() => {})
    void api
      .getCategoryTree()
      .then((tree) => setCategories(flattenCategoryTree(tree)))
      .catch(() => {})
    void api.items().then(setCatalogItems).catch(() => {})
  }, [canProcReview])

  const calibratedTotal = useMemo(() => {
    return (pr.items || []).reduce((sum, l) => {
      if (l.fulfilled_internally || !l.id) return sum
      const p = procPrices[l.id] ?? (l.unit_price != null ? Number(l.unit_price) : 0)
      return sum + (Number(l.qty) || 0) * (Number(p) || 0)
    }, 0)
  }, [pr.items, procPrices])

  if (!canItReview && !canProcReview) return null

  const handleClaim = async () => {
    try {
      setBusy(true)
      const updated = await api.claimTriagePR(pr.id)
      onUpdated(updated)
      void message.success(t('triage.claimed_success'))
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setBusy(false)
    }
  }

  const handleApplySuggestions = async () => {
    try {
      const s = await api.getPRCodingSuggestions(pr.id)
      if (s.cost_center_id && !costCenterId) setCostCenterId(s.cost_center_id)
      if (s.expense_type_id && !expenseTypeId) setExpenseTypeId(s.expense_type_id)
      if (s.procurement_category_id && !categoryId) setCategoryId(s.procurement_category_id)
      void message.success(t('triage.suggestions_applied'))
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    }
  }

  const handleItAction = async (action: 'approve_external' | 'fulfill_internally' | 'return') => {
    try {
      setBusy(true)
      const updated = await api.itReviewPR(pr.id, {
        action,
        comment: comment.trim() || null,
        internal_fulfillment_note: internalNote.trim() || null,
        item_updates: (pr.items || [])
          .filter((l) => Boolean(l.id))
          .map((l) => ({
            line_id: l.id!,
            specification: itLines[l.id!]?.specification ?? l.specification,
            fulfilled_internally: itLines[l.id!]?.fulfilled_internally ?? false,
            internal_fulfillment_note: itLines[l.id!]?.internal_fulfillment_note || null,
          })),
      })
      onUpdated(updated)
      void message.success(t('message.action_success'))
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setBusy(false)
    }
  }

  const handleProcAction = async (action: 'push_approval' | 'return') => {
    try {
      setBusy(true)
      const updated = await api.procurementReviewPR(pr.id, {
        action,
        comment: comment.trim() || null,
        company_id: companyId,
        cost_center_id: costCenterId,
        expense_type_id: expenseTypeId,
        procurement_category_id: categoryId,
        item_updates: (pr.items || [])
          .filter((l) => Boolean(l.id) && !l.fulfilled_internally)
          .map((l) => ({
            line_id: l.id!,
            item_id: procItemIds[l.id!] ?? l.item_id,
            unit_price: procPrices[l.id!] ?? (l.unit_price != null ? Number(l.unit_price) : 0),
          })),
      })
      onUpdated(updated)
      void message.success(t('message.action_success'))
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setBusy(false)
    }
  }

  const est = pr.requester_estimated_total ? Number(pr.requester_estimated_total) : 0
  const showPriceJumpWarn =
    canProcReview && est > 0 && calibratedTotal > est && calibratedTotal - est >= 2000 && (calibratedTotal - est) / est >= 0.3

  return (
    <Card
      size="small"
      style={{
        borderLeft: `3px solid ${token.colorPrimary}`,
      }}
      title={
        <Space>
          <span>{canItReview ? t('triage.it_panel_title') : t('triage.proc_panel_title')}</span>
          {pr.triage_assignee_name ? (
            <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
              {t('triage.assigned_to', { name: pr.triage_assignee_name })}
            </Text>
          ) : null}
        </Space>
      }
      extra={
        <Space>
          {canProcReview && (
            <Button size="small" onClick={() => void handleApplySuggestions()}>
              {t('triage.apply_dept_suggestions')}
            </Button>
          )}
          {pr.triage_assignee_id !== user?.id && (
            <Button size="small" loading={busy} onClick={() => void handleClaim()}>
              {t('triage.claim_btn')}
            </Button>
          )}
        </Space>
      }
    >
      {canItReview && (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Table
            rowKey={(r) => r.id || String(r.line_no)}
            size="small"
            pagination={false}
            dataSource={pr.items}
            columns={[
              { title: t('field.item_name'), dataIndex: 'item_name', width: 180 },
              {
                title: t('field.specification'),
                render: (_, r) =>
                  r.id ? (
                    <Input
                      size="small"
                      value={itLines[r.id]?.specification ?? ''}
                      onChange={(e) =>
                        setItLines((prev) => ({
                          ...prev,
                          [r.id!]: { ...prev[r.id!], specification: e.target.value },
                        }))
                      }
                    />
                  ) : null,
              },
              {
                title: t('triage.internal_stock_col'),
                width: 140,
                render: (_, r) =>
                  r.id ? (
                    <Checkbox
                      checked={Boolean(itLines[r.id]?.fulfilled_internally)}
                      onChange={(e) =>
                        setItLines((prev) => ({
                          ...prev,
                          [r.id!]: {
                            ...prev[r.id!],
                            fulfilled_internally: e.target.checked,
                          },
                        }))
                      }
                    >
                      {t('triage.from_stock')}
                    </Checkbox>
                  ) : null,
              },
            ]}
          />
          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Input
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={t('triage.it_comment_placeholder')}
              />
            </Col>
            <Col xs={24} md={12}>
              <Input
                value={internalNote}
                onChange={(e) => setInternalNote(e.target.value)}
                placeholder={t('triage.pickup_note_placeholder')}
              />
            </Col>
          </Row>
          <Space wrap>
            <Button type="primary" loading={busy} onClick={() => void handleItAction('approve_external')}>
              {t('triage.it_pass_external')}
            </Button>
            <Button loading={busy} onClick={() => void handleItAction('fulfill_internally')}>
              {t('triage.it_fulfill_internally')}
            </Button>
            <Button danger loading={busy} onClick={() => void handleItAction('return')}>
              {t('triage.return_to_requester')}
            </Button>
          </Space>
        </Space>
      )}

      {canProcReview && (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {pr.returned_from_stage === 'approval' && pr.decision_comment && (
            <Text type="danger" style={{ fontSize: 12 }}>
              {t('triage.approver_returned_note', { comment: pr.decision_comment })}
            </Text>
          )}
          <Row gutter={12}>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, marginBottom: 4 }}>{t('pr.company_label')} *</div>
              <Select
                style={{ width: '100%' }}
                value={companyId ?? undefined}
                onChange={(v) => setCompanyId(v ?? null)}
                placeholder={t('pr.select_company')}
                options={companies.map((c) => ({ value: c.id, label: c.name_zh }))}
              />
            </Col>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, marginBottom: 4 }}>{t('pr.cost_center_label')} *</div>
              <Select
                style={{ width: '100%' }}
                value={costCenterId ?? undefined}
                onChange={(v) => setCostCenterId(v ?? null)}
                placeholder={t('pr.select_cost_center')}
                options={costCenters.map((c) => ({ value: c.id, label: c.label_zh }))}
              />
            </Col>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, marginBottom: 4 }}>{t('pr.expense_type_label')} *</div>
              <Select
                style={{ width: '100%' }}
                value={expenseTypeId ?? undefined}
                onChange={(v) => setExpenseTypeId(v ?? null)}
                placeholder="CapEx / OpEx"
                options={expenseTypes.map((e) => ({ value: e.id, label: e.label_zh }))}
              />
            </Col>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, marginBottom: 4 }}>{t('pr.category_label')} *</div>
              <Select
                style={{ width: '100%' }}
                showSearch
                optionFilterProp="label"
                value={categoryId ?? undefined}
                onChange={(v) => setCategoryId(v ?? null)}
                placeholder={t('pr.select_category')}
                options={categories.map((c) => ({
                  value: c.id,
                  label: (c.level ?? 1) === 2 ? `  └ ${c.label_zh}` : c.label_zh,
                }))}
              />
            </Col>
          </Row>

          <Table
            rowKey={(r) => r.id || String(r.line_no)}
            size="small"
            pagination={false}
            dataSource={(pr.items || []).filter((l) => !l.fulfilled_internally)}
            columns={[
              { title: t('field.item_name'), dataIndex: 'item_name' },
              {
                title: t('triage.link_sku'),
                width: 220,
                render: (_, r) =>
                  r.id ? (
                    <Select
                      size="small"
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      style={{ width: '100%' }}
                      value={procItemIds[r.id] ?? undefined}
                      onChange={(v) => setProcItemIds((p) => ({ ...p, [r.id!]: v ?? null }))}
                      options={catalogItems.map((it) => ({
                        value: it.id,
                        label: `${it.code} · ${it.name}`,
                      }))}
                    />
                  ) : null,
              },
              { title: t('field.qty'), dataIndex: 'qty', width: 72, align: 'right' },
              {
                title: t('triage.calibrated_unit_price'),
                width: 140,
                render: (_, r) =>
                  r.id ? (
                    <InputNumber
                      size="small"
                      min={0}
                      style={{ width: '100%' }}
                      value={procPrices[r.id] ?? undefined}
                      onChange={(v) =>
                        setProcPrices((p) => ({ ...p, [r.id!]: v != null ? Number(v) : null }))
                      }
                    />
                  ) : null,
              },
            ]}
          />

          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <Text style={{ fontSize: 12 }}>
              {est > 0 ? `${t('triage.employee_est')}: ${fmtAmount(est, pr.currency)} → ` : ''}
              <strong>
                {t('triage.calibrated_total')}: {fmtAmount(calibratedTotal, pr.currency)}
              </strong>
              {showPriceJumpWarn && (
                <Text type="warning" style={{ marginLeft: 8 }}>
                  {t('triage.price_jump_comment_hint')}
                </Text>
              )}
            </Text>
          </div>

          <Input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={
              showPriceJumpWarn
                ? t('triage.price_jump_comment_required')
                : t('triage.proc_comment_placeholder')
            }
          />
          <Space wrap>
            <Button
              type="primary"
              loading={busy}
              onClick={() => void handleProcAction('push_approval')}
            >
              {t('triage.push_to_approval')}
            </Button>
            <Button danger loading={busy} onClick={() => void handleProcAction('return')}>
              {t('triage.return_to_requester')}
            </Button>
          </Space>
        </Space>
      )}
    </Card>
  )
}
