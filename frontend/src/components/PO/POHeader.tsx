import { DeleteOutlined, DownloadOutlined, FileTextOutlined, PlusOutlined, StopOutlined } from '@ant-design/icons'
import { Button, Space, Typography } from 'antd'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { type PurchaseOrder } from '@/api'
import { getToken } from '@/api/client'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'

interface POHeaderProps {
  po: PurchaseOrder
  contractsCount: number
  canCreateContract: boolean
  onCreateContract: () => void
  canClose?: boolean
  onClosePO?: () => void
  canDelete?: boolean
  onDelete?: () => void
  canAddSupplementary?: boolean
  onAddSupplementary?: () => void
}

export function POHeader({
  po,
  contractsCount,
  canCreateContract,
  onCreateContract,
  canClose = false,
  onClosePO,
  canDelete = false,
  onDelete,
  canAddSupplementary = false,
  onAddSupplementary,
}: POHeaderProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const isClosed = po.status === 'cancelled' || po.status === 'closed'

  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
      <Space align="center" wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          <MonoId>{po.po_number}</MonoId>
        </Typography.Title>
        <StatusTag status={po.status} domain="po" />
        {po.company_name && (
          <Typography.Text type="secondary">
            {t('po.company_label', { name: po.company_name })}
          </Typography.Text>
        )}
      </Space>
      <Space wrap>
        {canAddSupplementary && (
          <Button
            icon={<PlusOutlined />}
            className="no-print"
            onClick={onAddSupplementary}
            disabled={isClosed}
          >
            {t('fulfillment.add_supplementary')}
          </Button>
        )}
        {canCreateContract && (
          <Button
            type="primary"
            icon={<FileTextOutlined />}
            className="no-print"
            onClick={onCreateContract}
            disabled={po.status === 'draft' || isClosed}
          >
            {contractsCount > 0
              ? t('contract.add_another')
              : t('contract.create_btn')}
          </Button>
        )}
        <Button
          icon={<DownloadOutlined />}
          className="no-print"
          onClick={async () => {
            const resp = await fetch(`/api/v1/purchase-orders/${po.id}/export/pdf`, {
              headers: { Authorization: `Bearer ${getToken() ?? ''}` },
            })
            if (!resp.ok) return
            const blob = await resp.blob()
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `${po.po_number}.pdf`
            document.body.appendChild(a)
            a.click()
            a.remove()
            URL.revokeObjectURL(url)
          }}
        >
          {t('button.export_pdf')}
        </Button>
        <Button className="no-print" onClick={() => window.print()}>{t('button.print')}</Button>
        {canClose && !isClosed && (
          <Button danger className="no-print" icon={<StopOutlined />} onClick={onClosePO}>
            {t('po.close_btn')}
          </Button>
        )}
        {canDelete && (
          <Button danger className="no-print" icon={<DeleteOutlined />} onClick={onDelete}>
            {t('button.delete')}
          </Button>
        )}
        <Button onClick={() => navigate('/purchase-orders')}>{t('button.back')}</Button>
      </Space>
    </div>
  )
}