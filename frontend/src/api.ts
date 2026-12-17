const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:5131'

// The browser manages the HttpOnly cookie. The custom header requires a trusted CORS preflight.
export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers,
      'X-MTG-Session': 'browser',
    },
  })

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/api/auth/'))
      window.dispatchEvent(new Event('mtg-session-expired'))
    const text = await response.text()
    throw new Error(text || (response.status === 429 ? 'Too many attempts. Please try again later.' : 'Request failed.'))
  }
  if (response.status === 204) return undefined as T
  return await response.json() as T
}
