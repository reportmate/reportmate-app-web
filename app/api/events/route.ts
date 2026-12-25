import { NextResponse } from 'next/server';
import { getInternalApiHeaders } from '@/lib/api-auth'

// Cache for API responses (30 second cache)
let eventsCache: NormalizedEvent[] = []
let eventsCacheTimestamp: number = 0
const EVENTS_CACHE_DURATION = 30 * 1000 // 30 seconds

interface RawEvent {
  id: string
  // Container Apps API fields (new)
  deviceId?: string
  serialNumber?: string
  deviceName?: string
  assetTag?: string
  eventType?: string
  timestamp?: string
  details?: Record<string, unknown>
  message?: string
  platform?: string
  // Legacy Azure Functions fields (for compatibility)
  device?: string
  device_id?: string
  kind?: string
  ts?: string
  payload?: Record<string, unknown>
}

interface NormalizedEvent {
  id: string
  device: string
  deviceName?: string  // Enhanced with actual device name
  assetTag?: string
  platform?: string
  kind: string
  ts: string
  message?: string  // User-friendly message from the database
  payload: Record<string, unknown>
}

// Function to get device names for events enrichment - now uses shared utility

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const limitParam = searchParams.get('limit')
    const offsetParam = searchParams.get('offset')
    const startDateParam = searchParams.get('startDate')
    const endDateParam = searchParams.get('endDate')
    const typeParam = searchParams.get('type')
    const limit = limitParam ? parseInt(limitParam, 10) : 1000
    const offset = offsetParam ? parseInt(offsetParam, 10) : 0
    
    // Validate parameters  
    const validLimit = Math.min(Math.max(limit, 1), 1000) // Between 1 and 1000 events
    const validOffset = Math.max(offset, 0) // Non-negative offset
    
    // Validate type parameter — supports single value or comma-separated list
    const VALID_TYPES = ['success', 'warning', 'error', 'info', 'system']
    let validType: string | null = null
    if (typeParam) {
      const parts = typeParam.split(',').map(t => t.trim().toLowerCase()).filter(t => VALID_TYPES.includes(t))
      if (parts.length > 0) {
        validType = parts.join(',')
      }
    }
    
    // Validate and format date parameters
    let validStartDate = null
    let validEndDate = null
    if (startDateParam) {
      try {
        validStartDate = new Date(startDateParam).toISOString()
      } catch (parseError) {
        console.warn('[EVENTS API] Invalid startDate parameter:', startDateParam, parseError)
      }
    }
    if (endDateParam) {
      try {
        validEndDate = new Date(endDateParam).toISOString()
      } catch (parseError) {
        console.warn('[EVENTS API] Invalid endDate parameter:', endDateParam, parseError)
      }
    }
    
    const timestamp = new Date().toISOString()
    
    // Get API base URL (consistent with other routes)
    const apiBaseUrl = process.env.API_BASE_URL
    
    if (!apiBaseUrl) {
      console.error('[EVENTS API] API_BASE_URL environment variable not configured')
      return NextResponse.json({
        error: 'Configuration error',
        details: 'API_BASE_URL environment variable not configured'
      }, { status: 500 })
    }

    // Determine if running on localhost
    const _isLocalhost = request.headers.get('host')?.includes('localhost') || request.headers.get('host')?.includes('127.0.0.1')

    // Use shared authentication headers
    const headers = getInternalApiHeaders()
    headers['Content-Type'] = 'application/json'

    // For pagination with date filters, we need fresh data each time
    // Only use cache for unfiltered, first-page requests (dashboard)
    // A fetch made because the change stream said there is something new must
    // not be answered from the copy taken before it.
    const live = searchParams.get('live') === '1'
    const shouldCache = validLimit <= 1000 && validOffset === 0 && !validStartDate && !validEndDate && !validType
    
    if (shouldCache && !live) {
      // Check cache first - but only for dashboard requests
      const now = Date.now()
      if (eventsCache.length > 0 && 
          (now - eventsCacheTimestamp) < EVENTS_CACHE_DURATION && 
          validLimit <= eventsCache.length) {
                const limitedEvents = eventsCache.slice(0, validLimit)
        return NextResponse.json({
          success: true,
          events: limitedEvents,
          totalEvents: eventsCache.length, // Frontend expects totalEvents field
          count: limitedEvents.length
        }, {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Pragma': 'no-cache',
            'X-Fetched-At': new Date(eventsCacheTimestamp).toISOString(),
            'X-Data-Source': 'in-memory-cache',
            'X-Event-Limit': validLimit.toString()
          }
        })
      }
    }

            
    // Valid event categories - filter out everything else
    const VALID_EVENT_KINDS = ['system', 'info', 'error', 'warning', 'success', 'data_collection'];

    // Try Azure Functions API with pagination and date filtering support
    try {
      // Build query parameters
      const queryParams = new URLSearchParams()
      queryParams.append('limit', validLimit.toString())
      queryParams.append('offset', validOffset.toString())
      if (validStartDate) queryParams.append('startDate', validStartDate)
      if (validEndDate) queryParams.append('endDate', validEndDate)
      if (validType) queryParams.append('type', validType)
      
      const queryString = queryParams.toString()
      const apiUrl = `${apiBaseUrl}/api/v1/events?${queryString}`
      
            
      // Use longer timeout (15 seconds) for Azure Functions
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000); // 15 second timeout
      
      const response = await fetch(apiUrl, {
        method: 'GET',
        headers,
        cache: 'no-store', // Ensure fresh data for pagination
        signal: controller.signal
      });
      
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json();
                        
        // Filter events to only include valid categories and normalize field names
        // Handle both response formats: {success: true, events: []} or {events: [], total: N}
        const eventsArray = data.events || (Array.isArray(data) ? data : [])
        
        if (Array.isArray(eventsArray) && eventsArray.length > 0) {
          // FastAPI now includes device names with JOIN - no need to enrich here!
          const normalizedEvents = eventsArray.map((event: RawEvent): NormalizedEvent => {
            // Handle both Container Apps API and legacy Azure Functions field names
            const deviceSerial = event.serialNumber || event.device || event.device_id || 'unknown'
            const deviceName = event.deviceName || deviceSerial  // Already included from FastAPI JOIN
            
            return {
              id: event.id,
              device: deviceSerial,  // Keep original serial for compatibility
              deviceName: deviceName,  // Device name from FastAPI (no additional lookup needed!)
              assetTag: event.assetTag,
              platform: event.platform,
              kind: event.eventType || event.kind || 'unknown',
              ts: event.timestamp || event.ts || new Date().toISOString(),
              message: event.message,  // Include user-friendly message from database
              payload: event.details || event.payload || {}
            }
          })
          
          const filteredEvents = normalizedEvents.filter((event: NormalizedEvent) => 
            VALID_EVENT_KINDS.includes(event.kind?.toLowerCase())
          );
          
                              
          const filteredData = {
            success: true, // Always include success field for frontend compatibility
            events: filteredEvents,
            totalEvents: data.total || data.count || filteredEvents.length, // Handle both total and count fields
            count: filteredEvents.length
          };
          
          // Cache the normalized events only for dashboard requests
          if (shouldCache) {
            eventsCache = filteredEvents
            eventsCacheTimestamp = Date.now()
          }
          
                              
          return NextResponse.json(filteredData, {
            headers: {
              'Cache-Control': 'no-store, no-cache, must-revalidate',
              'Pragma': 'no-cache',
              'X-Fetched-At': timestamp,
              'X-Data-Source': 'azure-functions',
              'X-Event-Limit': validLimit.toString()
            }
          });
        }
        
        return NextResponse.json(data);
      } else {
        console.error('[EVENTS API] Azure Functions API error:', response.status, response.statusText);
        try {
          const errorText = await response.text();
          console.error('[EVENTS API] Error details:', errorText);
        } catch {
          console.error('[EVENTS API] Could not read error body');
        }
        // Fall through to local fallback
      }
    } catch (fetchError) {
      if (fetchError instanceof Error) {
        if (fetchError.name === 'AbortError') {
                  } else {
                  }
      } else {
              }
      // Fall through to direct database query
    }

    // Try direct database query as backup
        
    try {
      // TODO: Implement direct database query here
            return NextResponse.json(
        { error: 'Azure Functions API unavailable and direct database fallback not implemented' },
        { status: 503 }
      );
    } catch (error) {
      console.error('[EVENTS API] Database query failed:', error);
      return NextResponse.json(
        { error: 'Service temporarily unavailable - both Azure Functions and database failed' },
        { status: 503 }
      );
    }
  } catch (error) {
    console.error('[EVENTS API] Error fetching events:', error);
    return NextResponse.json(
      { error: 'Failed to fetch events' },
      { status: 500 }
    );
  }
}
