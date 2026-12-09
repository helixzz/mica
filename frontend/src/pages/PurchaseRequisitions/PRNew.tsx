import { CheckOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Form, Space, Typography, message } from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'

import {
  api,
  flattenCategoryTree,
  type ApprovalPreviewCandidate,
  type ClassificationItem,
  type DeliveryAddress,
  type Department,
  type Item,
  type PRItem,
  type ProxyCandidate,
  type Supplier,
} from '@/api'
import { client, extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { AutosaveBanner, AutosaveUnavailableBanner } from '@/components/AutosaveBanner'
import ApprovalPreview from '@/components/PR/ApprovalPreview'
import { EmployeePRForm } from '@/components/PR/EmployeePRForm'
import { PRFormFields } from '@/components/PR/PRFormFields'
import { PRLineItemsEditor, type PRLineForm } from '@/components/PR/PRLineItemsEditor'
import { PRQuoteConfirmModal } from '@/components/PRQuoteConfirmModal'
import { PageHeader, StickyFormBar, micaRequiredMark } from '@/components/ui'
import { useAutosave } from '@/hooks/useAutosave'
import { fmtAmountNode } from '@/utils/format'

function serializeDraftValues(raw: Record<string, unknown>, items: PRLineForm[]): Record<string, unknown> {
  return {
    ...raw,
    required_date: raw.required_date ? dayjs(raw.required_date as string).format('YYYY-MM-DD') : null,
    expected_delivery_date: raw.expected_delivery_date
      ? dayjs(raw.expected_delivery_date as string).format('YYYY-MM-DD')
      : null,
    items,
  }
}

export function PRNewPage() {
  const { user } = useAuth()
  const copyId = useParams<{ copyId: string }>().copyId
  if (user?.role === 'requester') {
    return <EmployeePRForm mode="create" copyFromId={copyId} />
  }
  return <StaffPRNewPage />
}

function StaffPRNewPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [form] = Form.useForm()
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [companies, setCompanies] = useState<{ id: string; name_zh: string }[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [costCenters, setCostCenters] = useState<{ id: string; label_zh: string }[]>([])
  const [expenseTypes, setExpenseTypes] = useState<{ id: string; label_zh: string }[]>([])
  const [procCategories, setProcCategories] = useState<ClassificationItem[]>([])
  const [aiFeatures, setAiFeatures] = useState<Record<string, boolean>>({})
  const [firstStageCandidates, setFirstStageCandidates] = useState<ApprovalPreviewCandidate[]>([])
  const [lines, setLines] = useState<PRLineForm[]>([
    {
      key: 1,
      line_no: 1,
      item_id: null,
      item_name: '',
      specification: '',
      supplier_id: null,
      qty: 1,
      uom: 'EA',
      unit_price: 0,
    },
  ])
  const [submitting, setSubmitting] = useState(false)
  const [savedPRId, setSavedPRId] = useState<string | null>(null)
  const { user } = useAuth()
  const isRequester = user?.role === 'requester'
  const isProcurementRole = ['admin', 'procurement_mgr', 'it_buyer', 'finance_auditor'].includes(
    user?.role ?? '',
  )
  const canProxy = ['admin', 'procurement_mgr', 'it_buyer'].includes(user?.role ?? '')
  const canMaintainShared = ['admin', 'procurement_mgr'].includes(user?.role ?? '')
  const [proxyCandidates, setProxyCandidates] = useState<ProxyCandidate[]>([])
  const autosave = useAutosave(`pr-new-${user?.id || 'anon'}`)
  const [refPrices, setRefPrices] = useState<
    Record<string, { latest_price: number | null; avg_price: number | null }>
  >({})
  const copyId = useParams<{ copyId: string }>().copyId

  useEffect(() => {
    if (isProcurementRole) {
      void api.suppliers().then(setSuppliers).catch(() => {})
    }
    void api.items().then(setItems)
    void api.companies().then(setCompanies)
    void api.departments().then(setDepartments).catch(() => {})
    void api.listCostCenters().then(setCostCenters)
    void api.listLookupValues('expense_type').then(setExpenseTypes)
    void api.getCategoryTree().then((tree) => setProcCategories(flattenCategoryTree(tree)))
    void client
      .get<Record<string, boolean>>('/ai/features-available')
      .then((r) => setAiFeatures(r.data))
      .catch(() => {})
    if (canProxy) {
      void api.listProxyCandidates().then(setProxyCandidates).catch(() => {})
    }
  }, [canProxy, isProcurementRole])

  useEffect(() => {
    if (!copyId) return
    void (async () => {
      try {
        const pr = await api.getPR(copyId)
        form.setFieldsValue({
          title: pr.title,
          business_reason: pr.business_reason || '',
          currency: pr.currency,
          required_date: pr.required_date ? dayjs(pr.required_date) : undefined,
          delivery_address: pr.delivery_address || '',
          delivery_contact_name: pr.delivery_contact_name || '',
          delivery_contact_phone: pr.delivery_contact_phone || '',
          delivery_address_id: pr.delivery_address_id || undefined,
          expected_delivery_date: pr.expected_delivery_date
            ? dayjs(pr.expected_delivery_date)
            : undefined,
          company_id: pr.company_id || undefined,
          department_id: pr.department_id || undefined,
          cost_center_id: pr.cost_center_id || undefined,
          expense_type_id: pr.expense_type_id || undefined,
          procurement_category_id: pr.procurement_category_id || undefined,
          preferred_first_approver_id: pr.preferred_first_approver_id || undefined,
        })
        setLines(
          (pr.items || []).map((item, i) => ({
            key: Date.now() + i,
            line_no: i + 1,
            item_id: item.item_id,
            item_name: item.item_name,
            specification: item.specification,
            supplier_id: item.supplier_id,
            qty: Number(item.qty),
            uom: item.uom,
            unit_price: Number(item.unit_price),
          })),
        )
        void message.info(t('pr.copying_from', { title: pr.title }))
        navigate('/purchase-requisitions/new', { replace: true })
      } catch {
        void message.error(t('error.unexpected'))
        navigate('/purchase-requisitions/new', { replace: true })
      }
    })()
  }, [copyId, form, navigate, t])

  const triggerAutosave = useCallback(
    (nextLines?: PRLineForm[]) => {
      autosave.save(serializeDraftValues(form.getFieldsValue(), nextLines ?? lines))
    },
    [autosave, form, lines],
  )

  const addLine = () => {
    setLines((ls) => {
      const next = [
        ...ls,
        {
          key: Date.now(),
          line_no: ls.length + 1,
          item_id: null,
          item_name: '',
          specification: '',
          supplier_id: null,
          qty: 1,
          uom: 'EA',
          unit_price: 0,
        },
      ]
      return next
    })
  }

  const updateLine = <K extends keyof PRLineForm>(key: number, field: K, value: PRLineForm[K]) => {
    setLines((ls) => {
      const next = ls.map((l) => {
        if (l.key !== key) return l
        const updated = { ...l, [field]: value }
        if (field === 'item_id' && value) {
          const item = items.find((i) => i.id === value)
          if (item) {
            updated.item_name = item.name
            updated.specification = item.specification || ''
          }
        }
        return updated
      })
      triggerAutosave(next)
      return next
    })
  }

  const onItemSelect = (key: number, itemId: string | null, picked?: Item | null) => {
    if (!itemId) {
      updateLine(key, 'item_id', null)
      return
    }
    const it = picked ?? items.find((i) => i.id === itemId)
    if (!it) return
    setLines((ls) => {
      const next = ls.map((l) =>
        l.key === key
          ? {
              ...l,
              item_id: it.id,
              item_name: it.name,
              specification: it.specification,
              uom: it.uom,
            }
          : l,
      )
      triggerAutosave(next)
      return next
    })
    if (isProcurementRole) {
      void client
        .get<Record<string, { latest_price: number | null; avg_price: number | null }>>(
          `/sku/reference-prices?item_ids=${itemId}`,
        )
        .then((r) => {
          const price = r.data[itemId]?.latest_price
          if (price != null) {
            setLines((ls) => {
              const next = ls.map((l) => (l.key === key ? { ...l, unit_price: price } : l))
              triggerAutosave(next)
              return next
            })
          }
          setRefPrices((prev) => ({ ...prev, ...r.data }))
        })
        .catch(() => {})
    }
  }

  const removeLine = (key: number) => {
    setLines((ls) => {
      const next = ls.filter((l) => l.key !== key).map((l, i) => ({ ...l, line_no: i + 1 }))
      triggerAutosave(next)
      return next
    })
  }

  const total = lines.reduce((s, l) => s + l.qty * l.unit_price, 0)
  const watchedCurrency = Form.useWatch('currency', form) || 'CNY'
  const watchedRequesterId = Form.useWatch('requester_id', form)
  const watchedCompanyId = Form.useWatch('company_id', form) as string | undefined
  const watchedDepartmentId = Form.useWatch('department_id', form)
  const watchedCostCenterId = Form.useWatch('cost_center_id', form)
  const watchedPreferredApproverId = Form.useWatch('preferred_first_approver_id', form)
  const isProxying = Boolean(canProxy && watchedRequesterId && watchedRequesterId !== user?.id)

  const filteredDepartments = watchedCompanyId
    ? departments.filter((d) => d.company_id === watchedCompanyId)
    : departments

  const preferredInvalid = Boolean(
    watchedPreferredApproverId &&
      firstStageCandidates.length > 0 &&
      !firstStageCandidates.some((c) => c.user_id === watchedPreferredApproverId),
  )

  const applyPickedAddress = (address: DeliveryAddress | null) => {
    form.setFieldsValue({
      delivery_contact_name: address?.contact_name ?? '',
      delivery_contact_phone: address?.contact_phone ?? '',
      delivery_address: address?.detail ?? '',
    })
  }

  const detachPickedAddress = () => {
    if (form.getFieldValue('delivery_address_id')) {
      form.setFieldValue('delivery_address_id', null)
    }
  }

  const onFinish = async (saveOnly: boolean) => {
    try {
      const values = await form.validateFields()
      const validLines = lines.filter((l) => l.item_name.trim())
      setSubmitting(true)
      const payload = {
        title: values.title,
        business_reason: values.business_reason,
        currency: values.currency || 'CNY',
        required_date: values.required_date ? values.required_date.format('YYYY-MM-DD') : null,
        delivery_address: values.delivery_address?.trim() || null,
        delivery_contact_name: values.delivery_contact_name?.trim() || null,
        delivery_contact_phone: values.delivery_contact_phone?.trim() || null,
        delivery_address_id: values.delivery_address_id || null,
        expected_delivery_date: values.expected_delivery_date.format('YYYY-MM-DD'),
        requester_id: canProxy ? values.requester_id || null : null,
        company_id: values.company_id || null,
        department_id: values.department_id || null,
        cost_center_id: values.cost_center_id || null,
        expense_type_id: values.expense_type_id || null,
        procurement_category_id: values.procurement_category_id || null,
        preferred_first_approver_id: values.preferred_first_approver_id || null,
        items: validLines.map<PRItem>((l) => ({
          line_no: l.line_no,
          item_id: l.item_id,
          item_name: l.item_name,
          specification: l.specification,
          supplier_id: l.supplier_id,
          qty: l.qty,
          uom: l.uom,
          unit_price: l.unit_price,
        })),
      }
      const pr = await api.createPR(payload)
      autosave.clear()
      if (!saveOnly) {
        await api.submitPR(pr.id)
        void message.success(t('message.submit_success'))
        navigate(`/purchase-requisitions/${pr.id}`)
      } else {
        void message.success(t('message.save_success'))
        if (canProxy) {
          setSavedPRId(pr.id)
        } else {
          navigate(`/purchase-requisitions/${pr.id}`)
        }
      }
    } catch (e: unknown) {
      if ((e as { errorFields?: unknown })?.errorFields) return
      const err = extractError(e)
      void message.error(err.detail || t('error.unexpected'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Space direction="vertical" size={20} style={{ width: '100%' }}>
      <PageHeader title={`${t('button.create')} · ${t('nav.purchase_requisitions')}`} />

      {isRequester && (
        <Alert
          type="info"
          showIcon
          message={t('pr.guide_title')}
          description={
            <ul style={{ margin: '4px 0 0', paddingLeft: 20, fontSize: 13 }}>
              <li>{t('pr.guide_title_field')}</li>
              <li>{t('pr.guide_required_fields')}</li>
              <li>{t('pr.guide_items')}</li>
              <li>{t('pr.guide_price')}</li>
              <li>{t('pr.guide_reason')}</li>
            </ul>
          }
        />
      )}

      {autosave.hasAutosave && autosave.savedAt && (
        <AutosaveBanner
          savedAt={autosave.savedAt}
          onRestore={() => {
            const vals = autosave.restore()
            if (vals) {
              const restoredItems = vals.items as PRLineForm[] | undefined
              const nextVals: Record<string, unknown> = { ...vals, items: undefined }
              if (typeof nextVals.required_date === 'string') {
                nextVals.required_date = dayjs(nextVals.required_date)
              }
              if (typeof nextVals.expected_delivery_date === 'string') {
                nextVals.expected_delivery_date = dayjs(nextVals.expected_delivery_date)
              }
              if (restoredItems && restoredItems.length > 0) setLines(restoredItems)
              form.setFieldsValue(nextVals)
            }
          }}
          onDismiss={() => autosave.clear()}
        />
      )}
      {!autosave.storageAvailable && <AutosaveUnavailableBanner />}

      {isProxying && (
        <Alert
          type="info"
          showIcon
          message={t('pr.proxy_mode_active')}
          description={t('pr.proxy_mode_help', {
            name: proxyCandidates.find((c) => c.id === watchedRequesterId)?.display_name ?? '',
          })}
        />
      )}

      <Card>
        <Form
          form={form}
          layout="vertical"
          requiredMark={micaRequiredMark}
          initialValues={{ currency: 'CNY', requester_id: canProxy ? user?.id : undefined }}
          onValuesChange={() => triggerAutosave()}
        >
          <PRFormFields
            form={form}
            canProxy={canProxy}
            canMaintainShared={canMaintainShared}
            isProxying={isProxying}
            proxyCandidates={proxyCandidates}
            companies={companies}
            costCenters={costCenters}
            expenseTypes={expenseTypes}
            procCategories={procCategories}
            filteredDepartments={filteredDepartments}
            firstStageCandidates={firstStageCandidates}
            aiPolishAvailable={aiFeatures['pr_description_polish'] === true}
            preferredInvalid={preferredInvalid}
            onAddressPicked={applyPickedAddress}
            onAddressDetached={detachPickedAddress}
            onUserChange={() => triggerAutosave()}
          />
        </Form>
      </Card>

      <PRLineItemsEditor
        lines={lines}
        isRequester={isRequester}
        currency={watchedCurrency}
        suppliers={suppliers}
        refPrices={refPrices}
        onAddLine={addLine}
        onRemoveLine={removeLine}
        onUpdateLine={updateLine}
        onSelectItem={onItemSelect}
      />

      {total > 0 && (
        <Card title={t('approval_preview.title')} size="small">
          <ApprovalPreview
            amount={total}
            requesterId={canProxy ? watchedRequesterId : null}
            departmentId={watchedDepartmentId}
            costCenterId={watchedCostCenterId}
            onCandidatesLoaded={setFirstStageCandidates}
          />
          {preferredInvalid && (
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 8 }}
              message={t('approval_preview.preferred_no_longer_valid')}
            />
          )}
        </Card>
      )}

      <StickyFormBar
        left={
          <>
            <Space size={6}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('field.total_amount')}:
              </Typography.Text>
              <Typography.Text strong style={{ fontSize: 16 }}>
                {total > 0 ? fmtAmountNode(total, watchedCurrency) : '—'}
              </Typography.Text>
            </Space>
            {autosave.status === 'saving' && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('autosave.saving_indicator')}
              </Typography.Text>
            )}
            {autosave.status === 'saved' && autosave.lastSavedAt && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                <CheckOutlined style={{ color: 'var(--color-state-success-500)', marginInlineEnd: 4 }} />
                {t('autosave.saved_indicator', {
                  time: dayjs(autosave.lastSavedAt).format('HH:mm'),
                })}
              </Typography.Text>
            )}
          </>
        }
      >
        <Button type="text" onClick={() => navigate(-1)}>
          {t('button.cancel')}
        </Button>
        <Button loading={submitting} onClick={() => void onFinish(true)}>
          {t('button.save')}
        </Button>
        <Button type="primary" loading={submitting} onClick={() => void onFinish(false)}>
          {t('button.submit_for_approval')}
        </Button>
      </StickyFormBar>

      {savedPRId && (
        <PRQuoteConfirmModal
          prId={savedPRId}
          open={!!savedPRId}
          onClose={() => {
            const id = savedPRId
            setSavedPRId(null)
            navigate(`/purchase-requisitions/${id}`)
          }}
        />
      )}
    </Space>
  )
}
