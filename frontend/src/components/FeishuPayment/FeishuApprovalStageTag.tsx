import { Tag } from 'antd'
import { useTranslation } from 'react-i18next'

import type { FeishuPaymentApproval } from '@/api/feishuPayment'

const STAGE_COLOR: Record<string, string> = {
  in_review: 'processing',
  waiting_paper: 'gold',
  finance_review: 'blue',
  paying: 'cyan',
  paid_pending_invoice: 'orange',
  completed: 'success',
  rejected: 'error',
  canceled: 'default',
}

export function FeishuApprovalStageTag({
  stage,
}: {
  stage: FeishuPaymentApproval['business_stage'] | string
}) {
  const { t } = useTranslation()
  return (
    <Tag color={STAGE_COLOR[stage] || 'default'}>
      {t(`feishu.payment.stage.${stage}` as 'feishu.payment.stage.in_review')}
    </Tag>
  )
}
