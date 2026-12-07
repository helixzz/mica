import type { EntityPreviewData } from '@/api/feishuPayment'
import type { PreviewEntityType, ResourcePreview } from '@/api/preview'

const BIZ_TYPE_MAP: Record<string, PreviewEntityType> = {
  pr: 'pr',
  purchase_requisition: 'pr',
  po: 'po',
  purchase_order: 'po',
  contract: 'contract',
  contract_doc: 'contract',
  supplier: 'supplier',
  invoice: 'invoice',
  rfq: 'rfq',
  item: 'item',
  sku: 'item',
  shipment: 'shipment',
}

export function mapBizTypeToPreviewType(raw?: string | null): PreviewEntityType | null {
  if (!raw) return null
  return BIZ_TYPE_MAP[raw.toLowerCase()] ?? null
}

/**
 * Convert an inline pre-fetched schedule/approval entity payload into a
 * `ResourcePreview` so `ResourcePreviewLink` renders instantly with zero API call.
 */
export function buildInitialEntityPreview(
  entity: EntityPreviewData,
  currency = 'CNY',
): { type: PreviewEntityType; id: string; label: string; initialData: ResourcePreview } | null {
  const hasContract = Boolean(entity.contract_id && entity.contract_number)
  const hasPO = Boolean(entity.po_id && entity.po_number)
  if (!hasContract && !hasPO) return null

  const type: PreviewEntityType = hasContract ? 'contract' : 'po'
  const id = hasContract ? entity.contract_id! : entity.po_id!
  const label = hasContract ? entity.contract_number! : entity.po_number!
  const href = hasContract ? `/contracts/${id}` : `/purchase-orders/${id}`

  return {
    type,
    id,
    label,
    initialData: {
      entity_type: type,
      id,
      code: label,
      title: entity.contract_title || entity.pr_title || label,
      status: (hasContract ? entity.contract_status : entity.po_status) || 'active',
      href,
      currency,
      total_amount: entity.contract_total || entity.po_total || null,
      amount_paid: entity.po_amount_paid ?? null,
      qty_received: entity.po_qty_received ?? null,
      qty_ordered: entity.po_qty_ordered ?? null,
      signed_date: entity.contract_signed_date ?? null,
      expiry_date: entity.contract_expiry_date ?? null,
      company_name: entity.company_name ?? null,
      supplier_name: entity.supplier_name ?? null,
      contract_id: entity.contract_id ?? null,
      contract_number: entity.contract_number ?? null,
      po_id: entity.po_id ?? null,
      po_number: entity.po_number ?? null,
      pr_id: entity.pr_id ?? null,
      pr_number: entity.pr_number ?? null,
    },
  }
}
