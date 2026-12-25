import { message } from 'antd'
import type { TFunction } from 'i18next'

import { api } from '@/api'
import { extractError } from '@/api/client'

// Keep in sync with POST /payment-schedule-items/{id}/generate-document
// (backend/app/api/v1/document_templates.py).
export function canGeneratePaymentForm(role?: string | null): boolean {
  return ['admin', 'it_buyer', 'procurement_mgr', 'finance_auditor'].includes(role ?? '')
}

export async function downloadFinancePaymentForm(
  scheduleItemId: string,
  t: TFunction,
): Promise<void> {
  const hide = message.loading(t('contract.generating_payment_form'), 0)
  try {
    const { blob, filename } = await api.generateScheduleDocument(
      scheduleItemId,
      'finance_payment_form',
    )
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    void message.success(t('contract.payment_form_generated'))
  } catch (e) {
    void message.error(extractError(e).detail)
  } finally {
    hide()
  }
}
