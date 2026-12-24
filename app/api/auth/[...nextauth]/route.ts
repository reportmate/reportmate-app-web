import NextAuth from "next-auth"
import AzureADProvider from "next-auth/providers/azure-ad"
import type { NextAuthOptions } from "next-auth"
import { activeRoles, rolesFromIdToken } from "../../../../lib/auth-roles"
import { apiScope, currentApiTokens } from "../../../../lib/api-token"

// Build authOptions at module level but defer provider creation
const authOptions: NextAuthOptions = {
  providers: [
    AzureADProvider({
      clientId: process.env.AZURE_AD_CLIENT_ID!,
      clientSecret: process.env.AZURE_AD_CLIENT_SECRET!,
      tenantId: process.env.AZURE_AD_TENANT_ID!,
      // Claims come from the verified ID token, never the userinfo endpoint.
      idToken: true,
      authorization: {
        params: {
          // With an API scope set, sign-in also returns an access token for
          // the API and a refresh token to renew it.
          scope: ["openid profile email", apiScope() && `offline_access ${apiScope()}`]
            .filter(Boolean).join(" ")
        }
      },
      profile(profile) {
        return {
          id: profile.sub,
          name: profile.name,
          email: profile.email || profile.preferred_username,
          image: profile.picture,
        }
      }
    })
  ],
  pages: {
    signIn: '/auth/signin',
    error: '/auth/error'
  },
  session: {
    strategy: 'jwt' as const,
    maxAge: 24 * 60 * 60, // 24 hours
  },
  useSecureCookies: true,
  callbacks: {
    // `account` and `profile` are present only at sign-in, where `profile` is
    // the claims of the verified ID token.
    async jwt({ token, account, profile }) {
      if (account) {
        token.provider = account.provider
        token.tenantId = profile?.tid
        token.roles = account.provider === "azure-ad"
          ? rolesFromIdToken(profile, {
              tenantId: process.env.AZURE_AD_TENANT_ID,
              clientId: process.env.AZURE_AD_CLIENT_ID,
            })
          : []
        token.rolesAt = Math.floor(Date.now() / 1000)
        if (account.provider === "azure-ad" && apiScope()) {
          token.apiAccessToken = account.access_token
          token.apiRefreshToken = account.refresh_token
          token.apiExpiresAt = account.expires_at
        }
      } else if (token.apiRefreshToken) {
        const renewed = await currentApiTokens(token)
        if (renewed) Object.assign(token, renewed)
      }
      return token
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub ?? ""
        session.user.provider = token.provider ?? ""
        session.user.tenantId = token.tenantId
        session.user.roles = activeRoles(token)
      }
      // Carry the kiosk role from the JWT into the session so client code can
      // hide controls a viewer cannot use.
      const role = (token as { role?: string }).role
      if (role) (session as { role?: string }).role = role
      return session
    },
    async signIn() {
      // Always allow sign in - let NextAuth handle any issues
      return true
    },
    async redirect({ url, baseUrl }) {
      // baseUrl is NextAuth's own view of this deployment, derived from
      // NEXTAUTH_URL. Anything else pins the deployment to one hostname.
      if (url.startsWith("/")) {
        return `${baseUrl}${url}`
      }

      try {
        const urlObj = new URL(url)
        // Never hand control to another origin.
        return urlObj.origin === baseUrl ? url : baseUrl
      } catch {
        return baseUrl
      }
    }
  }
}

const handler = NextAuth(authOptions)

export { handler as GET, handler as POST }
