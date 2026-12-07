import { Card, Col, Progress, Row, Space, Statistic, Typography } from 'antd'
import { useTranslation } from 'react-i18next'

import { type POProgress } from '@/api'
import { fmtAmountNode, fmtQtyNode } from '@/utils/format'

interface POProgressCardProps {
  progress: POProgress
  currency?: string
}

export function POProgressCard({ progress, currency = 'CNY' }: POProgressCardProps) {
  const { t } = useTranslation()

  const totalQty = Number(progress.total_qty || 0)
  const qtyReceived = Number(progress.qty_received || 0)
  const qtyRemaining = Math.max(0, totalQty - qtyReceived)

  const totalAmt = Number(progress.total_amount || 0)
  const amtInvoiced = Number(progress.amount_invoiced || 0)
  const amtUninvoiced = Math.max(0, totalAmt - amtInvoiced)

  const amtPaid = Number(progress.amount_paid || 0)
  const amtUnpaid = Math.max(0, totalAmt - amtPaid)

  return (
    <Card title={t('progress.title')}>
      <Row gutter={[24, 16]}>
        <Col xs={24} md={8}>
          <Statistic title={t('progress.received')} value={progress.pct_received} suffix="%" />
          <Progress
            percent={Math.min(100, progress.pct_received)}
            showInfo={false}
            strokeColor="var(--color-primary-500)"
          />
          <Space direction="vertical" size={2} style={{ width: '100%', fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography.Text type="secondary">{t('progress.received_vs_total')}</Typography.Text>
              <span>
                {fmtQtyNode(qtyReceived)} / {fmtQtyNode(totalQty)}
              </span>
            </div>
            {qtyRemaining > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography.Text type="secondary">{t('progress.remaining_qty')}</Typography.Text>
                <Typography.Text type="warning">{fmtQtyNode(qtyRemaining)}</Typography.Text>
              </div>
            )}
          </Space>
        </Col>

        <Col xs={24} md={8}>
          <Statistic title={t('progress.invoiced')} value={progress.pct_invoiced} suffix="%" />
          <Progress
            percent={Math.min(100, progress.pct_invoiced)}
            showInfo={false}
            strokeColor="var(--color-state-warning-500)"
          />
          <Space direction="vertical" size={2} style={{ width: '100%', fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography.Text type="secondary">{t('progress.invoiced_vs_total')}</Typography.Text>
              <span>
                {fmtAmountNode(amtInvoiced, currency)} / {fmtAmountNode(totalAmt, currency)}
              </span>
            </div>
            {amtUninvoiced > 0.01 && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography.Text type="secondary">{t('progress.uninvoiced_balance')}</Typography.Text>
                <Typography.Text type="warning">{fmtAmountNode(amtUninvoiced, currency)}</Typography.Text>
              </div>
            )}
          </Space>
        </Col>

        <Col xs={24} md={8}>
          <Statistic title={t('progress.paid')} value={progress.pct_paid} suffix="%" />
          <Progress
            percent={Math.min(100, progress.pct_paid)}
            showInfo={false}
            strokeColor="var(--color-state-success-500)"
          />
          <Space direction="vertical" size={2} style={{ width: '100%', fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography.Text type="secondary">{t('progress.paid_vs_total')}</Typography.Text>
              <span>
                {fmtAmountNode(amtPaid, currency)} / {fmtAmountNode(totalAmt, currency)}
              </span>
            </div>
            {amtUnpaid > 0.01 && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography.Text type="secondary">{t('progress.unpaid_balance')}</Typography.Text>
                <Typography.Text type="warning">{fmtAmountNode(amtUnpaid, currency)}</Typography.Text>
              </div>
            )}
          </Space>
        </Col>
      </Row>
    </Card>
  )
}
