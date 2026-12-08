export class RequestError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function request<T>(url: string, payload?: unknown, tag?: string): Promise<T> {
  const response = await fetch(url, payload === undefined ? {cache:'no-store'} : {
    method:'POST', headers:{'content-type':'application/json', ...(tag ? {'If-Match':'"' + tag + '"'} : {})},
    body:JSON.stringify(payload),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new RequestError(typeof data?.detail === 'string' ? data.detail :
    '操作暂时无法完成，请检查本地服务后重试。', response.status);
  return data as T;
}
