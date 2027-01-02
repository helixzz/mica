import { DatePicker, Form, Input, InputNumber, Modal, Switch, Typography, message } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type Contract } from '@/api'
import { extractError } from '@/api/client'

/** The cap may be emptied. What no longer happens without it is said before saving. */
function CapItem({ contract }: { contract: Contract }) {
  const { t } = useTranslation()
  const cap = Form.useWatch<number | null | undefined>('monthly_budget_cap')
  const isRemoved = Number(contract.monthly_budget_cap) > 0 && !cap
  return (
    <Form.Item
      label={t('recurring.monthly_budget_cap')}
      name="monthly_budget_cap"
      extra={
        isRemoved && (
          <Typography.Text type="warning">
            {t(
              contract.auto_confirm_fixed
                ? 'recurring.cap_removed_auto_confirm_off'
                : 'recurring.cap_removed',
            )}
          </Typography.Text>
        )
      }
    >
      <InputNumber min={0} style={{ width: '100%' }} />
    </Form.Item>
  )
}

export function AmendRecurringModal({
  open,
  contract,
  onClose,
  onSuccess,
}: {
  open: boolean
  contract: Contract
  onClose: () => void
  onSuccess: (updated: Contract) => void
}) {
  const { t } = useTranslation()
  const [form] = Form.useForm()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    form.setFieldsValue({
      effective_period: dayjs().format('YYYY-MM'),
      estimated_period_amount: contract.estimated_period_amount
        ? Number(contract.estimated_period_amount)
        : undefined,
      monthly_budget_cap: contract.monthly_budget_cap
        ? Number(contract.monthly_budget_cap)
        : undefined,
      update_unconfirmed_schedules: true,
      change_reason: '',
    })
  }, [open, contract, form])

  const submit = async () => {
    try {
      const vals = await form.validateFields()
      setSaving(true)
      const updated = await api.amendRecurringContract(contract.id, {
        effective_period: vals.effective_period.trim(),
        estimated_period_amount: vals.estimated_period_amount ?? null,
        monthly_budget_cap: vals.monthly_budget_cap ?? null,
        update_unconfirmed_schedules: Boolean(vals.update_unconfirmed_schedules),
        change_reason: vals.change_reason.trim(),
      })
      void message.success(t('recurring.amended_success'))
      onSuccess(updated)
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
      title={t('recurring.amend_title')}
      width={480}
      onCancel={onClose}
      onOk={() => void submit()}
      confirmLoading={saving}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
        <Form.Item
          label={t('recurring.amend_effective_period')}
          name="effective_period"
          rules={[{ required: true, message: t('common.required') }]}
        >
          <Input placeholder="2026-06" />
        </Form.Item>
        <Form.Item
          label={t('recurring.est_period_amount')}
          name="estimated_period_amount"
          rules={[
            {
              required: contract.estimated_period_amount != null,
              message: t('recurring.est_period_amount_required'),
            },
          ]}
        >
          <InputNumber min={0} style={{ width: '100%' }} />
        </Form.Item>
        <CapItem contract={contract} />
        <Form.Item
          label={t('recurring.amend_sync_schedules')}
          name="update_unconfirmed_schedules"
          valuePropName="checked"
        >
          <Switch />
        </Form.Item>
        <Form.Item
          label={t('recurring.amend_reason')}
          name="change_reason"
          rules={[{ required: true, message: t('common.required') }]}
        >
          <Input.TextArea rows={2} placeholder={t('recurring.amend_reason_placeholder')} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

export function RenewContractModal({
  open,
  contract,
  onClose,
  onRenewed,
}: {
  open: boolean
  contract: Contract
  onClose: () => void
  onRenewed: (created: Contract) => void
}) {
  const { t } = useTranslation()
  const [form] = Form.useForm()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    const nextStart = contract.expiry_date ? dayjs(contract.expiry_date).add(1, 'day') : dayjs()
    const nextEnd = nextStart.add(1, 'year').subtract(1, 'day')
    form.setFieldsValue({
      title: contract.title,
      effective_date: nextStart,
      expiry_date: nextEnd,
      estimated_period_amount: contract.estimated_period_amount
        ? Number(contract.estimated_period_amount)
        : undefined,
      monthly_budget_cap: contract.monthly_budget_cap
        ? Number(contract.monthly_budget_cap)
        : undefined,
      auto_generate_schedules: true,
    })
  }, [open, contract, form])

  const submit = async () => {
    try {
      const vals = await form.validateFields()
      setSaving(true)
      const created = await api.renewRecurringContract(contract.id, {
        title: vals.title?.trim() || null,
        effective_date: vals.effective_date ? dayjs(vals.effective_date).format('YYYY-MM-DD') : null,
        expiry_date: vals.expiry_date ? dayjs(vals.expiry_date).format('YYYY-MM-DD') : null,
        estimated_period_amount: vals.estimated_period_amount ?? null,
        monthly_budget_cap: vals.monthly_budget_cap ?? null,
        auto_generate_schedules: Boolean(vals.auto_generate_schedules),
      })
      void message.success(t('recurring.renewed_success'))
      onRenewed(created)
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
      title={t('recurring.renew_title')}
      width={480}
      onCancel={onClose}
      onOk={() => void submit()}
      confirmLoading={saving}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
        <Form.Item label={t('field.title')} name="title" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item
          label={t('field.effective_date')}
          name="effective_date"
          rules={[{ required: true, message: t('common.required') }]}
        >
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          label={t('field.expiry_date')}
          name="expiry_date"
          rules={[{ required: true, message: t('common.required') }]}
        >
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          label={t('recurring.est_period_amount')}
          name="estimated_period_amount"
          rules={[
            {
              required: contract.estimated_period_amount != null,
              message: t('recurring.est_period_amount_required'),
            },
          ]}
        >
          <InputNumber min={0} style={{ width: '100%' }} />
        </Form.Item>
        <CapItem contract={contract} />
        <Form.Item
          label={t('recurring.auto_generate_schedules')}
          name="auto_generate_schedules"
          valuePropName="checked"
        >
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  )
}
