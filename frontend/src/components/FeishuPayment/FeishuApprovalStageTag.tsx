import { useTranslation } from 'react-i18next'

import type { FeishuPaymentApproval } from '@/api/feishuPayment'
import { StatusTag, type SemanticState } from '@/components/ui/StatusTag'

const STAGE_STATE: Record<string, SemanticState> = {
  in_review: 'progress',
  waiting_paper: 'warning',
  finance_review: 'info',
  paying: 'progress',
  paid_pending_invoice: 'warning',
  completed: 'success',
  rejected: 'error',
  canceled: 'neutral',
}

export function FeishuApprovalStageTag({
  stage,
  variant = 'tag',
}: {
  stage: FeishuPaymentApproval['business_stage'] | string
  variant?: 'tag' | 'dot'
}) {
  const { t } = useTranslation()
  return (
    <StatusTag state={STAGE_STATE[stage] || 'neutral'} variant={variant}>
      {t(`feishu.payment.stage.${stage}` as 'feishu.payment.stage.in_review')}
    </StatusTag>
  )
}
