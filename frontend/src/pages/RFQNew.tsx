import { useTranslation } from 'react-i18next'
import { Button, Card, Col, DatePicker, Form, Input, InputNumber, Row, Select, Space, message } from 'antd'
import { DeleteOutlined, PlusOutlined, QuestionCircleOutlined } from '@ant-design/icons'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Item, type Supplier } from '@/api'
import { client, extractError } from '@/api/client'
import { ItemPickerWithCreate } from '@/components/ItemPickerWithCreate'
import { FormSection, PageHeader, StickyFormBar, micaRequiredMark } from '@/components/ui'

interface LineForm { key: number; item_id: string | null; item_name: string; specification: string; qty: number; uom: string }

export default function RFQNewPage() {
  const navigate = useNavigate()
  const [form] = Form.useForm()
  const [items, setItems] = useState<Item[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const { t } = useTranslation()
  const [lines, setLines] = useState<LineForm[]>([{ key: 1, item_id: null, item_name: '', specification: '', qty: 1, uom: 'EA' }])
  const [selectedSuppliers, setSelectedSuppliers] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    void api.items().then(setItems)
    void api.suppliers().then(setSuppliers)
  }, [])

  const addLine = () => setLines((ls) => [...ls, { key: Date.now(), item_id: null, item_name: '', specification: '', qty: 1, uom: 'EA' }])
  const removeLine = (key: number) => setLines((ls) => ls.filter((l) => l.key !== key))
  const updateLine = (key: number, field: string, value: any) => {
    setLines((ls) => ls.map((l) => {
      if (l.key !== key) return l
      const updated = { ...l, [field]: value }
      if (field === 'item_id' && value) {
        const it = items.find((i) => i.id === value)
        if (it) { updated.item_name = it.name; updated.specification = it.specification || '' }
      }
      return updated
    }))
  }

  const onItemPicked = (key: number, itemId: string | null, picked?: Item | null) => {
    if (!itemId) {
      updateLine(key, 'item_id', null)
      return
    }
    if (picked && !items.find((i) => i.id === itemId)) {
      setItems((prev) => [...prev, picked])
    }
    setLines((ls) => ls.map((l) => {
      if (l.key !== key) return l
      const it = picked ?? items.find((i) => i.id === itemId)
      if (!it) return { ...l, item_id: itemId }
      return { ...l, item_id: itemId, item_name: it.name, specification: it.specification || '', uom: it.uom || l.uom }
    }))
  }

  const onSubmit = async (asDraft: boolean) => {
    try {
      const values = await form.validateFields()
      if (lines.length === 0 || !lines.some((l) => l.item_name)) { void message.error(t('validation.at_least_one_item')); return }
      if (selectedSuppliers.length === 0) { void message.error(t('validation.at_least_one_supplier')); return }
      setSubmitting(true)
      const { data: rfq } = await client.post('/rfqs', {
        title: values.title,
        deadline: values.deadline?.format('YYYY-MM-DD') ?? null,
        notes: values.notes,
        items: lines.filter((l) => l.item_name).map((l) => ({ item_id: l.item_id, item_name: l.item_name, specification: l.specification, qty: l.qty, uom: l.uom })),
        supplier_ids: selectedSuppliers,
      })
      if (!asDraft) {
        await client.post(`/rfqs/${rfq.id}/send`)
        void message.success(t('message.rfq_sent'))
      } else {
        void message.success(t('message.rfq_saved'))
      }
      navigate(`/rfqs/${rfq.id}`)
    } catch (e) {
      void message.error(extractError(e).detail || t('error.create_failed'))
    } finally { setSubmitting(false) }
  }

  return (
    <Space direction="vertical" size={20} style={{ width: '100%' }}>
      <PageHeader title={t('rfq.new')} />
      <Card>
        <Form form={form} layout="vertical" requiredMark={micaRequiredMark}>
          <FormSection index="01" title={t('rfq.section_info', '询价基本信息')}>
            <Row gutter={16}>
              <Col xs={24} md={16}>
                <Form.Item
                  label={t('field.title')}
                  name="title"
                  tooltip={{ title: t('rfq.title_help'), icon: <QuestionCircleOutlined /> }}
                  rules={[{ required: true }]}
                >
                  <Input placeholder={t('rfq.title_placeholder')} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item
                  label={t('field.deadline')}
                  name="deadline"
                  tooltip={{ title: t('rfq.deadline_help'), icon: <QuestionCircleOutlined /> }}
                >
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item label={t('field.notes')} name="notes" style={{ marginBottom: 0 }}>
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} placeholder={t('rfq.notes_help')} />
            </Form.Item>
          </FormSection>

          <FormSection index="02" title={t('rfq.rfq_items')} description={t('rfq.items_help')}>
            {lines.map((l) => (
              <Row key={l.key} gutter={[10, 8]} style={{ marginBottom: 8 }} align="middle">
                <Col xs={24} md={10}>
                  <ItemPickerWithCreate
                    placeholder={t('placeholder.select_item')}
                    value={l.item_id ?? undefined}
                    onChange={(v, picked) => onItemPicked(l.key, v, picked)}
                  />
                </Col>
                <Col xs={12} md={4}>
                  <InputNumber
                    min={0.0001}
                    value={l.qty}
                    onChange={(v) => updateLine(l.key, 'qty', Number(v ?? 1))}
                    addonAfter={l.uom}
                    style={{ width: '100%' }}
                  />
                </Col>
                <Col xs={10} md={8}>
                  <Input
                    value={l.specification}
                    onChange={(e) => updateLine(l.key, 'specification', e.target.value)}
                    placeholder={t('rfq.spec_placeholder')}
                  />
                </Col>
                <Col xs={2} md={2} style={{ textAlign: 'right' }}>
                  <Button
                    type="text"
                    danger
                    disabled={lines.length <= 1}
                    icon={<DeleteOutlined />}
                    onClick={() => removeLine(l.key)}
                  />
                </Col>
              </Row>
            ))}
            <Button type="dashed" icon={<PlusOutlined />} onClick={addLine} block style={{ height: 36 }}>
              {t('rfq.add_item')}
            </Button>
          </FormSection>

          <FormSection index="03" title={t('rfq.invited_suppliers')} description={t('rfq.suppliers_help')}>
            <Select
              mode="multiple"
              style={{ width: '100%' }}
              placeholder={t('rfq.select_suppliers')}
              value={selectedSuppliers}
              onChange={setSelectedSuppliers}
              options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
              showSearch
              optionFilterProp="label"
            />
          </FormSection>
        </Form>
      </Card>

      <StickyFormBar>
        <Button type="text" onClick={() => navigate('/rfqs')}>
          {t('button.cancel')}
        </Button>
        <Button onClick={() => void onSubmit(true)} loading={submitting}>
          {t('rfq.save_draft')}
        </Button>
        <Button type="primary" onClick={() => void onSubmit(false)} loading={submitting}>
          {t('rfq.save_and_send')}
        </Button>
      </StickyFormBar>
    </Space>
  )
}
