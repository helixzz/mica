import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { Button, Card, Col, Grid, Input, InputNumber, Row, Select, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useTranslation } from 'react-i18next'

import { type Item, type Supplier } from '@/api'
import { ItemPickerWithCreate } from '@/components/ItemPickerWithCreate'
import { MonoNum } from '@/components/ui/Mono'
import { fmtAmount, fmtAmountNode } from '@/utils/format'

export interface PRLineForm {
  id?: string | null
  key: number
  line_no: number
  item_id: string | null
  item_name: string
  specification: string | null
  supplier_id: string | null
  qty: number
  uom: string
  unit_price: number
}

export interface PRLineItemsEditorProps {
  lines: PRLineForm[]
  isRequester: boolean
  currency: string
  suppliers: Supplier[]
  refPrices: Record<string, { latest_price: number | null; avg_price: number | null }>
  onAddLine: () => void
  onRemoveLine: (key: number) => void
  onUpdateLine: <K extends keyof PRLineForm>(key: number, field: K, value: PRLineForm[K]) => void
  onSelectItem: (key: number, itemId: string | null, picked?: Item | null) => void
}

export function PRLineItemsEditor({
  lines,
  isRequester,
  currency,
  suppliers,
  refPrices,
  onAddLine,
  onRemoveLine,
  onUpdateLine,
  onSelectItem,
}: PRLineItemsEditorProps) {
  const { t } = useTranslation()
  const screens = Grid.useBreakpoint()
  const isDesktop = screens.lg ?? true
  const total = lines.reduce((sum, l) => sum + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0)

  const columns: ColumnsType<PRLineForm> = [
    {
      title: '#',
      width: 44,
      align: 'center',
      render: (_: unknown, __: PRLineForm, idx: number) => (
        <MonoNum style={{ color: 'var(--color-text-tertiary)' }}>{idx + 1}</MonoNum>
      ),
    },
    {
      title: t('field.item_name'),
      key: 'item',
      render: (_: unknown, line) => (
        <div>
          <ItemPickerWithCreate
            placeholder={isRequester ? t('pr.select_item_requester') : t('placeholder.select_item')}
            value={line.item_id ?? undefined}
            onChange={(v, picked) => onSelectItem(line.key, v, picked)}
          />
          {line.item_id && refPrices[line.item_id] && (
            <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 3 }}>
              {t('sku.ref_latest')}: {fmtAmount(refPrices[line.item_id].latest_price, 'CNY')}
              {refPrices[line.item_id].avg_price
                ? ` · ${t('sku.ref_avg')}: ${fmtAmount(refPrices[line.item_id].avg_price, 'CNY')}`
                : ''}
            </Typography.Text>
          )}
        </div>
      ),
    },
    ...(!isRequester
      ? [
          {
            title: t('field.supplier'),
            width: 190,
            render: (_: unknown, line: PRLineForm) => (
              <Select
                style={{ width: '100%' }}
                placeholder={t('placeholder.select_supplier')}
                value={line.supplier_id ?? undefined}
                onChange={(v: string) => onUpdateLine(line.key, 'supplier_id', v ?? null)}
                options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
                showSearch
                optionFilterProp="label"
                allowClear
                popupMatchSelectWidth={false}
              />
            ),
          },
        ]
      : []),
    {
      title: t('field.qty'),
      width: 96,
      align: 'right',
      render: (_: unknown, line) => (
        <InputNumber
          min={0.0001}
          value={line.qty}
          onChange={(v) => onUpdateLine(line.key, 'qty', Number(v ?? 0))}
          style={{ width: '100%' }}
        />
      ),
    },
    {
      title: t('field.uom'),
      width: 76,
      render: (_: unknown, line) => (
        <Input
          value={line.uom}
          onChange={(e) => onUpdateLine(line.key, 'uom', e.target.value)}
        />
      ),
    },
    {
      title: t('field.unit_price'),
      width: 128,
      align: 'right',
      render: (_: unknown, line) => (
        <InputNumber
          min={0}
          value={line.unit_price || undefined}
          onChange={(v) => onUpdateLine(line.key, 'unit_price', Number(v ?? 0))}
          style={{ width: '100%' }}
          placeholder={isRequester ? t('pr.price_placeholder') : undefined}
        />
      ),
    },
    {
      title: t('field.amount'),
      width: 120,
      align: 'right',
      render: (_: unknown, line) => {
        const sub = (Number(line.qty) || 0) * (Number(line.unit_price) || 0)
        return sub > 0 ? (
          <Typography.Text strong>{fmtAmountNode(sub, currency)}</Typography.Text>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        )
      },
    },
    {
      title: '',
      width: 44,
      align: 'center',
      render: (_: unknown, line) => (
        <Button
          type="text"
          size="small"
          danger
          disabled={lines.length <= 1}
          icon={<DeleteOutlined />}
          onClick={() => onRemoveLine(line.key)}
          aria-label={t('button.delete')}
        />
      ),
    },
  ]

  return (
    <Card
      title={
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{t('pr.section_items')}</div>
          <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--color-text-help)' }}>
            {t('pr.line_items_help')}
          </div>
        </div>
      }
      extra={
        <Space size={10}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('pr.items_count_total', { count: lines.length })}
          </Typography.Text>
          <Typography.Text strong style={{ fontSize: 15 }}>
            {total > 0 ? fmtAmountNode(total, currency) : '—'}
          </Typography.Text>
        </Space>
      }
    >
      {isDesktop ? (
        <Table<PRLineForm>
          rowKey="key"
          dataSource={lines}
          columns={columns}
          pagination={false}
          size="small"
          scroll={{ x: 'max-content' }}
        />
      ) : (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          {lines.map((line, idx) => (
            <Card key={line.key} size="small" type="inner">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <MonoNum style={{ color: 'var(--color-text-tertiary)' }}>#{idx + 1}</MonoNum>
                <Button
                  type="text"
                  size="small"
                  danger
                  disabled={lines.length <= 1}
                  icon={<DeleteOutlined />}
                  onClick={() => onRemoveLine(line.key)}
                />
              </div>
              <Row gutter={[12, 10]}>
                <Col xs={24}>
                  <ItemPickerWithCreate
                    placeholder={isRequester ? t('pr.select_item_requester') : t('placeholder.select_item')}
                    value={line.item_id ?? undefined}
                    onChange={(v, picked) => onSelectItem(line.key, v, picked)}
                  />
                </Col>
                {!isRequester && (
                  <Col xs={24}>
                    <Select
                      style={{ width: '100%' }}
                      placeholder={t('placeholder.select_supplier')}
                      value={line.supplier_id ?? undefined}
                      onChange={(v: string) => onUpdateLine(line.key, 'supplier_id', v ?? null)}
                      options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
                      showSearch
                      optionFilterProp="label"
                      allowClear
                    />
                  </Col>
                )}
                <Col xs={8}>
                  <InputNumber
                    min={0.0001}
                    value={line.qty}
                    onChange={(v) => onUpdateLine(line.key, 'qty', Number(v ?? 0))}
                    style={{ width: '100%' }}
                  />
                </Col>
                <Col xs={6}>
                  <Input
                    value={line.uom}
                    onChange={(e) => onUpdateLine(line.key, 'uom', e.target.value)}
                  />
                </Col>
                <Col xs={10}>
                  <InputNumber
                    min={0}
                    value={line.unit_price || undefined}
                    onChange={(v) => onUpdateLine(line.key, 'unit_price', Number(v ?? 0))}
                    style={{ width: '100%' }}
                    placeholder={t('field.unit_price')}
                  />
                </Col>
              </Row>
            </Card>
          ))}
        </Space>
      )}

      <Button
        type="dashed"
        block
        icon={<PlusOutlined />}
        onClick={onAddLine}
        style={{ marginTop: 12, height: 36 }}
      >
        {t('button.add_line')}
      </Button>
    </Card>
  )
}
