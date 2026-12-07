import { CheckCircleOutlined, DeleteOutlined, EditOutlined, PaperClipOutlined } from '@ant-design/icons'
import { Button, Modal, Space, Tooltip, Typography, message } from 'antd'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type Shipment } from '@/api'
import { extractError } from '@/api/client'
import { fmtQtyNode } from '@/utils/format'

import { ShipmentAttachmentsDrawer } from './ShipmentAttachmentsDrawer'
import { ShipmentEditDrawer } from './ShipmentEditDrawer'

interface Props {
  shipment: Shipment
  onChanged: () => void
  allowDelete?: boolean
}

export function ShipmentActions({ shipment, onChanged, allowDelete = true }: Props) {
  const { t } = useTranslation()
  const [editOpen, setEditOpen] = useState(false)
  const [attachOpen, setAttachOpen] = useState(false)

  const unreceivedLines = (shipment.items || [])
    .map((it) => ({
      po_item_id: it.po_item_id,
      item_name: it.item_name,
      remaining: Math.max(0, Number(it.qty_shipped) - Number(it.qty_received)),
    }))
    .filter((ln) => ln.remaining > 0)

  const handleQuickReceive = () => {
    if (unreceivedLines.length === 0) return
    Modal.confirm({
      title: t('shipment.quick_receive_title', { number: shipment.shipment_number }),
      content: (
        <Space direction="vertical" size={4} style={{ width: '100%', marginTop: 8 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('shipment.quick_receive_desc')}
          </Typography.Text>
          {unreceivedLines.map((ln) => (
            <div key={ln.po_item_id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <Typography.Text ellipsis style={{ maxWidth: 260 }}>{ln.item_name}</Typography.Text>
              <strong>× {fmtQtyNode(ln.remaining)}</strong>
            </div>
          ))}
        </Space>
      ),
      okText: t('shipment.quick_receive_ok'),
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          await api.createReceipts(shipment.po_id, {
            received_at: dayjs().format('YYYY-MM-DD'),
            items: unreceivedLines.map((ln) => ({
              po_item_id: ln.po_item_id,
              qty: ln.remaining,
              shipment_id: shipment.id,
            })),
          })
          void message.success(t('shipment.quick_receive_success'))
          onChanged()
        } catch (e) {
          void message.error(extractError(e).detail || t('admin.operation_failed'))
        }
      },
    })
  }

  const handleDelete = () => {
    Modal.confirm({
      title: t('shipment.confirm_delete'),
      okText: t('button.delete'),
      okType: 'danger',
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          await api.deleteShipment(shipment.id)
          void message.success(t('shipment.deleted'))
          onChanged()
        } catch (e) {
          void message.error(extractError(e).detail || t('admin.operation_failed'))
        }
      },
    })
  }

  return (
    <>
      <Space size={4}>
        {unreceivedLines.length > 0 && shipment.status !== 'cancelled' && (
          <Tooltip title={t('shipment.quick_receive_btn')}>
            <Button
              size="small"
              icon={<CheckCircleOutlined />}
              onClick={handleQuickReceive}
              aria-label={t('shipment.quick_receive_btn')}
            />
          </Tooltip>
        )}
        <Button
          size="small"
          icon={<EditOutlined />}
          onClick={() => setEditOpen(true)}
          title={t('button.edit')}
        />
        <Button
          size="small"
          icon={<PaperClipOutlined />}
          onClick={() => setAttachOpen(true)}
          title={t('shipment.attachments_short')}
        />
        {allowDelete && (
          <Button
            size="small"
            danger
            icon={<DeleteOutlined />}
            onClick={handleDelete}
            title={t('button.delete')}
          />
        )}
      </Space>
      <ShipmentEditDrawer
        shipment={editOpen ? shipment : null}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={onChanged}
      />
      <ShipmentAttachmentsDrawer
        shipment={attachOpen ? shipment : null}
        open={attachOpen}
        onClose={() => setAttachOpen(false)}
      />
    </>
  )
}
