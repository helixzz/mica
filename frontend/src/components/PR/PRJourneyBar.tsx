import { CheckCircleFilled, ClockCircleOutlined, ExclamationCircleFilled } from '@ant-design/icons'
import { Button, Space, Typography, theme } from 'antd'
import dayjs from 'dayjs'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { type PREmployeeFulfillment, type PurchaseRequisition } from '@/api'
import { MonoNum } from '@/components/ui/Mono'
import { fmtAmount } from '@/utils/format'

const { Text } = Typography

interface JourneyStep {
  key: string
  label: string
  state: 'done' | 'active' | 'error' | 'wait'
  meta?: string
}

export interface PRJourneyBarProps {
  pr: PurchaseRequisition
  fulfillment?: PREmployeeFulfillment | null
  isRequester?: boolean
  onConfirmReceipt?: () => void
  confirmingReceipt?: boolean
  onEditReturned?: () => void
}

function formatWaitDuration(sinceIso?: string | null): string {
  if (!sinceIso) return ''
  const hours = Math.max(0, dayjs().diff(dayjs(sinceIso), 'hour'))
  if (hours < 1) return '<1h'
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return ''
  return dayjs(iso).format('MM-DD')
}

export function PRJourneyBar({
  pr,
  fulfillment,
  isRequester = false,
  onConfirmReceipt,
  confirmingReceipt = false,
  onEditReturned,
}: PRJourneyBarProps) {
  const { t } = useTranslation()
  const { token } = theme.useToken()

  const steps = useMemo<JourneyStep[]>(() => {
    const isEmployee = pr.intake_track === 'employee'
    const s = pr.status

    // Gracefully collapse journey when IT fulfilled the request internally
    if (s === 'fulfilled_internally') {
      return [
        {
          key: 'submit',
          label: t('journey.submitted'),
          state: 'done',
          meta: [pr.requester_name, formatShortDate(pr.submitted_at || pr.created_at)]
            .filter(Boolean)
            .join(' · '),
        },
        {
          key: 'it_internal',
          label: t('journey.fulfilled_internally'),
          state: 'done',
          meta: [pr.it_reviewed_by_name, formatShortDate(pr.it_reviewed_at || pr.decided_at)]
            .filter(Boolean)
            .join(' · '),
        },
      ]
    }

    const list: JourneyStep[] = []

    // Step 1: Submitted
    list.push({
      key: 'submit',
      label: t('journey.submitted'),
      state: s === 'draft' ? 'active' : s === 'returned' ? 'error' : 'done',
      meta:
        s === 'draft'
          ? t('journey.draft_editing')
          : s === 'returned'
            ? t('journey.waiting_resubmit')
            : [pr.requester_name, formatShortDate(pr.submitted_at || pr.created_at)]
                .filter(Boolean)
                .join(' · '),
    })

    // Step 2: IT Review — ONLY render if traversed or currently active (never render a "Skipped" box)
    const includeIt =
      s === 'pending_it_review' ||
      Boolean(pr.it_reviewed_at) ||
      (isEmployee &&
        s === 'draft' &&
        (pr.request_category === 'it_hardware' || pr.request_category === 'software'))
    if (includeIt) {
      const itState: JourneyStep['state'] =
        s === 'pending_it_review'
          ? 'active'
          : pr.it_reviewed_at
            ? 'done'
            : 'wait'
      const waitStr = formatWaitDuration(pr.triage_entered_at)
      list.push({
        key: 'it_review',
        label: t('journey.it_review'),
        state: itState,
        meta:
          itState === 'done'
            ? [pr.it_reviewed_by_name, formatShortDate(pr.it_reviewed_at)].filter(Boolean).join(' · ')
            : itState === 'active'
              ? [
                  pr.triage_assignee_name
                    ? t('journey.waiting_person', { name: pr.triage_assignee_name })
                    : t('journey.waiting_it'),
                  waitStr,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined,
      })
    }

    // Step 3: Procurement Triage — ONLY render if traversed or currently active
    const includeProc =
      s === 'pending_procurement_review' ||
      Boolean(pr.procurement_reviewed_at) ||
      (isEmployee && (s === 'draft' || s === 'pending_it_review'))
    if (includeProc) {
      const procState: JourneyStep['state'] =
        s === 'pending_procurement_review'
          ? 'active'
          : pr.procurement_reviewed_at
            ? 'done'
            : 'wait'
      const waitStr = formatWaitDuration(pr.triage_entered_at)
      list.push({
        key: 'proc_review',
        label: t('journey.procurement_review'),
        state: procState,
        meta:
          procState === 'done'
            ? [pr.procurement_reviewed_by_name, formatShortDate(pr.procurement_reviewed_at)]
                .filter(Boolean)
                .join(' · ')
            : procState === 'active'
              ? [
                  pr.triage_assignee_name
                    ? t('journey.waiting_person', { name: pr.triage_assignee_name })
                    : t('journey.waiting_procurement'),
                  waitStr,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined,
      })
    }

    // Step 4: Formal Approval
    const approvalDone = ['approved', 'partially_converted', 'converted'].includes(s)
    const approvalState: JourneyStep['state'] =
      s === 'submitted'
        ? 'active'
        : s === 'rejected'
          ? 'error'
          : approvalDone
            ? 'done'
            : 'wait'
    const approverNames = (pr.current_approver_names || []).filter(Boolean).join(' / ')
    list.push({
      key: 'approval',
      label:
        approvalState === 'active' && pr.current_approval_stage
          ? `${t('journey.approval')} · ${pr.current_approval_stage}`
          : t('journey.approval'),
      state: approvalState,
      meta:
        approvalState === 'done'
          ? formatShortDate(pr.decided_at) || t('status.approved')
          : approvalState === 'error'
            ? t('status.rejected')
            : approvalState === 'active'
              ? [
                  approverNames
                    ? t('journey.waiting_person', { name: approverNames })
                    : t('journey.in_approval'),
                  formatWaitDuration(pr.procurement_reviewed_at || pr.submitted_at),
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined,
    })

    // Step 5: Fulfillment & Delivery (collapsed to plain language sub-label)
    const stage = fulfillment?.stage
    let fulfillmentLabel = t('journey.fulfillment')
    let fulfillmentState: JourneyStep['state'] = 'wait'
    let fulfillmentMeta: string | undefined
    if (approvalDone) {
      if (stage === 'received') {
        fulfillmentState = 'done'
        fulfillmentLabel = t('journey.fulfillment_received')
      } else if (stage === 'partially_received') {
        fulfillmentState = 'active'
        fulfillmentLabel = t('journey.fulfillment_partial')
      } else if (stage === 'in_transit') {
        fulfillmentState = 'active'
        fulfillmentLabel = t('journey.fulfillment_in_transit')
      } else if (stage === 'ordered' || s === 'converted' || s === 'partially_converted') {
        fulfillmentState = 'active'
        fulfillmentLabel = t('journey.fulfillment_ordered')
      } else {
        fulfillmentState = 'active'
        fulfillmentLabel = t('journey.fulfillment_sourcing')
      }
      if (fulfillment?.can_confirm_receipt) {
        fulfillmentMeta = t('journey.pending_receipt_count', {
          count: fulfillment.pending_receipt_count,
        })
      }
    }
    list.push({
      key: 'fulfillment',
      label: fulfillmentLabel,
      state: fulfillmentState,
      meta: fulfillmentMeta,
    })

    return list
  }, [pr, fulfillment, t])

  // Layer 2: On-demand contextual strip (only renders when there is real info/action)
  const estNum = pr.requester_estimated_total ? Number(pr.requester_estimated_total) : 0
  const curNum = Number(pr.total_amount || 0)
  const showPriceDiff =
    Boolean(pr.procurement_reviewed_at) &&
    estNum > 0 &&
    Math.abs(curNum - estNum) >= 1

  const contextStrip = (() => {
    if (pr.status === 'returned') {
      return {
        accent: token.colorError,
        text: `${t('journey.returned_banner')}${pr.decision_comment ? `：${pr.decision_comment}` : ''}`,
        action:
          onEditReturned ? (
            <Button type="primary" size="small" onClick={onEditReturned}>
              {t('journey.edit_and_resubmit')}
            </Button>
          ) : null,
      }
    }
    if (pr.status === 'fulfilled_internally') {
      return {
        accent: token.colorSuccess,
        text: pr.internal_fulfillment_note
          ? `${t('journey.internal_pickup')}：${pr.internal_fulfillment_note}`
          : t('journey.internal_fulfilled_default'),
        action: null,
      }
    }
    if (fulfillment?.can_confirm_receipt && onConfirmReceipt) {
      return {
        accent: token.colorPrimary,
        text: t('journey.receipt_prompt', { count: fulfillment.pending_receipt_count }),
        action: (
          <Button
            type="primary"
            size="small"
            loading={confirmingReceipt}
            onClick={onConfirmReceipt}
          >
            {t('journey.confirm_receipt_btn')}
          </Button>
        ),
      }
    }
    if (showPriceDiff && (isRequester || pr.status === 'submitted')) {
      return {
        accent: token.colorWarning,
        text: `${t('journey.price_calibrated_note', {
          from: fmtAmount(estNum, pr.currency),
          to: fmtAmount(curNum, pr.currency),
        })}${pr.procurement_review_comment ? ` · ${pr.procurement_review_comment}` : ''}`,
        action: null,
      }
    }
    return null
  })()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* Layer 1: compact horizontal journey strip (<= 52px) */}
      <div
        style={{
          background: token.colorBgContainer,
          border: `1px solid ${token.colorBorderSecondary}`,
          borderRadius: token.borderRadiusLG,
          padding: '10px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          overflowX: 'auto',
        }}
      >
        {steps.map((step, idx) => {
          const isDone = step.state === 'done'
          const isActive = step.state === 'active'
          const isError = step.state === 'error'
          const dotColor = isError
            ? token.colorError
            : isActive
              ? token.colorPrimary
              : isDone
                ? token.colorSuccess
                : token.colorTextQuaternary

          return (
            <div
              key={step.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                flex: idx < steps.length - 1 ? 1 : '0 1 auto',
                minWidth: 0,
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span style={{ color: dotColor, fontSize: 15, lineHeight: 1, flexShrink: 0 }}>
                  {isDone ? (
                    <CheckCircleFilled />
                  ) : isError ? (
                    <ExclamationCircleFilled />
                  ) : isActive ? (
                    <ClockCircleOutlined />
                  ) : (
                    <span
                      style={{
                        display: 'inline-block',
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: token.colorBorder,
                        margin: '0 3px',
                      }}
                    />
                  )}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: isActive || isError ? 600 : 500,
                      color:
                        isActive
                          ? token.colorPrimary
                          : isError
                            ? token.colorError
                            : isDone
                              ? token.colorText
                              : token.colorTextTertiary,
                      whiteSpace: 'nowrap',
                      lineHeight: 1.25,
                    }}
                  >
                    {step.label}
                  </div>
                  {step.meta && (
                    <div
                      style={{
                        fontSize: 11,
                        color: token.colorTextSecondary,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        lineHeight: 1.3,
                      }}
                    >
                      <MonoNum>{step.meta}</MonoNum>
                    </div>
                  )}
                </div>
              </div>
              {idx < steps.length - 1 && (
                <div
                  style={{
                    flex: 1,
                    minWidth: 16,
                    height: 1,
                    background: isDone ? token.colorBorder : token.colorBorderSecondary,
                  }}
                />
              )}
            </div>
          )
        })}
      </div>

      {/* Layer 2: on-demand contextual strip */}
      {contextStrip && (
        <div
          style={{
            background: token.colorBgContainer,
            border: `1px solid ${token.colorBorderSecondary}`,
            borderLeft: `3px solid ${contextStrip.accent}`,
            borderRadius: token.borderRadius,
            padding: '8px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <Space size={8} style={{ flex: 1, minWidth: 200 }}>
            <Text style={{ fontSize: 13 }}>{contextStrip.text}</Text>
          </Space>
          {contextStrip.action}
        </div>
      )}
    </div>
  )
}
