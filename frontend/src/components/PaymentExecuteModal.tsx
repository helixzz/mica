import { Alert, DatePicker, Form, Input, InputNumber, Modal, Radio, Space, Typography, Upload, message } from 'antd'
import { InboxOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type PaymentScheduleItem } from '@/api'
import { extractError } from '@/api/client'
import { fmtAmount } from '@/utils/format'

export type InvoiceTiming = 'prepaid' | 'postpaid'

interface Props {
  open: boolean
  item: PaymentScheduleItem | null
  currency: string
  /** The supplier's usual arrangement; the default the buyer can override. */
  defaultTiming: InvoiceTiming
  onCancel: () => void
  onSubmit: (payload: {
    invoice_timing: InvoiceTiming
    file: File | null
    invoice_number?: string
    invoice_date?: string
    amount?: number
  }) => Promise<void>
}

/**
 * Confirm a payment and settle "invoice first or invoice later" at the same time.
 *
 * 先票 requires the invoice here: the file is uploaded, an invoice record is
 * created from it (so it shows up on the invoice page like any other) and only
 * then does the payment go through. 后票 records the intent and leaves the
 * invoice owed — the deadline comes from the backend.
 */
export function PaymentExecuteModal({
  open,
  item,
  currency,
  defaultTiming,
  onCancel,
  onSubmit,
}: Props) {
  const { t } = useTranslation()
  const [form] = Form.useForm()
  const [timing, setTiming] = useState<InvoiceTiming>(defaultTiming)
  const [file, setFile] = useState<File | null>(null)
  const [extracting, setExtracting] = useState(false)
  // State alone is too late for a double click: validation is asynchronous.
  const submittingRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setTiming(defaultTiming)
    setFile(null)
    setExtracting(false)
    form.setFieldsValue({
      invoice_number: '',
      amount: item ? Number(item.planned_amount) : 0,
      invoice_date: dayjs(),
    })
  }, [open, defaultTiming, item, form])

  const handleSelectInvoiceFile = async (selected: File) => {
    setFile(selected)
    setExtracting(true)
    try {
      const doc = await api.uploadDocument(selected, 'invoice')
      const ex = await api.extractInvoice(doc.id)
      const fn20 = selected.name.match(/(?<!\d)(\d{20})(?!\d)/)?.[1]
      const invNum =
        fn20 && (!ex.invoice_number || fn20.startsWith(ex.invoice_number) || ex.invoice_number.length < 20)
          ? fn20
          : ex.invoice_number
      const patch: Record<string, unknown> = {}
      if (invNum) patch.invoice_number = invNum
      if (ex.total_amount && Number(ex.total_amount) > 0) patch.amount = Number(ex.total_amount)
      if (ex.invoice_date && /^\d{4}-\d{1,2}-\d{1,2}$/.test(ex.invoice_date)) {
        patch.invoice_date = dayjs(ex.invoice_date)
      }
      if (Object.keys(patch).length > 0) {
        form.setFieldsValue(patch)
        void message.success(t('message.invoice_date_from_ai'))
      }
    } catch {
      // Fallback gracefully to manual entry if OCR is unavailable.
    } finally {
      setExtracting(false)
    }
  }

  const submit = async () => {
    if (timing === 'prepaid' && !file) {
      void message.warning(t('pay.invoice_file_required'))
      return
    }
    if (submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    try {
      let values: Record<string, unknown> = {}
      if (timing === 'prepaid') {
        try {
          values = await form.validateFields()
        } catch {
          return // The form shows what is missing.
        }
      }
      // Filing the invoice needs the supplier, which only the parent knows (the
      // schedule may belong to an order or to a contract), so hand the pieces up.
      await onSubmit({
        invoice_timing: timing,
        file: timing === 'prepaid' ? file : null,
        invoice_number: values.invoice_number as string | undefined,
        invoice_date: values.invoice_date
          ? (values.invoice_date as dayjs.Dayjs).format('YYYY-MM-DD')
          : undefined,
        amount: values.amount === undefined ? undefined : Number(values.amount),
      })
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={t('pay.execute_title', { name: item?.label ?? '' })}
      open={open}
      onCancel={onCancel}
      onOk={submit}
      confirmLoading={submitting}
      okText={t('pay.execute_ok')}
      cancelText={t('button.cancel')}
      width={560}
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          {t('pay.execute_amount', {
            amount: fmtAmount(item?.planned_amount ?? 0, currency),
          })}
        </Typography.Text>

        <Form form={form} layout="vertical">
          <Form.Item label={t('pay.invoice_timing')} required>
            <Radio.Group
              value={timing}
              onChange={(event) => setTiming(event.target.value as InvoiceTiming)}
            >
              <Radio.Button value="prepaid">{t('pay.timing_prepaid')}</Radio.Button>
              <Radio.Button value="postpaid">{t('pay.timing_postpaid')}</Radio.Button>
            </Radio.Group>
          </Form.Item>

          {timing === 'prepaid' ? (
            <>
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message={t('pay.prepaid_help')}
              />
              <Form.Item label={t('pay.invoice_file')} required>
                <Upload
                  maxCount={1}
                  beforeUpload={(selected) => {
                    void handleSelectInvoiceFile(selected)
                    return false
                  }}
                  onRemove={() => setFile(null)}
                  accept="application/pdf,image/*"
                >
                  <Typography.Link>
                    <InboxOutlined />{' '}
                    {extracting ? t('message.ai_thinking') : t('pay.invoice_upload')}
                  </Typography.Link>
                </Upload>
              </Form.Item>
              <Form.Item
                name="invoice_number"
                label={t('field.invoice_number')}
                rules={[{ required: true, message: t('error.required') }]}
              >
                <Input />
              </Form.Item>
              <Space size="middle" style={{ display: 'flex' }}>
                <Form.Item
                  name="amount"
                  label={t('field.invoice_amount')}
                  rules={[{ required: true, message: t('error.required') }]}
                  style={{ flex: 1 }}
                >
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
                <Form.Item
                  name="invoice_date"
                  label={t('field.invoice_date')}
                  rules={[{ required: true, message: t('error.required') }]}
                  style={{ flex: 1 }}
                >
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              </Space>
            </>
          ) : (
            <Alert type="warning" showIcon message={t('pay.postpaid_help')} />
          )}
        </Form>
      </Space>
    </Modal>
  )
}
