import { Card, Descriptions } from 'antd'
import { useTranslation } from 'react-i18next'

import { type PurchaseOrder } from '@/api'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { MonoNum } from '@/components/ui'
import { fmtAmountNode, fmtDateNode } from '@/utils/format'

interface POInfoCardProps {
  po: PurchaseOrder
}

export function POInfoCard({ po }: POInfoCardProps) {
  const { t } = useTranslation()

  return (
    <Card>
      <Descriptions bordered size="small" column={3}>
        {po.pr_title && (
          <Descriptions.Item label={t('field.pr_title')} span={3}>
            {po.pr_title}
          </Descriptions.Item>
        )}
        <Descriptions.Item label={t('field.pr_number')}>
          <ResourcePreviewLink
            type="pr"
            id={po.pr_id}
            label={po.pr_number || po.pr_id.slice(0, 8)}
          />
        </Descriptions.Item>
        <Descriptions.Item label={t('field.supplier')}>
          <ResourcePreviewLink
            type="supplier"
            id={po.supplier_id}
            label={po.supplier_name || po.supplier_id.slice(0, 8)}
            mono={false}
          />
        </Descriptions.Item>
        <Descriptions.Item label={t('field.company')}>
          {po.company_name || '—'}
        </Descriptions.Item>
        <Descriptions.Item label={t('field.total_amount')}>
          {fmtAmountNode(po.total_amount, po.currency)}
        </Descriptions.Item>
        <Descriptions.Item label={t('field.amount_invoiced')}>
          {fmtAmountNode(po.amount_invoiced, po.currency)}
        </Descriptions.Item>
        <Descriptions.Item label={t('field.amount_paid')}>
          {fmtAmountNode(po.amount_paid, po.currency)}
        </Descriptions.Item>
        {(po.expected_delivery_date || po.delivery_address || po.delivery_contact_name) && (
          <>
            <Descriptions.Item label={t('field.expected_delivery_date')}>
              {po.expected_delivery_date ? fmtDateNode(po.expected_delivery_date) : '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('field.delivery_contact_name')}>
              {po.delivery_contact_name || '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('field.delivery_contact_phone')}>
              {po.delivery_contact_phone ? (
                <MonoNum>{po.delivery_contact_phone}</MonoNum>
              ) : (
                '—'
              )}
            </Descriptions.Item>
            <Descriptions.Item label={t('field.delivery_address')} span={3}>
              {po.delivery_address || '—'}
            </Descriptions.Item>
          </>
        )}
        <Descriptions.Item label={t('field.created_at')} span={3}>
          {fmtDateNode(po.created_at, true)}
        </Descriptions.Item>
        {po.close_reason && (
          <>
            <Descriptions.Item label={t('po.close_reason_label')} span={2}>
              {po.close_reason}
            </Descriptions.Item>
            <Descriptions.Item label={t('po.closed_by_label')}>
              {[po.closed_by_name, po.closed_at ? fmtDateNode(po.closed_at, true) : null]
                .filter(Boolean)
                .map((part, idx) => (
                  <span key={idx}>{idx > 0 ? ' · ' : ''}{part}</span>
                ))}
            </Descriptions.Item>
          </>
        )}
      </Descriptions>
    </Card>
  )
}
