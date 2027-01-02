import { Alert, Form, Modal, Radio, Space, Typography, message } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { PaymentScheduleItem } from '@/api'
import { extractError } from '@/api/client'
import {
  InvoiceFields,
  useInvoiceCapture,
  type CapturedInvoice,
  type FiledInvoice,
} from '@/components/PaymentInvoiceFields'
import { fmtAmount } from '@/utils/format'

export type InvoiceTiming = 'prepaid' | 'postpaid'

interface Props {
  open: boolean
  item: PaymentScheduleItem | null
  currency: string
  /** The supplier's usual arrangement; the default the buyer can override. */
  defaultTiming: InvoiceTiming
  /** Recorded by an earlier attempt to pay this instalment; the retry uses it. */
  filed?: FiledInvoice | null
  onDiscardFiled?: () => Promise<void>
  onCancel: () => void
  /** `invoice` is set when the timing is prepaid, unless it is `filed` already. */
  onSubmit: (payload: {
    invoice_timing: InvoiceTiming
    invoice: CapturedInvoice | null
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
  filed = null,
  onDiscardFiled,
  onCancel,
  onSubmit,
}: Props) {
  const { t } = useTranslation()
  const [form] = Form.useForm()
  const [timing, setTiming] = useState<InvoiceTiming>(defaultTiming)
  const capture = useInvoiceCapture(form)
  const { reset, stopReading } = capture
  // State alone is too late for a double click: validation is asynchronous.
  const submittingRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)

  // Filing happens while the dialog is open and must not reset it.
  const filedRef = useRef(filed)
  filedRef.current = filed
  useEffect(() => {
    if (!open) return
    setTiming(filedRef.current ? 'prepaid' : defaultTiming)
    reset(filedRef.current)
    // A reading that is still on its way belongs to this instalment, not to the next.
    return stopReading
  }, [open, defaultTiming, item, reset, stopReading])

  // One thing at a time: deleting the recorded invoice while it is being paid, or the
  // other way round, would leave a payment without its invoice.
  const exclusively = async (run: () => Promise<void>) => {
    if (submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    try {
      await run()
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const submit = async () => {
    try {
      const needsInvoice = timing === 'prepaid' && !filed
      const invoice = needsInvoice ? await capture.collect() : null
      if (needsInvoice && !invoice) return
      // Filing the invoice needs the supplier, which only the parent knows (the
      // schedule may belong to an order or to a contract), so hand the pieces up.
      await onSubmit({ invoice_timing: timing, invoice })
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  return (
    <Modal
      title={t('pay.execute_title', { name: item?.label ?? '' })}
      open={open}
      // Closing would not stop the payment, and its answer would close the next dialog.
      onCancel={() => {
        if (!submittingRef.current) onCancel()
      }}
      cancelButtonProps={{ disabled: submitting }}
      onOk={() => void exclusively(submit)}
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

        <Form form={form} layout="vertical" onValuesChange={capture.onValuesChange}>
          <Form.Item label={t('pay.invoice_timing')} required>
            <Radio.Group
              value={timing}
              disabled={filed !== null}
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
              <InvoiceFields
                capture={capture}
                currency={currency}
                filed={filed}
                busy={submitting}
                onDiscardFiled={() => exclusively(async () => onDiscardFiled?.())}
              />
            </>
          ) : (
            <Alert type="warning" showIcon message={t('pay.postpaid_help')} />
          )}
        </Form>
      </Space>
    </Modal>
  )
}
