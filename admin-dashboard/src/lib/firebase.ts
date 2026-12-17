import { auth as siteAuth } from '../../../src/lib/auth'

// Keep the dashboard's existing auth interface while sharing the site's
// Supabase Steam session. The adapter exposes no Firebase credentials.
export const auth = {
  authStateReady: async () => {
    try {
      await siteAuth.getAccessToken()
    } catch {
      // A signed-out visitor is a valid auth state; route guards handle it.
    }
  },
  get currentUser() {
    const user = siteAuth.currentUser
    return user
      ? {
          ...user,
          getIdToken: (forceRefresh = false) => siteAuth.getAccessToken(forceRefresh),
        }
      : null
  },
  signOut: () => siteAuth.signOut(),
}
