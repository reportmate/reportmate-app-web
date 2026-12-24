import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-roles'

export async function GET(request: NextRequest) {
  const guard = await requireAdmin(request)
  if (guard instanceof NextResponse) return guard

  const envCheck = {
    NODE_ENV: process.env.NODE_ENV,
    AZURE_AD_CLIENT_ID: process.env.AZURE_AD_CLIENT_ID ? 'SET' : 'MISSING',
    AZURE_AD_CLIENT_SECRET: process.env.AZURE_AD_CLIENT_SECRET ? 'SET' : 'MISSING',
    AZURE_AD_TENANT_ID: process.env.AZURE_AD_TENANT_ID ? 'SET' : 'MISSING',
    NEXTAUTH_URL: process.env.NEXTAUTH_URL ? 'SET' : 'MISSING',
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET ? 'SET' : 'MISSING',
    AUTH_TRUST_HOST: process.env.AUTH_TRUST_HOST
  }
  
    
  // Try to import and check the auth configuration
  try {
    const { authOptions } = await import('@/lib/auth')
        
    // Check if providers are available
    const providers = authOptions.providers
        
    return NextResponse.json({
      success: true,
      environment: envCheck,
      providersCount: providers?.length || 0,
      message: 'Auth configuration loaded successfully'
    })
  } catch (error) {
    console.error('[TEST-AUTH] Error loading auth configuration:', error)
    return NextResponse.json({
      success: false,
      environment: envCheck,
      message: 'Failed to load auth configuration'
    }, { status: 500 })
  }
}