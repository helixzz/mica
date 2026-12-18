import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import {
  AutoComplete,
  Button,
  Card,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Row,
  Segmented,
  Select,
  Space,
  Typography,
  message,
  theme,
} from 'antd'
import dayjs from 'dayjs'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import {
  api,
  type DeliveryAddress,
  type Item,
  type PRItem,
  type PRRequestCategory,
  type PurchaseRequisition,
} from '@/api'
import { extractError } from '@/api/client'
import { DeliveryAddressSelect } from '@/components/DeliveryAddress'
import { PageHeader, StickyFormBar } from '@/components/ui'
import { fmtAmount, fmtAmountNode } from '@/utils/format'

const { Text } = Typography

interface EmployeeLine {
  key: number
  item_id: string | null
  item_name: string
  specification: string
  qty: number
  uom: string
  unit_price: number | null
  isCatalogLocked?: boolean
  skipItReview?: boolean
  allowAutoPass?: boolean
}

const UOM_OPTIONS = ['台', '个', '套', '件', '年', '月', '项', 'EA']

export interface EmployeePRFormProps {
  mode: 'create' | 'edit'
  existingPR?: PurchaseRequisition
  copyFromId?: string
}

export function EmployeePRForm({ mode, existingPR, copyFromId }: EmployeePRFormProps) {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const [form] = Form.useForm()
  const deliveryPanelId = useId()

  const [category, setCategory] = useState<PRRequestCategory>(
    existingPR?.request_category ?? 'it_hardware',
  )
  const [catalogItems, setCatalogItems] = useState<Item[]>([])
  const [costCenters, setCostCenters] = useState<{ id: string; label_zh: string }[]>([])
  const [addresses, setAddresses] = useState<DeliveryAddress[]>([])
  const [deliveryExpanded, setDeliveryExpanded] = useState(false)
  const [hasOpenedDelivery, setHasOpenedDelivery] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const titleEditedByUser = useRef(mode === 'edit')

  const [lines, setLines] = useState<EmployeeLine[]>(() => {
    if (existingPR?.items?.length) {
      return existingPR.items.map((it, idx) => ({
        key: idx + 1,
        item_id: it.item_id,
        item_name: it.item_name,
        specification: it.specification || '',
        qty: Number(it.qty) || 1,
        uom: it.uom || '个',
        unit_price: it.unit_price != null && Number(it.unit_price) > 0 ? Number(it.unit_price) : null,
      }))
    }
    return [
      {
        key: 1,
        item_id: null,
        item_name: '',
        specification: '',
        qty: 1,
        uom: '台',
        unit_price: null,
      },
    ]
  })

  useEffect(() => {
    void api.items().then(setCatalogItems).catch(() => {})
    void api.listCostCenters().then(setCostCenters).catch(() => {})
    void api
      .listDeliveryAddresses()
      .then((list) => {
        setAddresses(list)
        if (mode === 'create' && !copyFromId && list.length > 0 && !form.getFieldValue('delivery_address')) {
          const def = list[0]
          form.setFieldsValue({
            delivery_address_id: def.id,
            delivery_contact_name: def.contact_name,
            delivery_contact_phone: def.contact_phone,
            delivery_address: def.detail,
          })
        }
      })
      .catch(() => {})
  }, [mode, copyFromId, form])

  // Copy from historical PR (sanitized: strips supplier / accounting fields)
  useEffect(() => {
    if (mode !== 'create' || !copyFromId) return
    void (async () => {
      try {
        const src = await api.getPR(copyFromId)
        setCategory(src.request_category ?? 'general')
        titleEditedByUser.current = true
        form.setFieldsValue({
          title: src.title,
          business_reason: src.business_reason || '',
          expected_delivery_date: dayjs().add(14, 'day'),
          delivery_address: src.delivery_address || '',
          delivery_contact_name: src.delivery_contact_name || '',
          delivery_contact_phone: src.delivery_contact_phone || '',
          delivery_address_id: src.delivery_address_id || undefined,
          cost_center_id: src.cost_center_id || undefined,
        })
        if (src.items?.length) {
          setLines(
            src.items.map((it, idx) => ({
              key: Date.now() + idx,
              item_id: null, // Re-pick from public catalog or keep as free-text safely
              item_name: it.item_name,
              specification: it.specification || '',
              qty: Number(it.qty) || 1,
              uom: it.uom || '个',
              unit_price:
                it.unit_price != null && Number(it.unit_price) > 0 ? Number(it.unit_price) : null,
            })),
          )
        }
      } catch {
        void message.error(t('error.unexpected'))
      }
    })()
  }, [mode, copyFromId, form, t])

  // Auto-fill title from first item when user hasn't typed a custom title
  useEffect(() => {
    if (titleEditedByUser.current) return
    const named = lines.filter((l) => l.item_name.trim())
    if (named.length === 0) return
    const first = named[0].item_name.trim()
    const autoTitle =
      named.length === 1
        ? first
        : t('employee_pr.auto_title_multi', { first, count: named.length })
    form.setFieldValue('title', autoTitle)
  }, [lines, form, t])

  const watchedDeliveryAddr = Form.useWatch('delivery_address', { form, preserve: true }) as
    | string
    | undefined
  const watchedContactName = Form.useWatch('delivery_contact_name', { form, preserve: true }) as
    | string
    | undefined
  const watchedContactPhone = Form.useWatch('delivery_contact_phone', { form, preserve: true }) as
    | string
    | undefined
  const watchedCostCenterId = Form.useWatch('cost_center_id', { form, preserve: true }) as
    | string
    | undefined

  const totalEstimate = useMemo(
    () =>
      lines.reduce(
        (sum, l) => sum + (Number(l.qty) || 0) * (l.unit_price != null ? Number(l.unit_price) : 0),
        0,
      ),
    [lines],
  )

  const routePreviewText = useMemo(() => {
    const valid = lines.filter((l) => l.item_name.trim())
    const allSkipIt = valid.length > 0 && valid.every((l) => l.item_id && l.skipItReview)
    const needsIt = (category === 'it_hardware' || category === 'software') && !allSkipIt
    const allAutoPass =
      valid.length > 0 &&
      valid.every((l) => l.item_id && l.allowAutoPass && l.unit_price != null && l.unit_price > 0) &&
      (costCenters.length === 1 || Boolean(watchedCostCenterId)) &&
      totalEstimate > 0 &&
      totalEstimate <= 5000

    if (!needsIt && allAutoPass) {
      return t('employee_pr.route_fast_track')
    }
    if (needsIt) {
      return t('employee_pr.route_with_it')
    }
    return t('employee_pr.route_without_it')
  }, [lines, category, costCenters.length, watchedCostCenterId, totalEstimate, t])

  const catalogOptions = useMemo(
    () =>
      catalogItems.map((it) => ({
        value: it.name,
        itemId: it.id,
        label: (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <span>
              {it.name}
              {it.specification ? (
                <Text type="secondary" style={{ fontSize: 12, marginLeft: 6 }}>
                  {it.specification}
                </Text>
              ) : null}
            </span>
            {it.catalog_guide_price != null && (
              <Text type="secondary" style={{ fontSize: 12, flexShrink: 0 }}>
                {t('employee_pr.guide_price_short', {
                  price: fmtAmount(it.catalog_guide_price, 'CNY'),
                })}
              </Text>
            )}
          </div>
        ),
      })),
    [catalogItems, t],
  )

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        key: Date.now(),
        item_id: null,
        item_name: '',
        specification: '',
        qty: 1,
        uom: category === 'software' ? '年' : '个',
        unit_price: null,
      },
    ])
  }

  const removeLine = (key: number) => {
    setLines((prev) => prev.filter((l) => l.key !== key))
  }

  const updateLine = <K extends keyof EmployeeLine>(key: number, field: K, value: EmployeeLine[K]) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        const next = { ...l, [field]: value }
        if (field === 'item_name') {
          // Typing free-text detaches from catalog item unless exact select fires
          next.item_id = null
          next.isCatalogLocked = false
          next.skipItReview = false
          next.allowAutoPass = false
        }
        return next
      }),
    )
  }

  const handleSelectCatalog = (key: number, itemId: string) => {
    const it = catalogItems.find((c) => c.id === itemId)
    if (!it) return
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              item_id: it.id,
              item_name: it.name,
              specification: it.specification || '',
              uom: it.uom || l.uom,
              unit_price: it.catalog_guide_price != null ? Number(it.catalog_guide_price) : l.unit_price,
              isCatalogLocked: Boolean(it.allow_auto_procurement_pass && it.catalog_guide_price != null),
              skipItReview: Boolean(it.skip_it_review),
              allowAutoPass: Boolean(it.allow_auto_procurement_pass),
            }
          : l,
      ),
    )
  }

  const handleAddressPicked = (addr: DeliveryAddress | null) => {
    form.setFieldsValue({
      delivery_address_id: addr?.id ?? null,
      delivery_contact_name: addr?.contact_name ?? '',
      delivery_contact_phone: addr?.contact_phone ?? '',
      delivery_address: addr?.detail ?? '',
    })
  }

  const detachPickedAddress = () => {
    if (form.getFieldValue('delivery_address_id')) {
      form.setFieldValue('delivery_address_id', null)
    }
  }

  const handleSubmit = async (saveDraftOnly: boolean) => {
    try {
      const validated = await form.validateFields()
      const values = { ...form.getFieldsValue(true), ...validated }
      const validLines = lines.filter((l) => l.item_name.trim())
      if (validLines.length === 0) {
        void message.warning(t('employee_pr.at_least_one_item'))
        return
      }
      setSubmitting(true)
      const itemsPayload: PRItem[] = validLines.map((l, idx) => ({
        line_no: idx + 1,
        item_id: l.item_id,
        item_name: l.item_name.trim(),
        specification: l.specification.trim() || null,
        supplier_id: null,
        qty: l.qty,
        uom: l.uom || '个',
        unit_price: l.unit_price != null ? l.unit_price : null,
      }))

      const expDate = values.expected_delivery_date
        ? dayjs(values.expected_delivery_date).format('YYYY-MM-DD')
        : dayjs().add(14, 'day').format('YYYY-MM-DD')

      let prId: string
      if (mode === 'edit' && existingPR) {
        const updated = await api.updatePR(existingPR.id, {
          title: values.title.trim(),
          business_reason: values.business_reason?.trim() || null,
          request_category: category,
          cost_center_id: values.cost_center_id || null,
          expected_delivery_date: expDate,
          delivery_address: values.delivery_address?.trim() || null,
          delivery_contact_name: values.delivery_contact_name?.trim() || null,
          delivery_contact_phone: values.delivery_contact_phone?.trim() || null,
          delivery_address_id: values.delivery_address_id || null,
          items: itemsPayload,
        })
        prId = updated.id
      } else {
        const created = await api.createPR({
          title: values.title.trim(),
          business_reason: values.business_reason?.trim() || null,
          request_category: category,
          cost_center_id: values.cost_center_id || null,
          currency: 'CNY',
          expected_delivery_date: expDate,
          delivery_address: values.delivery_address?.trim() || null,
          delivery_contact_name: values.delivery_contact_name?.trim() || null,
          delivery_contact_phone: values.delivery_contact_phone?.trim() || null,
          delivery_address_id: values.delivery_address_id || null,
          items: itemsPayload,
        })
        prId = created.id
      }

      if (!saveDraftOnly) {
        await api.submitPR(prId)
        void message.success(t('message.submit_success'))
      } else {
        void message.success(t('message.save_success'))
      }
      navigate(`/purchase-requisitions/${prId}`)
    } catch (e: unknown) {
      if ((e as { errorFields?: unknown })?.errorFields) return
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setSubmitting(false)
    }
  }

  const deliveryParts = [
    watchedDeliveryAddr?.trim(),
    watchedContactName?.trim(),
    watchedContactPhone?.trim(),
  ].filter(Boolean)
  const deliverySummary =
    deliveryParts.length > 0 ? deliveryParts.join(' · ') : t('employee_pr.delivery_unset')

  const toggleDeliveryExpanded = () => {
    const next = !deliveryExpanded
    setDeliveryExpanded(next)
    if (next) setHasOpenedDelivery(true)
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <PageHeader
        title={mode === 'edit' ? t('employee_pr.edit_title') : t('employee_pr.new_title')}
      />

      {mode === 'edit' && existingPR?.status === 'returned' && existingPR.decision_comment && (
        <div
          style={{
            background: token.colorBgContainer,
            border: `1px solid ${token.colorBorderSecondary}`,
            borderLeft: `3px solid ${token.colorError}`,
            borderRadius: token.borderRadius,
            padding: '8px 14px',
            fontSize: 13,
          }}
        >
          <Text strong style={{ color: token.colorError }}>
            {t('journey.returned_banner')}：
          </Text>
          <Text>{existingPR.decision_comment}</Text>
        </div>
      )}

      <Card styles={{ body: { padding: '20px 24px' } }}>
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            title: existingPR?.title || '',
            business_reason: existingPR?.business_reason || '',
            expected_delivery_date: existingPR?.expected_delivery_date
              ? dayjs(existingPR.expected_delivery_date)
              : dayjs().add(14, 'day'),
            cost_center_id: existingPR?.cost_center_id || undefined,
            delivery_address: existingPR?.delivery_address || '',
            delivery_contact_name: existingPR?.delivery_contact_name || '',
            delivery_contact_phone: existingPR?.delivery_contact_phone || '',
            delivery_address_id: existingPR?.delivery_address_id || undefined,
          }}
        >
          {/* Section 1: What to buy */}
          <Row gutter={16} align="middle" style={{ marginBottom: 16 }}>
            <Col xs={24} md={14}>
              <div style={{ marginBottom: 6, fontSize: 13, fontWeight: 500 }}>
                {t('employee_pr.category_label')}
              </div>
              <Segmented<PRRequestCategory>
                value={category}
                onChange={(v) => setCategory(v)}
                options={[
                  { value: 'it_hardware', label: t('employee_pr.cat_it_hardware') },
                  { value: 'software', label: t('employee_pr.cat_software') },
                  { value: 'general', label: t('employee_pr.cat_general') },
                ]}
              />
              {category !== 'general' && (
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                  {t('employee_pr.separate_general_hint')}
                </Text>
              )}
            </Col>
            <Col xs={24} md={10}>
              <Form.Item
                label={t('field.expected_delivery_date')}
                name="expected_delivery_date"
                style={{ marginBottom: 0 }}
              >
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>

          {/* Line Items */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 500 }}>
              {t('pr.section_items')}
            </div>
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              {lines.map((line, idx) => (
                <div
                  key={line.key}
                  style={{
                    border: `1px solid ${token.colorBorderSecondary}`,
                    borderRadius: token.borderRadius,
                    padding: '10px 12px',
                    background: token.colorBgLayout,
                  }}
                >
                  <Row gutter={[8, 8]} align="middle">
                    <Col xs={24} md={10}>
                      <AutoComplete
                        style={{ width: '100%' }}
                        value={line.item_name}
                        options={catalogOptions}
                        filterOption={(input, option) =>
                          String(option?.value ?? '')
                            .toLowerCase()
                            .includes(input.toLowerCase())
                        }
                        onChange={(val) => updateLine(line.key, 'item_name', val)}
                        onSelect={(_val, opt: { itemId?: string }) => {
                          if (opt.itemId) handleSelectCatalog(line.key, opt.itemId)
                        }}
                        placeholder={t('employee_pr.item_placeholder', { index: idx + 1 })}
                      />
                    </Col>
                    <Col xs={8} md={3}>
                      <InputNumber
                        min={1}
                        value={line.qty}
                        onChange={(v) => updateLine(line.key, 'qty', Number(v ?? 1))}
                        style={{ width: '100%' }}
                        placeholder={t('field.qty')}
                      />
                    </Col>
                    <Col xs={8} md={3}>
                      <Select
                        value={line.uom}
                        onChange={(v) => updateLine(line.key, 'uom', v)}
                        style={{ width: '100%' }}
                        options={UOM_OPTIONS.map((u) => ({ value: u, label: u }))}
                      />
                    </Col>
                    <Col xs={8} md={6}>
                      <InputNumber
                        min={0}
                        value={line.unit_price ?? undefined}
                        disabled={line.isCatalogLocked}
                        onChange={(v) =>
                          updateLine(line.key, 'unit_price', v != null ? Number(v) : null)
                        }
                        style={{ width: '100%' }}
                        prefix="¥"
                        placeholder={t('employee_pr.est_price_optional')}
                      />
                    </Col>
                    <Col xs={24} md={2} style={{ textAlign: 'right' }}>
                      <Button
                        type="text"
                        danger
                        size="small"
                        disabled={lines.length <= 1}
                        icon={<DeleteOutlined />}
                        onClick={() => removeLine(line.key)}
                        aria-label={t('button.delete')}
                      />
                    </Col>
                    <Col xs={24}>
                      <Input
                        size="small"
                        value={line.specification}
                        onChange={(e) => updateLine(line.key, 'specification', e.target.value)}
                        placeholder={t('employee_pr.spec_placeholder')}
                      />
                    </Col>
                  </Row>
                </div>
              ))}
              <Button type="dashed" icon={<PlusOutlined />} onClick={addLine} size="small">
                {t('button.add_item')}
              </Button>
            </Space>
          </div>

          <Form.Item
            label={t('field.title')}
            name="title"
            rules={[{ required: true, message: t('common.required') }]}
          >
            <Input
              placeholder={t('placeholder.enter_title')}
              onChange={() => {
                titleEditedByUser.current = true
              }}
            />
          </Form.Item>

          {/* Hairline divider to Section 2 */}
          <div style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, margin: '16px 0' }} />

          {/* Section 2: Purpose & Delivery (no AI polish button!) */}
          <Form.Item label={t('field.business_reason')} name="business_reason">
            <Input.TextArea
              rows={2}
              placeholder={t('employee_pr.reason_placeholder')}
            />
          </Form.Item>

          {/* Collapsed 1-line delivery & ownership bar */}
          <div
            style={{
              border: `1px solid ${token.colorBorderSecondary}`,
              borderRadius: token.borderRadius,
              padding: '10px 12px',
              background: token.colorBgLayout,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <Text style={{ fontSize: 13 }}>
                <Text type="secondary">{t('employee_pr.deliver_to')}：</Text>
                {deliverySummary}
              </Text>
              <Space size={12}>
                {costCenters.length > 1 && (
                  <Form.Item name="cost_center_id" style={{ marginBottom: 0 }}>
                    <Select
                      size="small"
                      allowClear
                      style={{ minWidth: 160 }}
                      placeholder={t('pr.select_cost_center')}
                      options={costCenters.map((c) => ({ value: c.id, label: c.label_zh }))}
                    />
                  </Form.Item>
                )}
                <Button
                  type="link"
                  size="small"
                  htmlType="button"
                  aria-expanded={deliveryExpanded}
                  aria-controls={deliveryPanelId}
                  style={{ padding: 0 }}
                  onClick={toggleDeliveryExpanded}
                >
                  {deliveryExpanded ? t('employee_pr.collapse_delivery') : t('employee_pr.change_delivery')}
                </Button>
              </Space>
            </div>

            <div
              id={deliveryPanelId}
              style={{
                display: deliveryExpanded ? 'block' : 'none',
                marginTop: 12,
              }}
            >
              <Row gutter={12}>
                {hasOpenedDelivery && addresses.length > 0 && (
                  <Col xs={24} md={10}>
                    <Form.Item label={t('field.address_book')} name="delivery_address_id">
                      <DeliveryAddressSelect
                        canMaintainShared={false}
                        onPick={handleAddressPicked}
                      />
                    </Form.Item>
                  </Col>
                )}
                <Col xs={24} sm={12} md={7}>
                  <Form.Item label={t('field.delivery_contact_name')} name="delivery_contact_name">
                    <Input maxLength={64} onChange={detachPickedAddress} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12} md={7}>
                  <Form.Item label={t('field.delivery_contact_phone')} name="delivery_contact_phone">
                    <Input maxLength={32} onChange={detachPickedAddress} />
                  </Form.Item>
                </Col>
                <Col xs={24}>
                  <Form.Item
                    label={t('field.delivery_address')}
                    name="delivery_address"
                    style={{ marginBottom: 0 }}
                  >
                    <Input
                      placeholder={t('pr.delivery_address_placeholder')}
                      onChange={detachPickedAddress}
                    />
                  </Form.Item>
                </Col>
              </Row>
            </div>
          </div>
        </Form>
      </Card>

      <StickyFormBar
        left={
          <Space direction="vertical" size={2}>
            <Space size={8}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t('employee_pr.est_total')}：
              </Text>
              <Text strong style={{ fontSize: 15 }}>
                {totalEstimate > 0 ? fmtAmountNode(totalEstimate, 'CNY') : t('employee_pr.tbd_price')}
              </Text>
            </Space>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {routePreviewText}
            </Text>
          </Space>
        }
      >
        <Button type="text" onClick={() => navigate(-1)}>
          {t('button.cancel')}
        </Button>
        <Button loading={submitting} onClick={() => void handleSubmit(true)}>
          {t('button.save')}
        </Button>
        <Button type="primary" loading={submitting} onClick={() => void handleSubmit(false)}>
          {t('button.submit_for_approval')}
        </Button>
      </StickyFormBar>
    </Space>
  )
}
