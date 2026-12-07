import { DownloadOutlined, ExportOutlined, FileTextOutlined } from '@ant-design/icons'
import { Alert, Button, Drawer, Space, Spin, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/api'
import { extractError } from '@/api/client'

export interface DocumentPreviewProps {
  open: boolean
  /** Preferred: pass a Mica Document UUID so we fetch a one-time token and convert to a Blob URL. */
  documentId?: string | null
  /** Legacy fallback: a direct download URL (also fetched into a Blob URL to survive single-use tokens). */
  url?: string | null
  title: string
  contentType?: string | null
  onClose: () => void
}

function inferKind(
  contentType: string | null | undefined,
  title: string,
): 'pdf' | 'image' | 'other' {
  const ct = (contentType || '').toLowerCase()
  const name = (title || '').toLowerCase()
  if (ct.includes('pdf') || name.endsWith('.pdf')) return 'pdf'
  if (
    ct.startsWith('image/') ||
    /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name)
  ) {
    return 'image'
  }
  return 'other'
}

export function DocumentPreview({
  open,
  documentId,
  url,
  title,
  contentType,
  onClose,
}: DocumentPreviewProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [resolvedType, setResolvedType] = useState<string | null>(contentType ?? null)

  useEffect(() => {
    if (!open || (!documentId && !url)) {
      setBlobUrl(null)
      setError(null)
      return
    }

    let cancelled = false
    let createdObjectUrl: string | null = null

    async function loadBlob() {
      setLoading(true)
      setError(null)
      setBlobUrl(null)
      try {
        let fetchUrl = url || ''
        if (documentId) {
          const tok = await api.getDocumentDownloadUrl(documentId)
          fetchUrl = tok.download_url
        }
        if (!fetchUrl) {
          throw new Error('Missing document URL')
        }
        const resp = await fetch(fetchUrl)
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`)
        }
        const headerCt = resp.headers.get('content-type')
        const rawBlob = await resp.blob()
        const finalCt = headerCt || contentType || rawBlob.type || 'application/octet-stream'
        const typedBlob = rawBlob.type ? rawBlob : new Blob([rawBlob], { type: finalCt })
        createdObjectUrl = URL.createObjectURL(typedBlob)
        if (!cancelled) {
          setResolvedType(finalCt)
          setBlobUrl(createdObjectUrl)
        } else {
          URL.revokeObjectURL(createdObjectUrl)
        }
      } catch (e) {
        if (!cancelled) {
          const detail = extractError(e).detail
          setError(detail || t('error.load_failed'))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadBlob()
    return () => {
      cancelled = true
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl)
      }
    }
  }, [open, documentId, url, contentType, t])

  const handleDownload = () => {
    if (!blobUrl) return
    const a = document.createElement('a')
    a.href = blobUrl
    a.download = title || 'document'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  const kind = inferKind(resolvedType || contentType, title)

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={720}
      destroyOnClose
      title={
        <Typography.Text strong ellipsis={{ tooltip: title }} style={{ maxWidth: 420 }}>
          {title}
        </Typography.Text>
      }
      extra={
        blobUrl && (
          <Space size={8}>
            <Button
              size="small"
              icon={<ExportOutlined />}
              onClick={() => window.open(blobUrl, '_blank', 'noopener,noreferrer')}
            >
              {t('common.open_new_tab', '新窗口打开')}
            </Button>
            <Button size="small" icon={<DownloadOutlined />} onClick={handleDownload}>
              {t('common.download')}
            </Button>
          </Space>
        )
      }
      styles={{ body: { padding: 12, display: 'flex', flexDirection: 'column', height: '100%' } }}
    >
      {loading && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Spin size="large" />
        </div>
      )}

      {!loading && error && (
        <Alert type="error" showIcon message={t('error.load_failed')} description={error} />
      )}

      {!loading && !error && blobUrl && kind === 'pdf' && (
        <iframe
          src={blobUrl}
          title={title}
          style={{
            width: '100%',
            flex: 1,
            minHeight: 'calc(100vh - 110px)',
            border: '1px solid var(--color-border-hairline)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-bg-subtle)',
          }}
        />
      )}

      {!loading && !error && blobUrl && kind === 'image' && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'auto',
            background: 'var(--color-bg-subtle)',
            borderRadius: 'var(--radius-md)',
            padding: 16,
          }}
        >
          <img
            src={blobUrl}
            alt={title}
            style={{
              maxWidth: '100%',
              maxHeight: 'calc(100vh - 140px)',
              objectFit: 'contain',
              borderRadius: 'var(--radius-sm)',
            }}
          />
        </div>
      )}

      {!loading && !error && blobUrl && kind === 'other' && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            color: 'var(--color-text-secondary)',
          }}
        >
          <FileTextOutlined style={{ fontSize: 40 }} />
          <Typography.Text>{title}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('common.preview_unsupported', '此文件格式不支持页内预览，请点击下方下载查看')}
          </Typography.Text>
          <Button icon={<DownloadOutlined />} onClick={handleDownload}>
            {t('common.download')}
          </Button>
        </div>
      )}
    </Drawer>
  )
}
