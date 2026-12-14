import { ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import {
  Button,
  Input,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  api,
  type NotificationDeliveryItem,
  type NotificationDeliveryListResponse,
} from '@/api'
import { extractError } from '@/api/client'
import { ResourcePreviewLink, mapBizTypeToPreviewType } from '@/components/ResourcePreview'
import { MonoId, MonoNum } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'

const { Text } = Typography

export function NotificationDeliveriesTab() {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const [statusFilter, setStatusFilter] = useState<'all' | 'failed' | 'sent' | 'pending'>('all')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [loading, setLoading] = useState(false)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [res, setRes] = useState<NotificationDeliveryListResponse>({
    items: [],
    total: 0,
    failed_count: 0,
    sent_count: 0,
    pending_count: 0,
  })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.adminNotificationDeliveries({
        status: statusFilter === 'all' ? undefined : statusFilter,
        q: keyword.trim() || undefined,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      })
      setRes(data)
    } catch (e) {
      void message.error(extractError(e).detail || t('error.load_failed'))
    } finally {
      setLoading(false)
    }
  }, [statusFilter, keyword, page, pageSize, t])

  useEffect(() => {
    void load()
  }, [load])

  const handleRetry = async (row: NotificationDeliveryItem) => {
    setRetryingId(row.id)
    try {
      const updated = await api.adminRetryNotificationDelivery(row.id)
      if (updated.status === 'sent') {
        void message.success(t('admin.outbox.retry_sent'))
      } else {
        void message.warning(updated.last_error || t('admin.outbox.retry_still_failed'))
      }
      await load()
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setRetryingId(null)
    }
  }

  const columns: ColumnsType<NotificationDeliveryItem> = [
    {
      title: t('admin.outbox.col_time'),
      width: 165,
      render: (_, r) => (
        <MonoNum style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
          {new Date(r.sent_at || r.created_at).toLocaleString()}
        </MonoNum>
      ),
    },
    {
      title: t('admin.outbox.col_recipient'),
      width: 190,
      render: (_, r) => (
        <div>
          <Space size={6}>
            <span style={{ fontWeight: 500 }}>{r.recipient_name}</span>
            {!r.recipient_feishu_bound && (
              <Tag color="warning" style={{ fontSize: 11, marginInlineEnd: 0 }}>
                {t('admin.outbox.feishu_unbound')}
              </Tag>
            )}
          </Space>
          <div style={{ fontSize: 12, color: token.colorTextTertiary }}>
            {r.recipient_username}
          </div>
        </div>
      ),
    },
    {
      title: t('admin.outbox.col_message'),
      render: (_, r) => {
        const previewType = mapBizTypeToPreviewType(r.biz_type)
        return (
          <div>
            <div>
              {previewType && r.biz_id ? (
                <ResourcePreviewLink
                  type={previewType}
                  id={r.biz_id}
                  label={r.title}
                  mono={false}
                />
              ) : (
                r.title
              )}
            </div>
            <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
              {r.channel.toUpperCase()} · {r.category}
              {r.message_id ? (
                <>
                  {' · '}
                  <MonoId>{r.message_id}</MonoId>
                </>
              ) : null}
            </div>
          </div>
        )
      },
    },
    {
      title: t('field.status'),
      width: 110,
      render: (_, r) => {
        const state =
          r.status === 'sent'
            ? 'success'
            : r.status === 'failed'
              ? 'error'
              : r.status === 'pending'
                ? 'warning'
                : 'neutral'
        return (
          <div>
            <StatusTag state={state} variant="dot">
              {t(`admin.outbox.status_${r.status}` as 'admin.outbox.status_sent')}
            </StatusTag>
            <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
              <MonoNum>#{r.attempts}</MonoNum>
            </div>
          </div>
        )
      },
    },
    {
      title: t('admin.outbox.col_error'),
      width: 280,
      render: (_, r) =>
        r.last_error ? (
          <Tooltip title={r.last_error}>
            <Text
              type="danger"
              style={{
                fontSize: 12,
                display: 'block',
                maxWidth: 265,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {r.last_error}
            </Text>
          </Tooltip>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: t('field.actions'),
      width: 110,
      render: (_, r) =>
        r.status !== 'sent' && r.channel === 'feishu' ? (
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={retryingId === r.id}
            onClick={() => void handleRetry(r)}
          >
            {t('admin.outbox.retry_btn')}
          </Button>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
  ]

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {t('admin.outbox.title')}
        </Typography.Title>
        <Text type="secondary" style={{ fontSize: 13 }}>
          {t('admin.outbox.subtitle')}
        </Text>
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <Segmented
          value={statusFilter}
          onChange={(v) => {
            setStatusFilter(v as 'all' | 'failed' | 'sent' | 'pending')
            setPage(1)
          }}
          options={[
            {
              label: `${t('insights.filter_all')} (${res.sent_count + res.failed_count + res.pending_count})`,
              value: 'all',
            },
            { label: `${t('admin.outbox.status_failed')} (${res.failed_count})`, value: 'failed' },
            { label: `${t('admin.outbox.status_sent')} (${res.sent_count})`, value: 'sent' },
            { label: `${t('admin.outbox.status_pending')} (${res.pending_count})`, value: 'pending' },
          ]}
        />
        <Input.Search
          allowClear
          style={{ width: 300 }}
          placeholder={t('admin.outbox.search_placeholder')}
          enterButton={<SearchOutlined />}
          onSearch={(val) => {
            setKeyword(val)
            setPage(1)
          }}
        />
      </div>

      <Table<NotificationDeliveryItem>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={res.items}
        columns={columns}
        pagination={{
          current: page,
          pageSize,
          total: res.total,
          showSizeChanger: true,
          onChange: (p, ps) => {
            setPage(p)
            setPageSize(ps)
          },
        }}
      />
    </Space>
  )
}
