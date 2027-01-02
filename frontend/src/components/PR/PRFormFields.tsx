import { CheckCircleOutlined, QuestionCircleOutlined } from '@ant-design/icons'
import { Col, DatePicker, Form, Input, Row, Select, Tag, Typography, type FormInstance } from 'antd'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  type ApprovalPreviewCandidate,
  type ClassificationItem,
  type DeliveryAddress,
  type Department,
  type ProxyCandidate,
} from '@/api'
import { AIStreamButton } from '@/components/AIStreamButton'
import { DeliveryAddressSelect } from '@/components/DeliveryAddress'
import { FormSection } from '@/components/ui/FormSection'
import { MarqueeOption } from '@/components/ui/MarqueeOption'

export const CURRENCY_OPTIONS = [
  { value: 'CNY', label: 'CNY ¥' },
  { value: 'USD', label: 'USD $' },
  { value: 'EUR', label: 'EUR €' },
  { value: 'GBP', label: 'GBP £' },
  { value: 'JPY', label: 'JPY ¥' },
  { value: 'KRW', label: 'KRW ₩' },
  { value: 'HKD', label: 'HKD HK$' },
  { value: 'TWD', label: 'TWD NT$' },
]

export interface PRFormFieldsProps {
  form: FormInstance
  canProxy: boolean
  canMaintainShared: boolean
  isProxying: boolean
  proxyCandidates: ProxyCandidate[]
  companies: { id: string; name_zh: string }[]
  costCenters: { id: string; label_zh: string }[]
  expenseTypes: { id: string; label_zh: string }[]
  procCategories: ClassificationItem[]
  filteredDepartments: Department[]
  firstStageCandidates: ApprovalPreviewCandidate[]
  aiPolishAvailable: boolean
  preferredInvalid?: boolean
  onAddressPicked: (address: DeliveryAddress | null) => void
  onAddressDetached: () => void
  onUserChange?: () => void
}

function fieldTooltip(title: string) {
  return {
    title,
    icon: <QuestionCircleOutlined />,
    mouseEnterDelay: 0.12,
    mouseLeaveDelay: 0.08,
  }
}

export function PRFormFields({
  form,
  canProxy,
  canMaintainShared,
  isProxying,
  proxyCandidates,
  companies,
  costCenters,
  expenseTypes,
  procCategories,
  filteredDepartments,
  firstStageCandidates,
  aiPolishAvailable,
  preferredInvalid = false,
  onAddressPicked,
  onAddressDetached,
  onUserChange,
}: PRFormFieldsProps) {
  const { t } = useTranslation()
  const [addressFlashKey, setAddressFlashKey] = useState(0)
  const [routingOpen, setRoutingOpen] = useState(false)
  const [reasonBeforeAi, setReasonBeforeAi] = useState<string | null>(null)

  const watchedReason = (Form.useWatch('business_reason', form) as string | undefined) || ''
  const watchedDeptId = Form.useWatch('department_id', form) as string | undefined
  const watchedPrefId = Form.useWatch('preferred_first_approver_id', form) as string | undefined

  useEffect(() => {
    if (isProxying || watchedDeptId || watchedPrefId || preferredInvalid) {
      setRoutingOpen(true)
    }
  }, [isProxying, watchedDeptId, watchedPrefId, preferredInvalid])

  const handlePickAddress = (address: DeliveryAddress | null) => {
    onAddressPicked(address)
    if (address) {
      setAddressFlashKey((k) => k + 1)
    }
    onUserChange?.()
  }

  const routingSummary = (() => {
    const parts: string[] = []
    if (watchedDeptId) {
      const dept = filteredDepartments.find((d) => d.id === watchedDeptId)
      if (dept) parts.push(dept.name_zh)
    }
    if (watchedPrefId) {
      const cand = firstStageCandidates.find((c) => c.user_id === watchedPrefId)
      if (cand) parts.push(cand.display_name)
    }
    return (
      <Tag style={{ marginInlineEnd: 0 }}>
        {parts.length > 0 ? parts.join(' · ') : t('pr.routing_default_summary')}
      </Tag>
    )
  })()

  return (
    <>
      <FormSection index="01" title={t('pr.section_basic')}>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item
              label={t('field.title')}
              name="title"
              tooltip={fieldTooltip(t('pr.title_help'))}
              rules={[{ required: true, message: t('common.required') }]}
            >
              <Input placeholder={t('placeholder.enter_title')} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12} md={6}>
            <Form.Item
              label={t('field.expected_delivery_date')}
              name="expected_delivery_date"
              tooltip={fieldTooltip(t('pr.expected_delivery_tooltip'))}
              rules={[{ required: true, message: t('common.required') }]}
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12} md={6}>
            <Form.Item
              label={t('field.required_date')}
              name="required_date"
              tooltip={fieldTooltip(t('pr.required_date_tooltip'))}
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col xs={24} sm={12} md={6}>
            <Form.Item label={t('field.currency')} name="currency">
              <Select options={CURRENCY_OPTIONS} />
            </Form.Item>
          </Col>
          {canProxy && (
            <Col xs={24} sm={12} md={18}>
              <Form.Item
                label={t('pr.requester_label')}
                name="requester_id"
                tooltip={fieldTooltip(t('pr.requester_help'))}
                rules={[{ required: true, message: t('validation.select_requester') }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder={t('pr.select_requester')}
                  popupMatchSelectWidth={false}
                  optionRender={(option) => <MarqueeOption>{option.label}</MarqueeOption>}
                  options={proxyCandidates.map((u) => ({
                    value: u.id,
                    label: `${u.display_name} (${u.email})`,
                  }))}
                />
              </Form.Item>
            </Col>
          )}
        </Row>
      </FormSection>

      <FormSection index="02" title={t('pr.section_accounting')}>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item
              label={t('pr.company_label')}
              name="company_id"
              tooltip={fieldTooltip(t('pr.company_help'))}
              rules={[{ required: true, message: t('validation.select_company') }]}
            >
              <Select
                placeholder={t('pr.select_company')}
                options={companies.map((c) => ({ value: c.id, label: c.name_zh }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              label={t('pr.cost_center_label')}
              name="cost_center_id"
              tooltip={fieldTooltip(t('pr.cost_center_help'))}
              rules={[{ required: true, message: t('validation.select_cost_center') }]}
            >
              <Select
                placeholder={t('pr.select_cost_center')}
                options={costCenters.map((c) => ({ value: c.id, label: c.label_zh }))}
              />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item
              label={t('pr.expense_type_label')}
              name="expense_type_id"
              tooltip={fieldTooltip(t('pr.expense_type_help'))}
              rules={[{ required: true, message: t('validation.select_expense_type') }]}
            >
              <Select
                placeholder="CapEx / OpEx"
                options={expenseTypes.map((e) => ({ value: e.id, label: e.label_zh }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              label={t('pr.category_label')}
              name="procurement_category_id"
              tooltip={fieldTooltip(t('pr.category_help'))}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder={t('pr.select_category')}
                options={procCategories.map((c) => ({
                  value: c.id,
                  label: (c.level ?? 1) === 2 ? `  └ ${c.label_zh}` : c.label_zh,
                }))}
              />
            </Form.Item>
          </Col>
        </Row>
      </FormSection>

      <FormSection index="03" title={t('pr.section_delivery')}>
        <Row gutter={16}>
          <Col xs={24} md={10}>
            <Form.Item label={t('field.address_book')} name="delivery_address_id">
              <DeliveryAddressSelect
                canMaintainShared={canMaintainShared}
                onPick={handlePickAddress}
              />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12} md={7} key={`cname-${addressFlashKey}`}>
            <Form.Item
              label={t('field.delivery_contact_name')}
              name="delivery_contact_name"
              className={addressFlashKey > 0 ? 'mica-field-flash' : undefined}
            >
              <Input
                maxLength={64}
                placeholder={t('address.contact_name_placeholder')}
                onChange={onAddressDetached}
              />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12} md={7} key={`cphone-${addressFlashKey}`}>
            <Form.Item
              label={t('field.delivery_contact_phone')}
              name="delivery_contact_phone"
              className={addressFlashKey > 0 ? 'mica-field-flash' : undefined}
            >
              <Input
                maxLength={32}
                placeholder={t('address.contact_phone_placeholder')}
                onChange={onAddressDetached}
              />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={24} key={`caddr-${addressFlashKey}`}>
            <Form.Item
              label={t('field.delivery_address')}
              name="delivery_address"
              className={addressFlashKey > 0 ? 'mica-field-flash' : undefined}
            >
              <Input
                placeholder={t('pr.delivery_address_placeholder')}
                onChange={onAddressDetached}
              />
            </Form.Item>
          </Col>
        </Row>
      </FormSection>

      <FormSection
        index="04"
        title={t('pr.section_approval_routing')}
        collapsible
        open={routingOpen}
        onOpenChange={setRoutingOpen}
        summary={routingSummary}
      >
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item
              label={t('pr.acting_department_label')}
              name="department_id"
              tooltip={fieldTooltip(t('pr.acting_department_help'))}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder={t('pr.select_acting_department')}
                popupMatchSelectWidth={false}
                optionRender={(option) => <MarqueeOption>{option.label}</MarqueeOption>}
                options={filteredDepartments.map((d) => ({
                  value: d.id,
                  label: `${d.name_zh}${d.code ? ` (${d.code})` : ''}`,
                }))}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              label={t('pr.preferred_approver_label')}
              name="preferred_first_approver_id"
              tooltip={fieldTooltip(t('pr.preferred_approver_help'))}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder={t('pr.preferred_approver_auto')}
                popupMatchSelectWidth={false}
                optionRender={(option) => <MarqueeOption>{option.label}</MarqueeOption>}
                options={firstStageCandidates.map((c) => ({
                  value: c.user_id,
                  label: c.via_delegation_from
                    ? `${c.display_name} · ${t('approval_preview.via_delegation')}`
                    : c.display_name,
                }))}
              />
            </Form.Item>
          </Col>
        </Row>
      </FormSection>

      <FormSection
        index="05"
        title={t('field.business_reason')}
        extra={
          <AIStreamButton
            size="small"
            feature="pr_description_polish"
            body={{ draft: watchedReason }}
            onStart={() => {
              setReasonBeforeAi(watchedReason)
              form.setFieldValue('business_reason', '')
            }}
            onChunk={(chunk) => {
              const current = (form.getFieldValue('business_reason') as string) || ''
              form.setFieldValue('business_reason', current + chunk)
              onUserChange?.()
            }}
            canUndo={reasonBeforeAi !== null}
            onUndo={() => {
              if (reasonBeforeAi !== null) {
                form.setFieldValue('business_reason', reasonBeforeAi)
                setReasonBeforeAi(null)
                onUserChange?.()
              }
            }}
            disabled={!watchedReason.trim()}
            disabledHint={t('pr.ai_polish_disabled_hint')}
            available={aiPolishAvailable}
            label={t('button.ai_polish')}
          />
        }
      >
        <Form.Item name="business_reason" style={{ marginBottom: 0 }}>
          <Input.TextArea
            autoSize={{ minRows: 3, maxRows: 8 }}
            aria-label={t('field.business_reason')}
            placeholder={t('pr.business_reason_help')}
          />
        </Form.Item>
        {reasonBeforeAi !== null && (
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
            <CheckCircleOutlined style={{ color: 'var(--color-state-success-500)' }} />
            {t('pr.ai_polish_done_hint')}
          </Typography.Text>
        )}
      </FormSection>
    </>
  )
}
