export interface SystemInfo {
  name: string
  version: string
  runtime: string
  workspace: string
  simulation_only: boolean
  repository: string
  mirror: string
  metrics: { devices: number; online: number; simulations: number; tasks: number; running: number; unknown: number }
  boundaries: string[]
}
export interface Device {
  device_id: string
  name: string
  device_class: string
  vendor?: string
  model?: string
  firmware_version?: string
  profile_id: string
  adapter_id: string
  simulation: boolean
  gate_state: string
  health: string
  data_level: string
  capabilities?: string[]
  unsupported?: string[]
  telemetry_age_ms?: number | null
  telemetry?: { position?: { latitude: number; longitude: number; altitude_m?: number }; battery_percent?: number; observed_at?: string; [field: string]: unknown } | null
}
export interface AdapterManifest {
  id: string
  name: string
  vendor: string
  protocol: string
  version: string
  status: string
  live: boolean
  capabilities: string[]
  actions?: string[]
  unsupported?: string[]
  vendor_integration?: string
  evidence?: string
}
export interface Task {
  tenant_id: string
  transaction_id: string
  source: string
  action: string
  device_id: string
  state: string
  duplicate?: boolean
  simulation: boolean
  adapter_id: string
  created_at: string
  updated_at: string
  request: { payload: Record<string, unknown>; lease_id?: string }
  result?: { evidence_id?: string; evidence_type?: string; acceptance?: { notice?: string; vendor_message?: unknown } } | null
}
export interface AuditItem {
  id: number
  event_type: string
  entity_id: string
  transaction_id?: string
  payload: Record<string, unknown>
  created_at: string
}
export interface DashboardData {
  system: SystemInfo
  devices: Device[]
  adapters: AdapterManifest[]
  tasks: Task[]
  audit: AuditItem[]
}
