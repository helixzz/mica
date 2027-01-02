import { Alert, Form, InputNumber, Modal, Radio, Select, Skeleton, Space, Typography, message } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  api,
  type InvoiceExtractResult,
  type InvoiceListRow,
  type PaymentRecord,
  type POItem,
} from '@/api'
import { extractError } from '@/api/client'
import {
  InvoiceFields,
  useInvoiceCapture,
  type CapturedInvoice,
  type FiledInvoice,
} from '@/components/PaymentInvoiceFields'
import { fmtAmount } from '@/utils/format'
import { fromQtyUnits, toUnits, unitPriceFor } from '@/utils/money'

interface Owner {
  supplierId: string
  /** The only line of the order; its invoiced quantity is tracked. */
  poItem: POItem | null
}

interface Props {
  /** The payment that still owes an invoice; null closes the dialog. */
  payment: PaymentRecord | null
  onClose: () => void
  onAttached: () => void
}

async function loadOwner(payment: PaymentRecord): Promise<Owner | null> {
  if (payment.po_id) {
    const po = await api.getPO(payment.po_id)
    return { supplierId: po.supplier_id, poItem: po.items?.length === 1 ? po.items[0] : null }
  }
  if (!payment.contract_id) return null
  return { supplierId: (await api.getContract(payment.contract_id)).supplier_id, poItem: null }
}

/**
 * The quantity on the invoice, if it can only mean one thing: a fully read invoice with
 * one line, for the whole amount, counted in the unit of the order.
 */
function readQty(ex: InvoiceExtractResult, item: POItem): string | null {
  if (ex.lines?.length !== 1 || (ex.pages_total ?? 0) > (ex.pages_read ?? 0)) return null
  const [line] = ex.lines
  const qty = toUnits(line.qty)
  if (qty === null || qty <= 0n) return null
  if (!line.unit || line.unit.trim().toLowerCase() !== item.uom.trim().toLowerCase()) return null
  if (toUnits(line.subtotal) === null || toUnits(line.subtotal) !== toUnits(ex.subtotal)) return null
  return fromQtyUnits(qty)
}

/** Settle a 后票 payment with an invoice that is already recorded, or record it now. */
export function PaymentAttachInvoiceModal({ payment, onClose, onAttached }: Props) {
  const { t } = useTranslation()
  const [form] = Form.useForm()
  const [mode, setMode] = useState<'existing' | 'upload'>('existing')
  const [owner, setOwner] = useState<Owner | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [invoices, setInvoices] = useState<InvoiceListRow[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [filedInvoices, setFiledInvoices] = useState<Record<string, FiledInvoice | null>>({})
  const filed = (payment && filedInvoices[payment.id]) ?? null
  const poItem = owner?.poItem ?? null

  const capture = useInvoiceCapture(form, {
    fileRequired: t('pay.attach_required'),
    readMore: (extracted) => {
      const qty = poItem && readQty(extracted, poItem)
      return qty ? { qty } : {}
    },
  })
  const { reset, stopReading } = capture

  const loadNo = useRef(0)
  const filedRef = useRef(filed)
  filedRef.current = filed
  const load = useCallback(async () => {
    const no = ++loadNo.current
    setOwner(null)
    setLoadError(null)
    setSelectedId(null)
    if (!payment) return
    try {
      const [found, all] = await Promise.all([
        loadOwner(payment),
        api.listInvoices().catch(() => [] as InvoiceListRow[]),
      ])
      if (loadNo.current !== no) return
      if (!found?.supplierId) {
        setLoadError(t('pay.supplier_missing'))
        return
      }
      const usable = all.filter(
        (i) => i.status !== 'cancelled' && i.supplier_id === found.supplierId,
      )
      setInvoices(usable)
      setMode(usable.length > 0 && !filedRef.current ? 'existing' : 'upload')
      setOwner(found)
    } catch (e) {
      if (loadNo.current === no) setLoadError(extractError(e).detail)
    }
  }, [payment, t])

  useEffect(() => {
    void load()
    if (!payment) return
    reset(filedRef.current)
    return stopReading
  }, [payment, load, reset, stopReading])

  // State alone is too late for a double click: validation is asynchronous.
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const exclusively = async (run: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await run()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const rememberFiled = (paymentId: string, next: FiledInvoice | null) =>
    setFiledInvoices((known) => ({ ...known, [paymentId]: next }))

  const fileInvoice = async (target: PaymentRecord, from: Owner, invoice: CapturedInvoice) => {
    const qty = from.poItem ? toUnits(invoice.qty)! : null
    const created = await api.createInvoice({
      supplier_id: from.supplierId,
      contract_id: target.contract_id,
      currency: target.currency,
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      attachment_document_ids: [invoice.document_id],
      lines: [
        from.poItem && qty !== null
          ? {
              line_type: 'product',
              po_item_id: from.poItem.id,
              item_name: from.poItem.item_name,
              qty: fromQtyUnits(qty),
              unit_price: unitPriceFor(toUnits(invoice.subtotal)!, qty),
              tax_amount: invoice.tax_amount,
            }
          : {
              line_type: target.po_id ? 'note' : 'service',
              item_name: t('pay.execution_line'),
              qty: 1,
              unit_price: invoice.subtotal,
              tax_amount: invoice.tax_amount,
            },
      ],
    })
    rememberFiled(target.id, { id: created.invoice.id, invoice })
    return created.invoice.id
  }

  const submit = async () => {
    if (!payment || !owner) return
    try {
      let invoiceId = selectedId
      if (mode === 'upload') {
        const invoice = filed ? null : await capture.collect()
        if (!filed && !invoice) return
        invoiceId = filed ? filed.id : await fileInvoice(payment, owner, invoice!)
      }
      if (!invoiceId) {
        void message.warning(t('feishu.payment.select_existing_invoice'))
        return
      }
      await api.attachPaymentInvoice(payment.id, invoiceId)
      rememberFiled(payment.id, null)
      void message.success(t('pay.invoice_attached'))
      onAttached()
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  const discardFiled = async () => {
    if (!payment || !filed) return
    // It may be attached although the answer never arrived. Then it must stay.
    const current = (await api.listPayments()).find((row) => row.id === payment.id)
    if (!current || current.invoice_id) throw new Error(t('pay.invoice_in_use'))
    await api.deleteInvoice(filed.id)
    rememberFiled(payment.id, null)
  }

  return (
    <Modal
      title={t('pay.attach_invoice')}
      open={payment !== null}
      onCancel={() => {
        if (!busyRef.current) onClose()
      }}
      cancelButtonProps={{ disabled: busy }}
      onOk={() => void exclusively(submit)}
      okButtonProps={{ disabled: owner === null }}
      confirmLoading={busy}
      okText={t('pay.attach_invoice')}
      cancelText={t('button.cancel')}
      width={560}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onValuesChange={capture.onValuesChange}>
        {loadError !== null ? (
          <Alert
            type="error"
            showIcon
            message={t('pay.attach_load_failed')}
            description={loadError}
            action={
              <Typography.Link onClick={() => void load()}>{t('error.retry')}</Typography.Link>
            }
          />
        ) : owner === null ? (
          <Skeleton active />
        ) : (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Typography.Text type="secondary">
              {t('pay.attach_payment_amount', {
                amount: fmtAmount(payment?.amount, payment?.currency),
              })}
            </Typography.Text>
            <Radio.Group
              value={mode}
              disabled={filed !== null}
              onChange={(e) => setMode(e.target.value)}
              optionType="button"
              buttonStyle="solid"
            >
              <Radio.Button value="existing">{t('feishu.payment.attach_mode_existing')}</Radio.Button>
              <Radio.Button value="upload">{t('feishu.payment.attach_mode_upload')}</Radio.Button>
            </Radio.Group>

            {mode === 'existing' ? (
              <Select
                showSearch
                style={{ width: '100%' }}
                optionFilterProp="label"
                placeholder={t('feishu.payment.select_existing_invoice')}
                value={selectedId || undefined}
                onChange={(val) => setSelectedId(val)}
                options={invoices.map((inv) => ({
                  value: inv.id,
                  label: `${inv.invoice_number} (${inv.internal_number}) · ${inv.currency} ${inv.total_amount}`,
                }))}
              />
            ) : (
              <div>
                <InvoiceFields
                  capture={capture}
                  currency={payment?.currency ?? 'CNY'}
                  filed={filed}
                  busy={busy}
                  onDiscardFiled={() => exclusively(discardFiled)}
                />
                {poItem && (
                  <Form.Item
                    name="qty"
                    label={t('pay.invoice_qty', { item: poItem.item_name })}
                    style={{ marginTop: 16, marginBottom: 0 }}
                    extra={t('pay.invoice_qty_help', {
                      ordered: fromQtyUnits(toUnits(poItem.qty) ?? 0n),
                      invoiced: fromQtyUnits(toUnits(poItem.qty_invoiced) ?? 0n),
                      uom: poItem.uom,
                    })}
                    rules={[
                      {
                        validator: async (_, value) => {
                          const qty = toUnits(value)
                          if (qty === null || qty <= 0n) throw new Error(t('pay.invoice_qty_required'))
                        },
                      },
                    ]}
                    required
                  >
                    <InputNumber<string>
                      stringMode
                      min="0"
                      controls={false}
                      disabled={filed !== null}
                      addonAfter={poItem.uom}
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                )}
              </div>
            )}
          </Space>
        )}
      </Form>
    </Modal>
  )
}
