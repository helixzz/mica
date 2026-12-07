import { QuestionCircleOutlined, ReloadOutlined } from '@ant-design/icons'
import { Button, Col, DatePicker, Form, Input, InputNumber, Modal, Row, Space, message } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type Contract } from '@/api'
import { getCurrencySymbol } from '@/utils/format'
import { extractError } from '@/api/client'
import { micaRequiredMark } from '@/components/ui'

type Mode = 'create' | 'edit'

export interface ContractFormValues {
  contract_number?: string | null
  title: string
  total_amount: number
  signed_date?: Dayjs | null
  effective_date?: Dayjs | null
  expiry_date?: Dayjs | null
  notes?: string | null
  change_reason?: string | null
  change_summary?: string | null
}

interface ContractFormModalProps {
  open: boolean
  mode: Mode
  contract?: Contract | null
  poId?: string
  initialValues?: Record<string, unknown>
  onClose: () => void
  onSaved: (contract: Contract) => void
}

function _buildNotes(iv: Record<string, unknown>): string {
  const parts: string[] = []
  const desc = iv.description as string | undefined
  const supplier = iv.supplier_name as string | undefined
  const contact = iv.supplier_contact as string | undefined
  const phone = iv.supplier_phone as string | undefined
  const payment = iv.payment_terms as string | undefined
  const delivery = iv.delivery_terms as string | undefined
  const items = iv.items_text as string | undefined
  const existingNotes = iv.notes as string | undefined

  if (desc) parts.push(desc)
  if (supplier && contact) parts.push(`联系人：${contact}${phone ? ` / ${phone}` : ''}`)
  if (payment) parts.push(`付款条件：${payment}`)
  if (delivery) parts.push(`交付条件：${delivery}`)
  if (items) parts.push(`采购明细：\n${items}`)
  if (existingNotes) parts.push(existingNotes)
  return parts.join('\n\n') || ''
}

export function ContractFormModal({
  open,
  mode,
  contract,
  poId,
  initialValues,
  onClose,
  onSaved,
}: ContractFormModalProps) {
  const { t } = useTranslation()
  const [form] = Form.useForm<ContractFormValues>()
  const [suggesting, setSuggesting] = useState(false)
  // The amount field used to hardcode ¥, so a HKD contract was typed as if it were
  // RMB and then displayed as HK$ once saved. Take the currency from the thing
  // being created: the contract when editing, its order otherwise.
  const [currency, setCurrency] = useState<string>(contract?.currency ?? 'CNY')

  useEffect(() => {
    if (contract?.currency) {
      setCurrency(contract.currency)
      return
    }
    if (!poId) return
    let cancelled = false
    api
      .getPO(poId)
      .then((po) => {
        if (!cancelled) setCurrency(po.currency || 'CNY')
      })
      .catch(() => {
        /* the symbol is only a hint; CNY is a harmless fallback */
      })
    return () => {
      cancelled = true
    }
  }, [contract?.currency, poId])

  const fetchSuggestion = async () => {
    setSuggesting(true)
    try {
      const { suggested_number } = await api.suggestContractNumber()
      form.setFieldsValue({ contract_number: suggested_number })
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setSuggesting(false)
    }
  }

  useEffect(() => {
    if (!open) return
    if (mode === 'edit' && contract) {
      form.setFieldsValue({
        contract_number: contract.contract_number,
        title: contract.title,
        total_amount: Number(contract.total_amount),
        signed_date: contract.signed_date ? dayjs(contract.signed_date) : null,
        effective_date: contract.effective_date ? dayjs(contract.effective_date) : null,
        expiry_date: contract.expiry_date ? dayjs(contract.expiry_date) : null,
        notes: contract.notes,
        change_reason: null,
        change_summary: null,
      })
    } else {
      form.resetFields()
      if (initialValues && Object.keys(initialValues).length > 0) {
        form.setFieldsValue({
          contract_number: ((initialValues.contract_number as string) || undefined) ?? undefined,
          title: ((initialValues.title as string) || undefined) ?? undefined,
          total_amount: initialValues.total_amount ? Number(initialValues.total_amount) : undefined,
          notes: _buildNotes(initialValues),
          change_reason: null,
          change_summary: null,
        })
        if (!initialValues.contract_number) {
          void fetchSuggestion()
        }
      } else {
        void fetchSuggestion()
      }
    }
    }, [open, mode, contract, form, initialValues])

  const handleOk = async () => {
    const values = await form.validateFields()
    const basePayload = {
      title: values.title,
      total_amount: values.total_amount,
      signed_date: values.signed_date ? values.signed_date.format('YYYY-MM-DD') : null,
      effective_date: values.effective_date ? values.effective_date.format('YYYY-MM-DD') : null,
      expiry_date: values.expiry_date ? values.expiry_date.format('YYYY-MM-DD') : null,
      notes: values.notes ?? null,
    }
    try {
      let saved: Contract
      if (mode === 'create') {
        if (!poId) throw new Error('poId is required for create')
        saved = await api.createContract({
          po_id: poId,
          ...basePayload,
          contract_number: values.contract_number?.trim() || null,
        })
      } else {
        if (!contract) throw new Error('contract is required for edit')
        saved = await api.updateContract(contract.id, {
          ...basePayload,
          change_reason: values.change_reason ?? null,
          change_summary: values.change_summary ?? null,
        })
      }
      void message.success(
        mode === 'create' ? t('contract.created_ok') : t('contract.updated_ok'),
      )
      onSaved(saved)
      onClose()
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  return (
    <Modal
      title={mode === 'create' ? t('contract.create_title') : t('contract.edit_title')}
      open={open}
      onOk={handleOk}
      onCancel={onClose}
      okText={t('button.save')}
      cancelText={t('button.cancel')}
      width={640}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" preserve={false} requiredMark={micaRequiredMark}>
        {mode === 'create' && (
          <Form.Item
            name="contract_number"
            label={t('contract.contract_number_field')}
            tooltip={{ title: t('contract.contract_number_help'), icon: <QuestionCircleOutlined /> }}
            rules={[{ required: true, message: t('validation.required') }]}
          >
            <Input
              className="mono-id"
              addonAfter={
                <Space size={4}>
                  <Button
                    type="link"
                    size="small"
                    icon={<ReloadOutlined spin={suggesting} />}
                    onClick={fetchSuggestion}
                    style={{ padding: 0, height: 22 }}
                  >
                    {t('contract.contract_number_regenerate')}
                  </Button>
                </Space>
              }
            />
          </Form.Item>
        )}
        <Form.Item
          name="title"
          label={t('field.title')}
          rules={[{ required: true, message: t('validation.required') }]}
        >
          <Input />
        </Form.Item>
        <Form.Item
          name="total_amount"
          label={t('field.total_amount')}
          rules={[{ required: true, message: t('validation.required') }]}
        >
          <InputNumber
            style={{ width: '100%' }}
            min={0}
            precision={2}
            prefix={getCurrencySymbol(currency)}
          />
        </Form.Item>
        <Row gutter={12}>
          <Col xs={24} sm={8}>
            <Form.Item name="signed_date" label={t('field.signed_date')}>
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item name="effective_date" label={t('field.effective_date')}>
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item name="expiry_date" label={t('field.expiry_date')}>
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="notes" label={t('field.notes')}>
          <Input.TextArea rows={2} />
        </Form.Item>
        {mode === 'edit' && (
          <>
            <Form.Item name="change_summary" label={t('contract.change_summary')}>
              <Input.TextArea rows={2} placeholder={t('contract.change_summary_placeholder')} />
            </Form.Item>
            <Form.Item name="change_reason" label={t('contract.change_reason')}>
              <Input.TextArea rows={2} placeholder={t('contract.change_reason_placeholder')} />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  )
}
