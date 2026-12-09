import { QuestionCircleOutlined } from '@ant-design/icons'
import {
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Switch,
  Tooltip,
  Typography,
  message,
} from 'antd'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  api,
  flattenCategoryTree,
  type ClassificationItem,
  type Contract,
  type Department,
  type ProxyCandidate,
  type Supplier,
} from '@/api'
import { extractError } from '@/api/client'
import { FormSection } from '@/components/ui/FormSection'

const { Text } = Typography

export interface RecurringContractModalProps {
  open: boolean
  onClose: () => void
  onCreated: (contract: Contract) => void
}

export function RecurringContractModal({
  open,
  onClose,
  onCreated,
}: RecurringContractModalProps) {
  const { t } = useTranslation()
  const [form] = Form.useForm()
  const [saving, setSaving] = useState(false)
  const [rulesExpanded, setRulesExpanded] = useState(false)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [companies, setCompanies] = useState<{ id: string; name_zh: string }[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [costCenters, setCostCenters] = useState<{ id: string; label_zh: string }[]>([])
  const [expenseTypes, setExpenseTypes] = useState<{ id: string; label_zh: string }[]>([])
  const [categories, setCategories] = useState<ClassificationItem[]>([])
  const [users, setUsers] = useState<ProxyCandidate[]>([])

  const billingMode = Form.useWatch('billing_mode', form) as 'fixed' | 'usage_based' | undefined

  useEffect(() => {
    if (!open) return
    void api.suppliers().then(setSuppliers).catch(() => {})
    void api.companies().then(setCompanies).catch(() => {})
    void api.departments().then(setDepartments).catch(() => {})
    void api.listCostCenters().then(setCostCenters).catch(() => {})
    void api.listLookupValues('expense_type').then(setExpenseTypes).catch(() => {})
    void api
      .getCategoryTree()
      .then((tree) => setCategories(flattenCategoryTree(tree)))
      .catch(() => {})
    void api.listProxyCandidates().then(setUsers).catch(() => {})
    form.resetFields()
    form.setFieldsValue({
      service_category: 'idc',
      billing_mode: 'fixed',
      billing_cycle: 'monthly',
      billing_day: 10,
      currency: 'CNY',
      exception_approval_mode: 'auto_threshold',
      auto_confirm_fixed: false,
      is_uncapped: false,
      renewal_reminder_days: 60,
      auto_generate_schedules: true,
      effective_date: dayjs().startOf('month'),
      expiry_date: dayjs().startOf('month').add(1, 'year').subtract(1, 'day'),
    })
    setRulesExpanded(false)
  }, [open, form])

  const handleAutoConfirmToggle = (checked: boolean) => {
    if (!checked) {
      form.setFieldValue('auto_confirm_fixed', false)
      return
    }
    // Revert immediately until user explicitly confirms understanding of the mechanism
    form.setFieldValue('auto_confirm_fixed', false)
    Modal.confirm({
      title: t('recurring.auto_confirm_modal_title'),
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.6 }}>
          <p style={{ marginBottom: 8 }}>{t('recurring.auto_confirm_modal_p1')}</p>
          <p style={{ marginBottom: 0 }}>{t('recurring.auto_confirm_modal_p2')}</p>
        </div>
      ),
      okText: t('recurring.auto_confirm_modal_ok'),
      cancelText: t('button.cancel'),
      onOk: () => {
        form.setFieldValue('auto_confirm_fixed', true)
      },
    })
  }

  const handleSave = async () => {
    try {
      const vals = await form.validateFields()
      setSaving(true)
      const created = await api.createContract({
        contract_type: 'recurring_service',
        title: vals.title.trim(),
        contract_number: vals.contract_number?.trim() || null,
        supplier_id: vals.supplier_id,
        company_id: vals.company_id,
        department_id: vals.department_id,
        cost_center_id: vals.cost_center_id,
        expense_type_id: vals.expense_type_id || null,
        procurement_category_id: vals.procurement_category_id || null,
        owner_id: vals.owner_id,
        collaborator_ids: vals.collaborator_ids?.length ? vals.collaborator_ids : null,
        service_category: vals.service_category,
        billing_mode: vals.billing_mode,
        billing_cycle: vals.billing_cycle,
        billing_day: vals.billing_day || 1,
        currency: vals.currency || 'CNY',
        estimated_period_amount: vals.estimated_period_amount ?? 0,
        monthly_budget_cap: vals.monthly_budget_cap ?? null,
        total_amount: vals.total_amount ?? 0,
        mom_increase_pct_threshold: vals.mom_increase_pct_threshold ?? null,
        mom_increase_min_abs_cny: vals.mom_increase_min_abs_cny ?? null,
        exception_approval_mode: vals.exception_approval_mode || 'auto_threshold',
        auto_confirm_fixed: vals.billing_mode === 'fixed' ? Boolean(vals.auto_confirm_fixed) : false,
        is_uncapped: Boolean(vals.is_uncapped),
        renewal_reminder_days: vals.renewal_reminder_days ?? 60,
        signed_date: vals.signed_date ? dayjs(vals.signed_date).format('YYYY-MM-DD') : null,
        effective_date: vals.effective_date ? dayjs(vals.effective_date).format('YYYY-MM-DD') : null,
        expiry_date: vals.expiry_date ? dayjs(vals.expiry_date).format('YYYY-MM-DD') : null,
        notes: vals.notes?.trim() || null,
        auto_generate_schedules: Boolean(vals.auto_generate_schedules),
      })
      void message.success(t('recurring.contract_created'))
      onCreated(created)
      onClose()
    } catch (e: unknown) {
      if ((e as { errorFields?: unknown })?.errorFields) return
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={t('recurring.create_contract_title')}
      width={720}
      onCancel={onClose}
      onOk={() => void handleSave()}
      confirmLoading={saving}
      okText={t('button.save')}
      cancelText={t('button.cancel')}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
        <FormSection index="01" title={t('recurring.sec_basic')}>
          <Row gutter={12}>
            <Col xs={24} md={14}>
              <Form.Item
                label={t('field.title')}
                name="title"
                rules={[{ required: true, message: t('common.required') }]}
              >
                <Input placeholder={t('recurring.title_placeholder')} />
              </Form.Item>
            </Col>
            <Col xs={24} md={10}>
              <Form.Item
                label={t('recurring.service_category')}
                name="service_category"
                rules={[{ required: true }]}
              >
                <Select
                  options={[
                    { value: 'idc', label: t('recurring.cat_idc') },
                    { value: 'network', label: t('recurring.cat_network') },
                    { value: 'cloud', label: t('recurring.cat_cloud') },
                    { value: 'saas', label: t('recurring.cat_saas') },
                    { value: 'other_service', label: t('recurring.cat_other') },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label={t('field.supplier')}
                name="supplier_id"
                rules={[{ required: true, message: t('common.required') }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label={t('pr.company_label')}
                name="company_id"
                rules={[{ required: true, message: t('common.required') }]}
              >
                <Select options={companies.map((c) => ({ value: c.id, label: c.name_zh }))} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                label={t('field.department')}
                name="department_id"
                rules={[{ required: true, message: t('common.required') }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={departments.map((d) => ({ value: d.id, label: d.name_zh }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                label={t('pr.cost_center_label')}
                name="cost_center_id"
                rules={[{ required: true, message: t('common.required') }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={costCenters.map((c) => ({ value: c.id, label: c.label_zh }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                label={t('recurring.owner_label')}
                name="owner_id"
                rules={[{ required: true, message: t('common.required') }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={users.map((u) => ({ value: u.id, label: u.display_name }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={24}>
              <Form.Item label={t('recurring.collaborators_label')} name="collaborator_ids">
                <Select
                  mode="multiple"
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder={t('recurring.collaborators_placeholder')}
                  options={users.map((u) => ({ value: u.id, label: u.display_name }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label={t('pr.expense_type_label')} name="expense_type_id">
                <Select
                  allowClear
                  options={expenseTypes.map((e) => ({ value: e.id, label: e.label_zh }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label={t('pr.category_label')} name="procurement_category_id">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  options={categories.map((c) => ({
                    value: c.id,
                    label: (c.level ?? 1) === 2 ? `  └ ${c.label_zh}` : c.label_zh,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>
        </FormSection>

        <FormSection index="02" title={t('recurring.sec_billing')}>
          <Row gutter={12}>
            <Col xs={24} md={8}>
              <Form.Item
                label={t('recurring.billing_mode')}
                name="billing_mode"
                rules={[{ required: true }]}
              >
                <Select
                  options={[
                    { value: 'fixed', label: t('recurring.mode_fixed') },
                    { value: 'usage_based', label: t('recurring.mode_usage') },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                label={t('recurring.billing_cycle')}
                name="billing_cycle"
                rules={[{ required: true }]}
              >
                <Select
                  options={[
                    { value: 'monthly', label: t('recurring.cycle_monthly') },
                    { value: 'bimonthly', label: t('recurring.cycle_bimonthly') },
                    { value: 'quarterly', label: t('recurring.cycle_quarterly') },
                    { value: 'annual', label: t('recurring.cycle_annual') },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item label={t('recurring.billing_day')} name="billing_day">
                <InputNumber min={1} max={28} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item label={t('field.currency')} name="currency">
                <Select
                  options={['CNY', 'USD', 'HKD', 'EUR', 'GBP', 'JPY'].map((c) => ({
                    value: c,
                    label: c,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                label={
                  billingMode === 'fixed'
                    ? t('recurring.fixed_period_amount')
                    : t('recurring.est_period_amount')
                }
                name="estimated_period_amount"
                rules={[{ required: true, message: t('common.required') }]}
              >
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item label={t('recurring.monthly_budget_cap')} name="monthly_budget_cap">
                <InputNumber
                  min={0}
                  style={{ width: '100%' }}
                  placeholder={t('recurring.cap_optional')}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item label={t('recurring.contract_total_est')} name="total_amount">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item label={t('field.effective_date')} name="effective_date">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item label={t('field.expiry_date')} name="expiry_date">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                label={t('recurring.auto_generate_schedules')}
                name="auto_generate_schedules"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </FormSection>

        <FormSection
          index="03"
          title={t('recurring.sec_rules')}
          collapsible
          open={rulesExpanded}
          onOpenChange={setRulesExpanded}
          summary={
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t('recurring.rules_default_summary')}
            </Text>
          }
        >
          <Row gutter={12}>
            <Col xs={24} md={8}>
              <Form.Item label={t('recurring.exception_mode')} name="exception_approval_mode">
                <Select
                  options={[
                    { value: 'auto_threshold', label: t('recurring.exc_auto') },
                    { value: 'always', label: t('recurring.exc_always') },
                    { value: 'never', label: t('recurring.exc_never') },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item label={t('recurring.mom_pct')} name="mom_increase_pct_threshold">
                <InputNumber min={0} addonAfter="%" style={{ width: '100%' }} placeholder="20" />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item label={t('recurring.mom_abs')} name="mom_increase_min_abs_cny">
                <InputNumber min={0} prefix="¥" style={{ width: '100%' }} placeholder="2000" />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item label={t('recurring.renewal_reminder_days')} name="renewal_reminder_days">
                <InputNumber min={0} max={365} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={8}>
              <Form.Item
                label={t('recurring.is_uncapped')}
                name="is_uncapped"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Col>
            {billingMode === 'fixed' && (
              <Col xs={24} md={8}>
                <Form.Item
                  label={
                    <span>
                      {t('recurring.auto_confirm_fixed')}{' '}
                      <Tooltip title={t('recurring.auto_confirm_tooltip')}>
                        <QuestionCircleOutlined style={{ cursor: 'help' }} />
                      </Tooltip>
                    </span>
                  }
                  name="auto_confirm_fixed"
                  valuePropName="checked"
                >
                  <Switch onChange={handleAutoConfirmToggle} />
                </Form.Item>
              </Col>
            )}
            <Col xs={24}>
              <Form.Item label={t('field.notes')} name="notes" style={{ marginBottom: 0 }}>
                <Input.TextArea rows={2} />
              </Form.Item>
            </Col>
          </Row>
        </FormSection>
      </Form>
    </Modal>
  )
}
