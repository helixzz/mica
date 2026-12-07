import { DownloadOutlined, PlusOutlined } from '@ant-design/icons'
import { Button, DatePicker, Input, InputNumber, Modal, Select, Space, Table, Typography, message } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type DeliveryPlan, type PurchaseOrder, type PurchaseOrderListItem, type Shipment } from '@/api'
import { useAuth } from '@/auth/useAuth'
import { ExportDrawer, canExport } from '@/components/Export'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { useTablePagination } from '@/hooks/useTablePagination'
import { ShipmentActions } from '@/components/ShipmentActions'
import { fmtAmount, fmtQtyNode } from '@/utils/format'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'

export function ShipmentsPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const isRequester = user?.role === 'requester'
  const [rows, setRows] = useState<Shipment[]>([])
  const [loading, setLoading] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const { pagination } = useTablePagination()

  const canExportData = canExport(user?.role)

  const [createOpen, setCreateOpen] = useState(false)
  const [poList, setPoList] = useState<PurchaseOrderListItem[]>([])
  const [selectedPO, setSelectedPO] = useState<PurchaseOrder | null>(null)
  const [createLines, setCreateLines] = useState<{ po_item_id: string; qty_shipped: number }[]>([])
  const [createCarrier, setCreateCarrier] = useState('')
  const [createTracking, setCreateTracking] = useState('')
  const [createPlannedDate, setCreatePlannedDate] = useState<dayjs.Dayjs | null>(null)
  const [createActualDate, setCreateActualDate] = useState('')
  const [deliveryPlans, setDeliveryPlans] = useState<DeliveryPlan[]>([])
  const [selectedDeliveryPlanId, setSelectedDeliveryPlanId] = useState<string | undefined>(undefined)
  const [createBusy, setCreateBusy] = useState(false)

  const load = () => {
    setLoading(true)
    api.listShipments().then(setRows).finally(() => setLoading(false))
    api.listPOs().then(setPoList).catch(() => {})
  }
  useEffect(load, [])

  const openCreate = async () => {
    setSelectedPO(null)
    setCreateLines([])
    setCreateCarrier('')
    setCreateTracking('')
    setCreatePlannedDate(null)
    setCreateActualDate(new Date().toISOString().slice(0, 10))
    setDeliveryPlans([])
    setSelectedDeliveryPlanId(undefined)
    try {
      const pos = await api.listPOs()
      setPoList(pos)
    } catch { setPoList([]) }
    setCreateOpen(true)
  }

  const onSelectPO = async (poId: string) => {
    try {
      const po = await api.getPO(poId)
      setSelectedPO(po)
      setCreateLines(po.items.map(i => ({
        po_item_id: i.id,
        qty_shipped: Math.max(0, Number(i.qty) - Number(i.qty_received || 0)),
      })))
      const summary = await api.getPODeliveryPlan(poId)
      setDeliveryPlans(summary.po_plans || [])
      setSelectedDeliveryPlanId(undefined)
    } catch {
      void message.error(t('error.unexpected'))
    }
  }

  const onSelectDeliveryPlan = (planId: string) => {
    setSelectedDeliveryPlanId(planId)
    const plan = deliveryPlans.find(dp => dp.id === planId)
    if (plan) {
      setCreatePlannedDate(dayjs(plan.planned_date))
      if (selectedPO) {
        setCreateLines(createLines.map(line => {
          const poItem = selectedPO.items.find(i => i.id === line.po_item_id)
          if (poItem && poItem.item_id === plan.item_id) {
            return { ...line, qty_shipped: plan.planned_qty }
          }
          return line
        }))
      }
    }
  }

  const handleCreate = async () => {
    if (!selectedPO) return
    setCreateBusy(true)
    try {
      await api.createShipment({
        po_id: selectedPO.id,
        items: createLines.filter(l => l.qty_shipped > 0),
        carrier: createCarrier || null,
        tracking_number: createTracking || null,
        expected_date: createPlannedDate ? createPlannedDate.format('YYYY-MM-DD') : null,
        actual_date: createActualDate || null,
      })
      void message.success(t('message.shipment_recorded'))
      setCreateOpen(false)
      load()
    } catch (e) {
      const err = e as { response?: { data?: { detail?: string } } }
      void message.error(err?.response?.data?.detail || t('error.save_failed'))
    } finally {
      setCreateBusy(false)
    }
  }

  const columns: ColumnsType<Shipment> = [
    {
      title: t('field.shipment_number'),
      dataIndex: 'shipment_number',
      width: 160,
      render: (v: string, r: Shipment) => {
        const po = poList.find((p) => p.id === r.po_id)
        const qtyShipped = (r.items || []).reduce((acc, it) => acc + Number(it.qty_shipped || 0), 0)
        const qtyReceived = (r.items || []).reduce((acc, it) => acc + Number(it.qty_received || 0), 0)
        return (
          <ResourcePreviewLink
            type="shipment"
            variant="primary"
            id={r.id}
            label={v}
            initialData={{
              entity_type: 'shipment',
              id: r.id,
              code: r.shipment_number,
              title: `${r.shipment_number} (#${r.batch_no})`,
              status: r.status,
              href: r.contract_id ? `/contracts/${r.contract_id}` : `/purchase-orders/${r.po_id}`,
              po_id: r.po_id,
              po_number: r.po_number || po?.po_number || null,
              contract_id: r.contract_id,
              contract_number: r.contract_number || null,
              supplier_name: po?.supplier_name || null,
              carrier: r.carrier,
              tracking_number: r.tracking_number,
              expected_delivery_date: r.expected_date,
              actual_date: r.actual_date,
              qty_ordered: String(qtyShipped),
              qty_received: String(qtyReceived),
              item_count: r.items?.length || 0,
              shipment_items: (r.items || []).slice(0, 4).map((it) => ({
                item_name: it.item_name,
                qty_shipped: it.qty_shipped,
                qty_received: it.qty_received,
              })),
            }}
          />
        )
      },
    },
    {
      title: t('feishu.payment.col_contract_or_po'),
      key: 'po_or_contract',
      width: 170,
      render: (_: unknown, r: Shipment) => {
        if (r.contract_id) {
          return (
            <ResourcePreviewLink
              type="contract"
              id={r.contract_id}
              label={r.contract_number || r.po_number || r.contract_id.slice(0, 8)}
            />
          )
        }
        const po = poList.find((p) => p.id === r.po_id)
        return (
          <ResourcePreviewLink
            type="po"
            id={r.po_id}
            label={r.po_number || po?.po_number || r.po_id.slice(0, 8)}
          />
        )
      },
    },
    { title: t('field.status'), dataIndex: 'status', width: 120, render: (s: string) => <StatusTag status={s} variant="dot" /> },
    { title: t('field.carrier'), dataIndex: 'carrier', render: (v: string | null) => v || '-' },
    { title: t('field.tracking_number'), dataIndex: 'tracking_number', render: (v: string | null) => v ? <MonoId>{v}</MonoId> : '-' },
    { title: t('field.expected_date'), dataIndex: 'expected_date', render: (v: string | null) => v || '-' },
    { title: t('field.actual_date'), dataIndex: 'actual_date', render: (v: string | null) => v || '-' },
    { title: t('shipment.items_count'), dataIndex: 'items', width: 80, render: (items: Shipment['items']) => items?.length || 0 },
    { title: t('field.created_at'), dataIndex: 'created_at', render: (v: string) => new Date(v).toLocaleString() },
    {
      title: t('common.actions'),
      width: 140,
      render: (_: unknown, r: Shipment) => (
        !isRequester && <ShipmentActions shipment={r} onChanged={load} />
      ),
    },
  ]

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>{t('nav.shipments')}</Typography.Title>
        <Space>
          {canExportData && (
            <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>{t('button.export')}</Button>
          )}
          <Typography.Text type="secondary">{rows.length} {t('shipment.count')}</Typography.Text>
          {!isRequester && <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>{t('shipment.new')}</Button>}
        </Space>
      </div>
      <ExportDrawer
        datasetKey="shipments"
        open={exportOpen}
        onClose={() => setExportOpen(false)}
      />
      <Table<Shipment>
        rowKey="id"
        dataSource={rows}
        columns={columns}
        loading={loading}
        size="small"
        scroll={{ x: 'max-content' }}
        pagination={pagination}
      />

      <Modal
        title={t('shipment.new')}
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreate}
        confirmLoading={createBusy}
        okButtonProps={{ disabled: !selectedPO || createLines.every(l => l.qty_shipped <= 0) }}
        width={800}
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Select
            placeholder={t('shipment.select_po')}
            style={{ width: '100%' }}
            showSearch
            optionFilterProp="children"
            value={selectedPO?.id}
            onChange={onSelectPO}
          >
            {poList.map(po => (
              <Select.Option key={po.id} value={po.id}>
                <span style={{ fontWeight: 600 }}>{po.po_number}</span>
                <span style={{ color: 'var(--color-text-tertiary)', marginLeft: 8 }}>
                  {po.supplier_name || '-'}
                </span>
                <span style={{ color: 'var(--color-primary-500)', marginLeft: 8 }}>
                  {fmtAmount(po.total_amount, po.currency || 'CNY')}
                </span>
                <span style={{ color: 'var(--color-text-tertiary)', marginLeft: 8, fontSize: 12 }}>
                  {dayjs(po.created_at).format('YYYY-MM-DD')}
                </span>
              </Select.Option>
            ))}
          </Select>
          {selectedPO && (
            <>
              <Space wrap>
                <Input placeholder={t('field.carrier')} value={createCarrier} onChange={e => setCreateCarrier(e.target.value)} style={{ width: 160 }} />
                <Input placeholder={t('field.tracking_number')} value={createTracking} onChange={e => setCreateTracking(e.target.value)} style={{ width: 160 }} />
                <DatePicker
                  placeholder={t('shipment.planned_date')}
                  value={createPlannedDate}
                  onChange={(v) => setCreatePlannedDate(v)}
                  style={{ width: 160 }}
                />
                <Input type="date" value={createActualDate} onChange={e => setCreateActualDate(e.target.value)} style={{ width: 160 }} />
              </Space>
              {deliveryPlans.length > 0 && (
                <Select
                  placeholder={t('shipment.fulfills_delivery_plan')}
                  style={{ width: '100%' }}
                  allowClear
                  value={selectedDeliveryPlanId}
                  onChange={onSelectDeliveryPlan}
                >
                  {deliveryPlans.map(dp => (
                    <Select.Option key={dp.id} value={dp.id}>
                      {dp.plan_name} — {t('delivery_plan.planned_qty')}: {dp.planned_qty} — {dayjs(dp.planned_date).format('YYYY-MM-DD')}
                    </Select.Option>
                  ))}
                </Select>
              )}
              <Typography.Text type="secondary">{t('po.shipment_help')}</Typography.Text>
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={selectedPO.items}
                columns={[
                  { title: t('field.line_no'), dataIndex: 'line_no', width: 60 },
                  { title: t('field.item_name'), dataIndex: 'item_name' },
                   { title: t('field.qty'), dataIndex: 'qty', align: 'right' as const, width: 90, render: (v: string) => fmtQtyNode(v) },
                   { title: t('field.qty_received'), dataIndex: 'qty_received', align: 'right' as const, width: 100, render: (v: string) => fmtQtyNode(v) },
                  {
                    title: t('field.qty_shipped'), width: 140,
                    render: (_: unknown, _r, idx: number) => (
                      <InputNumber
                        min={0}
                        value={createLines[idx]?.qty_shipped}
                        onChange={v => setCreateLines(ls => ls.map((x, i) => i === idx ? { ...x, qty_shipped: Number(v ?? 0) } : x))}
                        style={{ width: '100%' }}
                      />
                    ),
                  },
                ]}
              />
            </>
          )}
        </Space>
      </Modal>
    </Space>
  )
}
