const API_ROOT = import.meta.env.VITE_API_ROOT || '/connector/v1/demo'

// A connector for physical devices requires an API key. It stays in this tab and is never written to disk.
let apiKey = ''
export const setApiKey = (value: string) => { apiKey = value.trim() }
export class UnauthorizedError extends Error {}

export async function api<T>(path = '', options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_ROOT}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(apiKey ? { 'X-API-Key': apiKey } : {}), ...(options.headers || {}) },
  })
  const payload = await response.json().catch(() => null)
  if (response.status === 401) throw new UnauthorizedError(apiKey ? '访问密钥不对，请重新输入' : '这个连接器需要访问密钥')
  if (!response.ok) throw new Error(payload?.error?.message || `接口请求失败（${response.status}）`)
  return payload.data as T
}

export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) })
