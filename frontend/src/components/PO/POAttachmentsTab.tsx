import { DeleteOutlined, DownloadOutlined, EyeOutlined, UploadOutlined } from '@ant-design/icons'
import { Button, Popconfirm, Space, Table, Typography, Upload, message } from 'antd'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/api'
import { extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { DocumentPreview } from '@/components/DocumentPreview'
import { fmtDateNode } from '@/utils/format'

interface Attachment {
  document_id: string
  role: string
  original_filename: string
  content_type: string
  file_size: number
  created_at: string
}

interface Props {
  poId: string
}

export function POAttachmentsTab({ poId }: Props) {
  const user = useAuth((state) => state.user)
  const { t } = useTranslation()
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [previewDoc, setPreviewDoc] = useState<Attachment | null>(null)

  const reload = async () => {
    setLoading(true)
    try {
      const docs = await api.listPODocuments(poId)
      setAttachments(docs as Attachment[])
    } catch {
      setAttachments([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void reload()
  }, [poId])

  const handleDownload = async (att: Attachment) => {
    try {
      const tok = await api.getDocumentDownloadUrl(att.document_id)
      const a = document.createElement('a')
      a.href = tok.download_url
      a.download = att.original_filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    } catch (e) {
      void message.error(extractError(e).detail || t('error.load_failed'))
    }
  }

  const handleDelete = async (documentId: string) => {
    try {
      await api.deletePODocument(poId, documentId)
      void message.success(t('message.deleted'))
      void reload()
    } catch {
      void message.error(t('error.delete_failed'))
    }
  }

  const canUpload = Boolean(
    user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role),
  )

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {canUpload && (
        <Upload
          accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.docx,.doc,.csv,.txt,.zip"
          showUploadList={false}
          beforeUpload={async (file) => {
            setUploading(true)
            try {
              const doc = await api.uploadDocument(file, 'po')
              await api.attachPODocument(poId, doc.id, 'attachment')
              void message.success(t('common.saved'))
              void reload()
            } catch (e) {
              void message.error(extractError(e).detail || t('error.upload_failed'))
            } finally {
              setUploading(false)
            }
            return false
          }}
        >
          <Button icon={<UploadOutlined />} loading={uploading}>
            {t('button.upload')}
          </Button>
        </Upload>
      )}
      <Typography.Text type="secondary">{t('po.attachments_hint')}</Typography.Text>
      <Table
        rowKey="document_id"
        dataSource={attachments}
        loading={loading}
        pagination={false}
        size="small"
        columns={[
          {
            title: t('field.filename'),
            dataIndex: 'original_filename',
            render: (v: string, r: Attachment) => (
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
            title: t('field.file_size'),
            dataIndex: 'file_size',
            width: 100,
            align: 'right',
            render: (v: number) => `${(v / 1024).toFixed(1)} KB`,
          },
          {
            title: t('field.created_at'),
            dataIndex: 'created_at',
            width: 120,
            render: (v: string) => fmtDateNode(v),
          },
          {
            title: t('common.actions'),
            key: 'actions',
            width: 180,
            render: (_: unknown, r: Attachment) => (
              <Space size={6}>
                <Button size="small" icon={<EyeOutlined />} onClick={() => setPreviewDoc(r)}>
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
                    onConfirm={() => void handleDelete(r.document_id)}
                    okText={t('button.delete')}
                    cancelText={t('button.cancel')}
                  >
                    <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('button.delete')} />
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />
      <DocumentPreview
        open={previewDoc !== null}
        documentId={previewDoc?.document_id}
        title={previewDoc?.original_filename || ''}
        contentType={previewDoc?.content_type}
        onClose={() => setPreviewDoc(null)}
      />
    </Space>
  )
}
