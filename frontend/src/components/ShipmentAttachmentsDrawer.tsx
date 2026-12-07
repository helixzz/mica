import { DeleteOutlined, DownloadOutlined, EyeOutlined, UploadOutlined } from '@ant-design/icons'
import { Button, Drawer, Popconfirm, Space, Table, Typography, Upload, message } from 'antd'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type Shipment } from '@/api'
import { extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { DocumentPreview } from '@/components/DocumentPreview'

interface Attachment {
  document_id: string
  role: string
  original_filename: string
  content_type: string
  file_size: number
  created_at: string
}

interface Props {
  shipment: Shipment | null
  open: boolean
  onClose: () => void
}

export function ShipmentAttachmentsDrawer({ shipment, open, onClose }: Props) {
  const user = useAuth((state) => state.user)
  const canUpload = Boolean(
    user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role),
  )

  const { t } = useTranslation()
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [loading, setLoading] = useState(false)
  const [previewDoc, setPreviewDoc] = useState<Attachment | null>(null)

  const reload = async (shipmentId: string) => {
    setLoading(true)
    try {
      const docs = await api.listShipmentAttachments(shipmentId)
      setAttachments(docs as Attachment[])
    } catch {
      setAttachments([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open && shipment) {
      void reload(shipment.id)
    } else {
      setAttachments([])
    }
  }, [open, shipment])

  const handleUpload = async (file: File) => {
    if (!shipment) return false
    try {
      const doc = await api.uploadDocument(file, 'shipment')
      await api.attachShipmentDocument(shipment.id, doc.id)
      void message.success(t('shipment.attachment_added'))
      await reload(shipment.id)
    } catch (e) {
      void message.error(extractError(e).detail || t('admin.operation_failed'))
    }
    return false
  }

  const handleDownload = async (attachment: Attachment) => {
    try {
      const tok = await api.getDocumentDownloadUrl(attachment.document_id)
      const a = document.createElement('a')
      a.href = tok.download_url
      a.download = attachment.original_filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    } catch (e) {
      void message.error(extractError(e).detail || t('error.load_failed'))
    }
  }

  const handleRemove = async (documentId: string) => {
    if (!shipment) return
    try {
      await api.removeShipmentAttachment(shipment.id, documentId)
      void message.success(t('message.deleted'))
      await reload(shipment.id)
    } catch (e) {
      void message.error(extractError(e).detail || t('admin.operation_failed'))
    }
  }

  return (
    <>
      <Drawer
        title={shipment ? t('shipment.attachments', { number: shipment.shipment_number }) : ''}
        width={600}
        open={open}
        onClose={onClose}
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {canUpload && (
            <Upload beforeUpload={handleUpload} showUploadList={false} multiple>
              <Button icon={<UploadOutlined />}>{t('shipment.upload_attachment')}</Button>
            </Upload>
          )}
          <Typography.Text type="secondary">{t('shipment.attachment_hint')}</Typography.Text>
          <Table<Attachment>
            dataSource={attachments}
            rowKey="document_id"
            size="small"
            loading={loading}
            pagination={false}
            locale={{ emptyText: t('shipment.no_attachments') }}
            columns={[
              {
                title: t('shipment.filename'),
                dataIndex: 'original_filename',
                ellipsis: true,
                render: (v: string, r) => (
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => setPreviewDoc(r)}
                  >
                    {v}
                  </Button>
                ),
              },
              {
                title: t('shipment.file_size'),
                dataIndex: 'file_size',
                width: 96,
                align: 'right',
                render: (v: number) => `${(v / 1024).toFixed(1)} KB`,
              },
              {
                title: t('common.actions'),
                width: 155,
                render: (_: unknown, r) => (
                  <Space size={4}>
                    <Button
                      size="small"
                      icon={<EyeOutlined />}
                      onClick={() => setPreviewDoc(r)}
                    >
                      {t('common.preview')}
                    </Button>
                    <Button
                      size="small"
                      icon={<DownloadOutlined />}
                      onClick={() => void handleDownload(r)}
                      aria-label={t('common.download')}
                    />
                    {canUpload && (
                      <Popconfirm
                        title={t('message.confirm_delete')}
                        onConfirm={() => void handleRemove(r.document_id)}
                      >
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          aria-label={t('button.delete')}
                        />
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        </Space>
      </Drawer>
      <DocumentPreview
        open={previewDoc !== null}
        documentId={previewDoc?.document_id}
        title={previewDoc?.original_filename || ''}
        contentType={previewDoc?.content_type}
        onClose={() => setPreviewDoc(null)}
      />
    </>
  )
}
