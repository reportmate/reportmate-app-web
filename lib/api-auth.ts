/**
 * API Authentication Utilities
 * 
 * AUTHENTICATION ARCHITECTURE:
 * - X-Internal-Secret: For container-to-container auth (frontend → FastAPI)
 * - X-Client-Passphrase / X-API-PASSPHRASE: For Windows/Mac clients ONLY
 * 
 * FastAPI requires authentication for ALL requests. The priority is:
 * 1. REPORTMATE_API_KEY (an API key with the read scope)
 * 2. API_INTERNAL_SECRET (production container-to-container)
 * 3. REPORTMATE_PASSPHRASE (local development fallback)
 *
 * Writes go through getUserApiHeaders in api-token.ts instead.
 */

/**
 * Get authentication headers for internal API requests.
 * Must include X-Internal-Secret for container-to-container communication.
 */
export function getInternalApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'User-Agent': 'ReportMate-Frontend/1.0',
    'Content-Type': 'application/json'
  }
  
  // Priority 1: a scoped key, so that reads need no full-access secret
  if (process.env.REPORTMATE_API_KEY) {
    headers['X-API-Key'] = process.env.REPORTMATE_API_KEY
    return headers
  }

  // Priority 2: Internal secret for container-to-container authentication
  // This is the REQUIRED method for production - shared secret between containers
  if (process.env.API_INTERNAL_SECRET) {
    headers['X-Internal-Secret'] = process.env.API_INTERNAL_SECRET
    return headers
  }
  
  // Priority 3: Passphrase authentication (for local development)
  if (process.env.REPORTMATE_PASSPHRASE) {
    headers['X-API-PASSPHRASE'] = process.env.REPORTMATE_PASSPHRASE
    console.log('[API-AUTH] Using REPORTMATE_PASSPHRASE for authentication (dev mode)')
    return headers
  }
  
  // Fallback: No auth headers - will result in 401 from FastAPI
  console.warn('[API-AUTH] WARNING: No REPORTMATE_API_KEY, API_INTERNAL_SECRET or REPORTMATE_PASSPHRASE configured!')
  return headers
}

/**
 * Get the API base URL for server-side calls.
 * 
 * @returns The API base URL or null if not configured
 */
export function getApiBaseUrl(): string | null {
  return process.env.API_BASE_URL || null
}

/**
 * Verify that API configuration is complete.
 * 
 * @throws Error if required configuration is missing
 */
export function validateApiConfig(): void {
  if (!process.env.API_BASE_URL) {
    throw new Error('API_BASE_URL environment variable is not configured')
  }
  
  // In production, require either internal secret or passphrase
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.REPORTMATE_API_KEY && !process.env.API_INTERNAL_SECRET && !process.env.REPORTMATE_PASSPHRASE) {
      console.warn('[API-AUTH] Production environment without API authentication configured')
    }
  }
}

/**
 * Make an authenticated fetch request to the internal API.
 * 
 * @param endpoint The API endpoint path (e.g., '/api/devices')
 * @param options Additional fetch options
 * @returns Fetch Response
 */
export async function fetchFromApi(
  endpoint: string, 
  options: RequestInit = {}
): Promise<Response> {
  const apiBaseUrl = getApiBaseUrl()
  
  if (!apiBaseUrl) {
    throw new Error('API_BASE_URL environment variable is not configured')
  }
  
  const url = `${apiBaseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`
  const headers = {
    ...getInternalApiHeaders(),
    ...(options.headers || {})
  }
  
  return fetch(url, {
    ...options,
    cache: 'no-store',
    headers
  })
}
