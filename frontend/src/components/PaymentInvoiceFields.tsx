import { InboxOutlined } from '@ant-design/icons'
import { Alert, Button, Col, DatePicker, Form, Input, InputNumber, Row, Typography, Upload, message } from 'antd'
import type { FormInstance } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type InvoiceExtractResult } from '@/api'
import { extractError } from '@/api/client'
import { fmtAmount, getCurrencySymbol } from '@/utils/format'
import { CENT, fromUnits, isWholeCents, toUnits } from '@/utils/money'

/** An invoice as the buyer confirmed it. Amounts are decimal strings. */
export interface CapturedInvoice {
  document_id: string
  invoice_number: string
  invoice_date: string
  subtotal: string
  tax_amount: string
  /** Only when the dialog asks for it. */
  qty?: string
}

/**
 * An invoice this dialog already recorded, although the step after it failed. A retry
 * must use it: recording it again is refused as a duplicate number.
 */
export interface FiledInvoice {
  id: string
  invoice: CapturedInvoice
}

export interface InvoiceFormValues {
  invoice_number?: string
  invoice_date?: Dayjs
  subtotal?: string | number | null
  tax_amount?: string | number | null
  total?: string | number | null
  qty?: string | number | null
}

const emptyValues = (): InvoiceFormValues => ({
  invoice_number: '',
  invoice_date: dayjs(),
  subtotal: null,
  tax_amount: null,
  total: null,
  qty: null,
})

const valuesOf = (invoice: CapturedInvoice): InvoiceFormValues => ({
  invoice_number: invoice.invoice_number,
  invoice_date: dayjs(invoice.invoice_date),
  subtotal: invoice.subtotal,
  tax_amount: invoice.tax_amount,
  total: fromUnits(toUnits(invoice.subtotal)! + toUnits(invoice.tax_amount)!),
  qty: invoice.qty ?? null,
})

function readInvoiceNumber(ex: InvoiceExtractResult, fileName: string): string | null {
  const full = fileName.match(/(?<!\d)(\d{20})(?!\d)/)?.[1]
  if (
    full &&
    (!ex.invoice_number || full.startsWith(ex.invoice_number) || ex.invoice_number.length < 20)
  ) {
    return full
  }
  return ex.invoice_number
}

function valuesFromReading(ex: InvoiceExtractResult, fileName: string): InvoiceFormValues {
  const values: InvoiceFormValues = {}
  const number = readInvoiceNumber(ex, fileName)
  if (number) values.invoice_number = number
  if (ex.invoice_date && /^\d{4}-\d{1,2}-\d{1,2}$/.test(ex.invoice_date)) {
    values.invoice_date = dayjs(ex.invoice_date)
  }
  // Only what was read, and only if positive. A missing or zero tax stays empty: the
  // buyer has to say that there is none.
  for (const [field, raw] of [
    ['subtotal', ex.subtotal],
    ['tax_amount', ex.tax_amount],
    ['total', ex.total_amount],
  ] as const) {
    const units = toUnits(raw)
    if (units !== null && units > 0n && isWholeCents(units)) values[field] = fromUnits(units)
  }
  return values
}

/**
 * The invoice part of a payment dialog: the file, what was read from it, and what the
 * buyer typed. A reading only fills fields the buyer has not touched, and only while
 * its file is still the chosen one.
 */
export function useInvoiceCapture(
  form: FormInstance,
  options: {
    fileRequired?: string
    /** What else a dialog takes from a reading. */
    readMore?: (extracted: InvoiceExtractResult) => InvoiceFormValues
  } = {},
) {
  const { t } = useTranslation()
  const optionsRef = useRef(options)
  optionsRef.current = options
  const [file, setFile] = useState<File | null>(null)
  const [reading, setReading] = useState(false)
  const edited = useRef(new Set<string>())
  const readingNo = useRef(0)
  const upload = useRef<Promise<string> | null>(null)

  const stopReading = useCallback(() => {
    readingNo.current += 1
    setReading(false)
  }, [])

  const fillUntouched = useCallback(
    (values: InvoiceFormValues) => {
      const patch = Object.fromEntries(
        Object.entries(values).filter(([field]) => !edited.current.has(field)),
      )
      form.setFieldsValue(patch)
      return Object.keys(patch).length
    },
    [form],
  )

  const removeFile = useCallback(() => {
    stopReading()
    setFile(null)
    upload.current = null
    fillUntouched(emptyValues())
  }, [stopReading, fillUntouched])

  const reset = useCallback(
    (filed?: FiledInvoice | null) => {
      edited.current.clear()
      removeFile()
      if (filed) form.setFieldsValue(valuesOf(filed.invoice))
    },
    [form, removeFile],
  )

  const startUpload = useCallback((selected: File) => {
    const started = api.uploadDocument(selected, 'invoice').then((doc) => doc.id)
    upload.current = started
    return started
  }, [])

  const selectFile = useCallback(
    async (selected: File) => {
      removeFile()
      const no = readingNo.current
      setFile(selected)
      setReading(true)
      try {
        const extracted = await api.extractInvoice(await startUpload(selected))
        if (readingNo.current !== no) return
        const values = {
          ...valuesFromReading(extracted, selected.name),
          ...optionsRef.current.readMore?.(extracted),
        }
        if (fillUntouched(values) > 0) {
          void message.success(t('message.invoice_date_from_ai'))
        }
      } catch {
        // Fallback gracefully to manual entry if OCR is unavailable.
      } finally {
        if (readingNo.current === no) setReading(false)
      }
    },
    [removeFile, startUpload, fillUntouched, t],
  )

  const onValuesChange = useCallback((changed: Record<string, unknown>) => {
    Object.keys(changed).forEach((field) => edited.current.add(field))
  }, [])

  /** The confirmed invoice, or null when the form refuses it (and says why). */
  const collect = useCallback(async (): Promise<CapturedInvoice | null> => {
    if (!file) {
      void message.warning(optionsRef.current.fileRequired ?? t('pay.invoice_file_required'))
      return null
    }
    let values: InvoiceFormValues
    try {
      values = await form.validateFields()
    } catch {
      return null
    }
    // The values are being used now: a late reading must not change what is shown.
    stopReading()
    const pending = upload.current
    const documentId = await (pending ?? startUpload(file)).catch(() => startUpload(file))
    return {
      document_id: documentId,
      invoice_number: values.invoice_number!.trim(),
      invoice_date: values.invoice_date!.format('YYYY-MM-DD'),
      subtotal: fromUnits(toUnits(values.subtotal)!),
      tax_amount: fromUnits(toUnits(values.tax_amount)!),
      ...(values.qty ? { qty: String(values.qty) } : {}),
    }
  }, [file, form, startUpload, stopReading, t])

  return useMemo(
    () => ({ file, reading, reset, stopReading, selectFile, removeFile, onValuesChange, collect }),
    [file, reading, reset, stopReading, selectFile, removeFile, onValuesChange, collect],
  )
}

/** Render inside a Form that passes `capture.onValuesChange` on. */
export function InvoiceFields({
  capture,
  currency,
  filed = null,
  onDiscardFiled,
  busy = false,
}: {
  capture: ReturnType<typeof useInvoiceCapture>
  currency: string
  /** Locks the fields: what is shown is what is recorded. */
  filed?: FiledInvoice | null
  /** Delete the recorded invoice, so another one can be entered. */
  onDiscardFiled?: () => Promise<void>
  /** A payment is on its way with the recorded invoice. */
  busy?: boolean
}) {
  const { t } = useTranslation()
  const [discarding, setDiscarding] = useState(false)
  const locked = filed !== null

  const discard = async () => {
    setDiscarding(true)
    try {
      await onDiscardFiled?.()
      // With the file still chosen, correcting what was typed is enough.
      if (!capture.file) capture.reset()
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setDiscarding(false)
    }
  }

  const amountRule = (allowZero: boolean) => ({
    validator: async (_: unknown, value: unknown) => {
      if (value === null || value === undefined || value === '') return
      const units = toUnits(value as string)
      if (units === null || units < 0n || (units === 0n && !allowZero) || !isWholeCents(units)) {
        throw new Error(t('pay.invoice_amount_invalid'))
      }
    },
  })
  const amountInput = (
    <InputNumber<string>
      stringMode
      min="0"
      precision={2}
      controls={false}
      disabled={locked}
      prefix={getCurrencySymbol(currency)}
      style={{ width: '100%' }}
    />
  )

  return (
    <>
      {filed && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message={t('pay.invoice_already_filed', { number: filed.invoice.invoice_number })}
          description={
            <Button
              size="small"
              danger
              disabled={busy}
              loading={discarding}
              onClick={() => void discard()}
            >
              {t('pay.invoice_discard')}
            </Button>
          }
        />
      )}
      <Form.Item label={t('pay.invoice_file')} required hidden={locked}>
        <Upload
          maxCount={1}
          beforeUpload={(selected) => {
            void capture.selectFile(selected)
            return false
          }}
          onRemove={capture.removeFile}
          // The fields can be hidden and shown again; the chosen file stays chosen.
          fileList={capture.file ? [{ uid: 'invoice', name: capture.file.name }] : []}
          accept="application/pdf,image/*"
        >
          <Typography.Link>
            <InboxOutlined />{' '}
            {capture.reading ? t('message.ai_thinking') : t('pay.invoice_upload')}
          </Typography.Link>
        </Upload>
      </Form.Item>
      <Row gutter={12}>
        <Col xs={24} sm={14}>
          <Form.Item
            name="invoice_number"
            label={t('field.invoice_number')}
            rules={[{ required: true, whitespace: true, message: t('error.required') }]}
          >
            <Input maxLength={64} disabled={locked} />
          </Form.Item>
        </Col>
        <Col xs={24} sm={10}>
          <Form.Item
            name="invoice_date"
            label={t('field.invoice_date')}
            rules={[{ required: true, message: t('error.required') }]}
          >
            <DatePicker style={{ width: '100%' }} disabled={locked} />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={12}>
        <Col xs={24} sm={8}>
          <Form.Item
            name="subtotal"
            label={t('pay.invoice_subtotal')}
            rules={[{ required: true, message: t('error.required') }, amountRule(false)]}
          >
            {amountInput}
          </Form.Item>
        </Col>
        <Col xs={24} sm={8}>
          <Form.Item
            name="tax_amount"
            label={t('pay.invoice_tax')}
            rules={[{ required: true, message: t('pay.invoice_tax_required') }, amountRule(true)]}
          >
            {amountInput}
          </Form.Item>
        </Col>
        <Col xs={24} sm={8}>
          <Form.Item
            name="total"
            label={t('pay.invoice_total')}
            dependencies={['subtotal', 'tax_amount']}
            rules={[
              { required: true, message: t('error.required') },
              amountRule(false),
              ({ getFieldValue }) => ({
                validator: async (_, value) => {
                  const sum = sumOf(getFieldValue('subtotal'), getFieldValue('tax_amount'))
                  const total = toUnits(value)
                  if (sum === null || total === null) return
                  if (sum - total > CENT || total - sum > CENT) {
                    throw new Error(
                      t('pay.invoice_amounts_disagree', { sum: fmtAmount(fromUnits(sum), currency) }),
                    )
                  }
                },
              }),
            ]}
          >
            {amountInput}
          </Form.Item>
        </Col>
      </Row>
      <Form.Item noStyle shouldUpdate>
        {({ getFieldValue }) => {
          const sum = sumOf(getFieldValue('subtotal'), getFieldValue('tax_amount'))
          const total = toUnits(getFieldValue('total'))
          const off = sum !== null && total !== null ? sum - total : 0n
          // A cent off is accepted, but the buyer sees which total is recorded.
          return off === CENT || off === -CENT ? (
            <Alert
              type="warning"
              showIcon
              message={t('pay.invoice_total_rounded', {
                sum: fmtAmount(fromUnits(sum!), currency),
              })}
            />
          ) : (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('pay.invoice_amounts_help')}
            </Typography.Text>
          )
        }}
      </Form.Item>
    </>
  )
}

function sumOf(subtotal: string | null, tax: string | null): bigint | null {
  const [a, b] = [toUnits(subtotal), toUnits(tax)]
  return a === null || b === null ? null : a + b
}
