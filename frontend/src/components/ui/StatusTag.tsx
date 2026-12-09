import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export type SemanticState = 'info' | 'progress' | 'success' | 'warning' | 'error' | 'neutral'

const STATUS_TO_STATE: Record<string, SemanticState> = {
  // Neutral / Draft / Inactive
  draft: 'neutral',
  planned: 'neutral',
  inactive: 'neutral',
  closed: 'neutral',
  canceled: 'neutral',
  cancelled: 'neutral',
  superseded: 'neutral',
  // Info / Submitted / Review
  submitted: 'info',
  sent: 'info',
  quoting: 'info',
  pending: 'info',
  pending_approval: 'info',
  pending_match: 'info',
  matched: 'info',
  arrived: 'info',
  finance_review: 'info',
  // Progress (Otter Brown)
  pending_it_review: 'progress',
  pending_procurement_review: 'progress',
  in_approval: 'progress',
  in_review: 'progress',
  in_transit: 'progress',
  shipped: 'progress',
  paying: 'progress',
  partially_converted: 'progress',
  partially_received: 'progress',
  partially_paid: 'progress',
  partial: 'progress',
  // Warning / Attention
  due: 'warning',
  evaluation: 'warning',
  returned: 'warning',
  waiting_paper: 'warning',
  paid_pending_invoice: 'warning',
  mismatched: 'warning',
  expiring: 'warning',
  // Success / Terminal Positive
  fulfilled_internally: 'success',
  active: 'success',
  approved: 'success',
  awarded: 'success',
  confirmed: 'success',
  converted: 'success',
  completed: 'success',
  complete: 'success',
  fully_received: 'success',
  accepted: 'success',
  paid: 'success',
  // Error / Terminal Negative
  rejected: 'error',
  terminated: 'error',
  expired: 'error',
  overdue: 'error',
  unmatched: 'error',
  failed: 'error',
}

export type StatusDomain = 'po' | 'payment'

export function resolveBusinessStatusState(
  status: string,
  domain?: StatusDomain,
): SemanticState {
  // PO "confirmed" means "Awaiting Shipment" (待发货) — needs follow-up action,
  // not completed — whereas payment "confirmed" means payment settled (success).
  if (domain === 'po' && status === 'confirmed') {
    return 'warning'
  }
  return STATUS_TO_STATE[status] ?? 'neutral'
}

export interface StatusTagProps {
  /** Business status value (auto-mapped to one of the 6 semantic states). */
  status?: string
  /** Optional business domain to disambiguate shared status names (e.g. PO confirmed = awaiting shipment). */
  domain?: StatusDomain
  /** Explicit semantic state override. */
  state?: SemanticState
  /** Render as pill tag (`.tag-state--*`) or quiet dot badge (`.status-badge--*`) for dense tables. */
  variant?: 'tag' | 'dot'
  /** Optional custom label; defaults to `t('status.<status>')`. */
  children?: ReactNode
}

export function StatusTag({
  status,
  domain,
  state,
  variant = 'tag',
  children,
}: StatusTagProps) {
  const { t } = useTranslation()
  const resolvedState = state ?? (status ? resolveBusinessStatusState(status, domain) : 'neutral')
  const label = children ?? (status ? t(`status.${status}` as 'status.active', status) : '—')

  if (variant === 'dot') {
    return (
      <span className={`status-badge status-badge--${resolvedState}`}>
        <span className="status-dot" />
        <span>{label}</span>
      </span>
    )
  }

  return <span className={`tag-state tag-state--${resolvedState}`}>{label}</span>
}
