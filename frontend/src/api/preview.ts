export type PreviewEntityType =
  | 'pr'
  | 'po'
  | 'contract'
  | 'supplier'
  | 'invoice'
  | 'rfq'
  | 'item'
  | 'shipment'

export interface ShipmentPreviewLine {
  item_name: string
  qty_shipped: string
  qty_received: string
}

export interface ResourcePreview {
  entity_type: PreviewEntityType
  id: string
  code: string
  secondary_code?: string | null
  title: string
  status: string
  href: string
  currency?: string | null
  total_amount?: string | null
  amount_paid?: string | null
  amount_invoiced?: string | null
  tax_amount?: string | null
  qty_received?: string | null
  qty_ordered?: string | null
  requester_name?: string | null
  department_name?: string | null
  cost_center?: string | null
  company_name?: string | null
  item_count?: number | null
  expected_delivery_date?: string | null
  delivery_contact_name?: string | null
  supplier_id?: string | null
  supplier_name?: string | null
  pr_id?: string | null
  pr_number?: string | null
  po_id?: string | null
  po_number?: string | null
  contract_id?: string | null
  contract_number?: string | null
  signed_date?: string | null
  effective_date?: string | null
  expiry_date?: string | null
  invoice_date?: string | null
  due_date?: string | null
  contact_name?: string | null
  contact_phone?: string | null
  tax_number?: string | null
  payee_name?: string | null
  payee_bank?: string | null
  payee_bank_account?: string | null
  default_invoice_timing?: string | null
  quote_count?: number | null
  deadline?: string | null
  specification?: string | null
  uom?: string | null
  category_name?: string | null
  reference_price?: string | null
  carrier?: string | null
  tracking_number?: string | null
  actual_date?: string | null
  shipment_items?: ShipmentPreviewLine[] | null
}

const CACHE_TTL_MS = 60_000
const FAILURE_COOLDOWN_MS = 15_000
const cache = new Map<string, { expiresAt: number; data: ResourcePreview }>()
const failedAt = new Map<string, number>()
const inflight = new Map<string, Promise<ResourcePreview>>()

export function clearPreviewCache() {
  cache.clear()
  failedAt.clear()
  inflight.clear()
}

export function getCachedResourcePreview(
  type: PreviewEntityType,
  id: string,
): ResourcePreview | null {
  const hit = cache.get(`${type}:${id}`)
  if (hit && hit.expiresAt > Date.now()) return hit.data
  return null
}

export function defaultEntityHref(type: PreviewEntityType, id: string): string {
  switch (type) {
    case 'pr':
      return `/purchase-requisitions/${id}`
    case 'po':
      return `/purchase-orders/${id}`
    case 'contract':
      return `/contracts/${id}`
    case 'supplier':
      return `/suppliers/${id}`
    case 'invoice':
      return `/invoices/${id}`
    case 'rfq':
      return `/rfqs/${id}`
    case 'item':
      return `/items/${id}`
    case 'shipment':
      return '/shipments'
  }
}

export async function fetchResourcePreview(
  type: PreviewEntityType,
  id: string,
  options?: { force?: boolean },
): Promise<ResourcePreview> {
  const key = `${type}:${id}`
  const now = Date.now()

  if (!options?.force) {
    const hit = cache.get(key)
    if (hit && hit.expiresAt > now) {
      return hit.data
    }
    const lastFail = failedAt.get(key)
    if (lastFail && now - lastFail < FAILURE_COOLDOWN_MS) {
      return Promise.reject(new Error('preview_cooldown'))
    }
  } else {
    failedAt.delete(key)
  }

  const pending = inflight.get(key)
  if (pending) {
    return pending
  }

  const req = import('./client')
    .then(({ client }) => client.get<ResourcePreview>(`/preview/${type}/${id}`))
    .then((r) => {
      cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: r.data })
      failedAt.delete(key)
      return r.data
    })
    .catch((err) => {
      failedAt.set(key, Date.now())
      throw err
    })
    .finally(() => {
      inflight.delete(key)
    })

  inflight.set(key, req)
  return req
}
