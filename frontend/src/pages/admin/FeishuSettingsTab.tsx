import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Button,
  Card,
  Divider,
  Form,
  Input,
  Radio,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd'
import { CopyOutlined } from '@ant-design/icons'
import { client } from '@/api/client'
import { MonoId } from '@/components/ui/Mono'

const { Title, Text } = Typography

interface FeishuSettings {
  enabled: boolean
  app_id: string
  app_secret: string
  app_secret_masked?: string
  approval_code: string
  notify_on_pr: boolean
  notify_on_approval: boolean
  notify_on_po: boolean
  notify_on_payment: boolean
  notify_on_contract_expiry: boolean
  payment_workflow: boolean
  approval_provider?: 'direct' | 'pam_gateway'
  pam_gateway_base_url?: string
  pam_gateway_expected_upn?: string
  pam_gateway_refresh_token?: string
  pam_gateway_has_refresh_token?: boolean
  pam_gateway_access_expires_at?: number
  pam_gateway_callback_url?: string
}

interface GatewayTestResult {
  ok: boolean
  upn: string
  permissions: string[]
  flows: { approval_code: string; approval_name: string }[]
  subscriptions: { id: number; approval_code: string; receive_url: string; active: number }[]
  definition_ok: boolean
  definition_name: string
  latency_ms: number
  error: string | null
}

function ToggleRow({
  checked,
  onChange,
  label,
  desc,
}: {
  checked?: boolean
  onChange?: (v: boolean) => void
  label: string
  desc: string
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start' }}>
      <Switch checked={checked} onChange={onChange} style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ marginLeft: 8 }}>
        <Text>{label}</Text>
        {desc && <div style={{ color: 'var(--color-text-tertiary)', fontSize: 12 }}>{desc}</div>}
      </div>
    </div>
  )
}

export const FeishuSettingsTab: React.FC = () => {
  const { t } = useTranslation()
  const [form] = Form.useForm()
  const [initialValues, setInitialValues] = useState<FeishuSettings | null>(null)
  const [formKey, setFormKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testingGw, setTestingGw] = useState(false)
  const [gwResult, setGwResult] = useState<GatewayTestResult | null>(null)
  const [subscribing, setSubscribing] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const watchedProvider = Form.useWatch('approval_provider', form)

  const loadSettings = () => {
    client
      .get<FeishuSettings>('/admin/feishu/settings')
      .then(({ data }) => {
        setInitialValues(data)
        setEnabled(data.enabled)
        setFormKey((k) => k + 1)
      })
      .catch((error) => {
        console.error('Failed to fetch feishu settings', error)
      })
  }

  useEffect(() => {
    loadSettings()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSave = async () => {
    try {
      setSaving(true)
      const values = await form.validateFields()
      const { data } = await client.put<FeishuSettings>('/admin/feishu/settings', values)
      setInitialValues(data)
      setEnabled(data.enabled)
      form.setFieldValue('pam_gateway_refresh_token', '')
      message.success(t('feishu.save_success', 'Settings saved successfully'))
    } catch (error: any) {
      const detail = error?.response?.data?.detail || error?.message || 'Unknown error'
      message.error(`${t('feishu.save_failed', 'Failed to save settings')}: ${detail}`)
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    try {
      setTesting(true)
      const { data } = await client.post<{ success: boolean; error?: string | null }>('/admin/feishu/test')
      if (data.success) {
        message.success(t('feishu.test_success', 'Connection successful'))
      } else {
        message.error(`${t('feishu.test_failed', 'Connection failed')}: ${data.error || ''}`)
      }
    } catch (error: any) {
      const detail = error?.response?.data?.detail || error?.message || 'Unknown error'
      message.error(`${t('feishu.test_failed', 'Connection failed')}: ${detail}`)
    } finally {
      setTesting(false)
    }
  }

  const handleTestGateway = async () => {
    try {
      setTestingGw(true)
      const values = form.getFieldsValue([
        'pam_gateway_base_url',
        'pam_gateway_refresh_token',
        'approval_code',
      ])
      const { data } = await client.post<GatewayTestResult>('/admin/feishu/test-gateway', {
        base_url: values.pam_gateway_base_url || undefined,
        refresh_token: values.pam_gateway_refresh_token || undefined,
        approval_code: values.approval_code || undefined,
      })
      setGwResult(data)
      if (data.ok) {
        message.success(t('feishu.gw_test_success', 'PAM Gateway connection verified'))
      } else {
        message.error(`${t('feishu.gw_test_failed', 'PAM Gateway test failed')}: ${data.error || ''}`)
      }
    } catch (error: any) {
      const detail = error?.response?.data?.detail || error?.message || 'Unknown error'
      message.error(`${t('feishu.gw_test_failed', 'PAM Gateway test failed')}: ${detail}`)
    } finally {
      setTestingGw(false)
    }
  }

  const handleSubscribe = async () => {
    try {
      setSubscribing(true)
      const { data } = await client.post<{ already_subscribed: boolean }>(
        '/admin/feishu/subscribe-approval',
      )
      message.success(
        data.already_subscribed
          ? t('feishu.subscribe_already', 'Already subscribed')
          : t('feishu.subscribe_success', 'Subscribed to approval events'),
      )
    } catch (error: any) {
      const detail = error?.response?.data?.detail || error?.message || 'Unknown error'
      message.error(`${t('feishu.subscribe_failed', 'Subscribe failed')}: ${detail}`)
    } finally {
      setSubscribing(false)
    }
  }

  if (!initialValues) {
    return (
      <div style={{ textAlign: 'center', padding: '40px 0' }}>
        <Spin size="large" />
      </div>
    )
  }

  const provider = watchedProvider || initialValues.approval_provider || 'direct'
  const callbackUrl = initialValues.pam_gateway_callback_url || ''

  return (
    <div className="feishu-settings-tab">
      <Form
        key={formKey}
        form={form}
        layout="vertical"
        initialValues={initialValues}
        onValuesChange={(changed) => {
          if (typeof changed.enabled === 'boolean') {
            setEnabled(changed.enabled)
          }
        }}
      >
        <Card
          title={
            <Space>
              <Title level={4} style={{ margin: 0 }}>
                {t('feishu.title', 'Feishu Integration')}
              </Title>
            </Space>
          }
          extra={
            <Space>
              <Text>{t('common.enabled', 'Enabled')}</Text>
              <Form.Item name="enabled" valuePropName="checked" noStyle>
                <Switch />
              </Form.Item>
            </Space>
          }
        >
          <div style={{ opacity: enabled ? 1 : 0.6, pointerEvents: enabled ? 'auto' : 'none' }}>
            <Title level={5}>{t('feishu.credentials', 'Application Credentials')}</Title>
            <Card size="small" style={{ marginBottom: 24 }}>
              <Form.Item
                name="app_id"
                label={t('feishu.app_id', 'App ID')}
                tooltip={t('feishu.app_id_help', 'The App ID from Feishu Developer Console')}
                rules={[{ required: enabled, message: t('common.required', 'Required') }]}
              >
                <Input placeholder="cli_..." />
              </Form.Item>
              <Form.Item
                name="app_secret"
                label={t('feishu.app_secret', 'App Secret')}
                tooltip={t('feishu.app_secret_help', 'The App Secret from Feishu Developer Console')}
              >
                <Input.Password
                  placeholder={initialValues.app_secret_masked || '••••••••••••••••'}
                />
              </Form.Item>
              <Form.Item
                name="approval_code"
                label={t('feishu.approval_code', 'Approval Code')}
                tooltip={t('feishu.approval_code_help', 'The Approval Definition Code for PRs')}
              >
                <Input placeholder="C2..." />
              </Form.Item>
            </Card>

            <Title level={5}>{t('feishu.notifications', 'Notification Settings')}</Title>
            <Card size="small" style={{ marginBottom: 24 }}>
              <Space direction="vertical" style={{ width: '100%' }}>
                <Form.Item name="notify_on_pr" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <ToggleRow
                    label={t('feishu.notify_on_pr', 'PR Submitted')}
                    desc={t('feishu.notify_on_pr_desc', 'Notify approvers when a PR is submitted')}
                  />
                </Form.Item>
                <Form.Item
                  name="notify_on_approval"
                  valuePropName="checked"
                  style={{ marginBottom: 0 }}
                >
                  <ToggleRow
                    label={t('feishu.notify_on_approval', 'Approval Decided')}
                    desc={t(
                      'feishu.notify_on_approval_desc',
                      'Notify requester when PR is approved or rejected',
                    )}
                  />
                </Form.Item>
                <Form.Item name="notify_on_po" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <ToggleRow
                    label={t('feishu.notify_on_po', 'PO Created')}
                    desc={t(
                      'feishu.notify_on_po_desc',
                      'Notify buyer and requester when PO is created',
                    )}
                  />
                </Form.Item>
                <Form.Item
                  name="notify_on_payment"
                  valuePropName="checked"
                  style={{ marginBottom: 0 }}
                >
                  <ToggleRow
                    label={t('feishu.notify_on_payment', 'Payment Pending')}
                    desc={t('feishu.notify_on_payment_desc', 'Notify finance when payment is pending')}
                  />
                </Form.Item>
                <Form.Item
                  name="notify_on_contract_expiry"
                  valuePropName="checked"
                  style={{ marginBottom: 0 }}
                >
                  <ToggleRow
                    label={t('feishu.notify_on_contract_expiry', 'Contract Expiring')}
                    desc={t(
                      'feishu.notify_on_contract_expiry_desc',
                      'Notify owner and manager when contract is expiring',
                    )}
                  />
                </Form.Item>
              </Space>
            </Card>

            <Title level={5}>{t('feishu.payment_workflow', 'Payment Workflow')}</Title>
            <Card size="small" style={{ marginBottom: 24 }}>
              <Space direction="vertical" style={{ width: '100%' }} size={14}>
                <Form.Item name="payment_workflow" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <ToggleRow
                    label={t(
                      'feishu.payment_workflow_desc',
                      'Enable Feishu Approval Workflow for Payments',
                    )}
                    desc=""
                  />
                </Form.Item>

                <Form.Item
                  name="approval_provider"
                  label={t('feishu.approval_provider', '审批接口通道')}
                  tooltip={t(
                    'feishu.approval_provider_help',
                    '仅影响审批流接口，IM 通知与交互卡片按钮继续使用原自建应用',
                  )}
                  style={{ marginBottom: 4 }}
                >
                  <Radio.Group>
                    <Radio value="direct">
                      {t('feishu.provider_direct', '直连原飞书应用')}
                    </Radio>
                    <Radio value="pam_gateway">
                      {t('feishu.provider_pam_gateway', 'IT Feishu PAM Gateway')}
                    </Radio>
                  </Radio.Group>
                </Form.Item>

                {provider === 'pam_gateway' && (
                  <Card
                    size="small"
                    type="inner"
                    title={t('feishu.pam_gateway_section', 'Feishu PAM Gateway 配置')}
                  >
                    <Form.Item
                      name="pam_gateway_base_url"
                      label={t('feishu.gw_base_url', 'Gateway Base URL')}
                      tooltip={t(
                        'feishu.gw_base_url_help',
                        'IT 部门提供的 Feishu PAM Gateway HTTPS 地址',
                      )}
                    >
                      <Input placeholder="https://feishu-pam-gw.example.com" />
                    </Form.Item>
                    <Form.Item
                      name="pam_gateway_expected_upn"
                      label={t('feishu.gw_expected_upn', 'Expected Callback UPN')}
                      tooltip={t(
                        'feishu.gw_expected_upn_help',
                        '校验网关回调 Bearer token 时必须匹配的账号 UPN（留空将拒收所有回调）',
                      )}
                    >
                      <Input placeholder="user@example.com" />
                    </Form.Item>
                    <Form.Item
                      name="pam_gateway_refresh_token"
                      label={t('feishu.gw_refresh_token', 'Refresh Token')}
                      tooltip={t(
                        'feishu.gw_refresh_token_help',
                        '初始或轮换使用的 OAuth Refresh Token；已加密保存在数据库，留空保持不变',
                      )}
                      extra={
                        initialValues.pam_gateway_has_refresh_token ? (
                          <Tag color="success">
                            {t('feishu.gw_token_configured', '已安全加密存储')}
                          </Tag>
                        ) : (
                          <Tag color="warning">
                            {t('feishu.gw_token_missing', '尚未导入 Refresh Token')}
                          </Tag>
                        )
                      }
                    >
                      <Input.Password
                        placeholder={
                          initialValues.pam_gateway_has_refresh_token
                            ? t('feishu.gw_token_keep_placeholder', '已配置（留空保持不变）')
                            : t('feishu.gw_token_enter_placeholder', '粘贴初始 refresh_token')
                        }
                      />
                    </Form.Item>
                    {callbackUrl && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--color-border-hairline)',
                          marginBottom: 12,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                            {t('feishu.gw_callback_url', '事件订阅回调 URL（提供给 IT）')}
                          </Text>
                          <MonoId>{callbackUrl}</MonoId>
                        </div>
                        <Button
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => {
                            void navigator.clipboard.writeText(callbackUrl)
                            message.success(t('message.copied', 'Copied'))
                          }}
                        />
                      </div>
                    )}
                    <Space>
                      <Button onClick={handleTestGateway} loading={testingGw} size="small">
                        {t('feishu.gw_test_btn', '测试 PAM Gateway 连接')}
                      </Button>
                    </Space>
                    {gwResult && (
                      <Alert
                        style={{ marginTop: 12 }}
                        type={gwResult.ok ? 'success' : 'error'}
                        showIcon
                        message={
                          gwResult.ok
                            ? `${t('feishu.gw_test_ok_summary', '连接正常')} · UPN: ${gwResult.upn} (${gwResult.latency_ms}ms)`
                            : `${t('feishu.gw_test_failed', 'PAM Gateway test failed')}: ${gwResult.error}`
                        }
                        description={
                          gwResult.ok ? (
                            <div style={{ fontSize: 12 }}>
                              <div>
                                {t('feishu.gw_perms_label', 'Permissions')}:{' '}
                                {gwResult.permissions.join(', ') || '—'}
                              </div>
                              <div>
                                {t('feishu.gw_def_label', 'Template')}:{' '}
                                {gwResult.definition_ok ? gwResult.definition_name : '—'} ·{' '}
                                {t('feishu.gw_subs_label', 'Active Subscriptions')}:{' '}
                                {gwResult.subscriptions.filter((s) => s.active === 1).length}
                              </div>
                            </div>
                          ) : undefined
                        }
                      />
                    )}
                  </Card>
                )}

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t(
                      'feishu.subscribe_approval_desc',
                      'Register event push for payment approval template',
                    )}
                  </Text>
                  <Button
                    size="small"
                    onClick={handleSubscribe}
                    loading={subscribing}
                    disabled={!enabled}
                  >
                    {provider === 'pam_gateway'
                      ? t('feishu.verify_gw_subscription', '校验网关事件订阅')
                      : t('feishu.subscribe_approval', 'Subscribe Approval Events')}
                  </Button>
                </div>
              </Space>
            </Card>

            <Divider />
            <Space>
              <Button onClick={handleTest} loading={testing} disabled={!enabled}>
                {t('feishu.test_connection', 'Test Connection')}
              </Button>
              <Button type="primary" onClick={handleSave} loading={saving}>
                {t('feishu.save', 'Save Settings')}
              </Button>
            </Space>
          </div>
        </Card>
      </Form>
    </div>
  )
}
