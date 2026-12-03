export async function request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch('/api' + path, {method, headers: body === undefined ? {} : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)})
  const data = await response.json()
  if (!response.ok) {
    const detail = Array.isArray(data.detail)
      ? data.detail.map((issue: {loc: string[]; msg: string}) => `${issue.loc.slice(1).join(' › ')} · ${issue.msg}`).join('\n')
      : data.detail
    throw new Error(detail || 'Solicitud rechazada por el controlador.')
  }
  return data as T
}

export function download(name: string, data: string, mime: string) {
  const url = URL.createObjectURL(new Blob([data], {type: mime}))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
