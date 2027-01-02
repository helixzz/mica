import { describe, expect, it } from 'vitest'

import { buildInitialEntityPreview, mapBizTypeToPreviewType } from './adapter'

describe('buildInitialEntityPreview', () => {
  const po = {
    po_id: 'po-1',
    po_number: 'PO-2026-0001',
    po_status: 'confirmed',
    po_total: '9000',
    po_amount_paid: '3000',
  }

  it('leads to the contract when there is one, with the figures of the contract', () => {
    const preview = buildInitialEntityPreview(
      {
        ...po,
        contract_id: 'c-1',
        contract_number: 'ACME-2026-001',
        contract_title: 'ACME racks',
        contract_status: 'terminated',
        contract_total: '10000',
      },
      'USD',
    )

    expect(preview).toMatchObject({ type: 'contract', id: 'c-1', label: 'ACME-2026-001' })
    expect(preview?.initialData).toMatchObject({
      href: '/contracts/c-1',
      title: 'ACME racks',
      status: 'terminated',
      total_amount: '10000',
      currency: 'USD',
      po_number: 'PO-2026-0001',
    })
  })

  it('leads to the order when there is no usable contract', () => {
    const preview = buildInitialEntityPreview({ ...po, contract_id: 'c-1', pr_title: 'Racks' })

    expect(preview).toMatchObject({ type: 'po', id: 'po-1', label: 'PO-2026-0001' })
    expect(preview?.initialData).toMatchObject({
      href: '/purchase-orders/po-1',
      title: 'Racks',
      status: 'confirmed',
      total_amount: '9000',
      amount_paid: '3000',
      currency: 'CNY',
    })
  })

  it('gives nothing to link to when neither is known', () => {
    expect(buildInitialEntityPreview({ supplier_name: 'ACME Hosting' })).toBeNull()
  })
})

describe('mapBizTypeToPreviewType', () => {
  it.each([
    ['purchase_order', 'po'],
    ['Purchase_Requisition', 'pr'],
    ['contract_doc', 'contract'],
    ['sku', 'item'],
    ['system', null],
    [null, null],
  ])('maps %s to %s', (raw, expected) => {
    expect(mapBizTypeToPreviewType(raw)).toBe(expected)
  })
})
