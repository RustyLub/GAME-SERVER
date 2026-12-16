import { auth as siteAuth } from '../../../src/lib/firebase'

// Reuse the site's existing Firebase Auth instance. This keeps Steam login
// and the control panel on the same browser session and avoids duplicating
// the public Firebase Web App configuration in this sub-application.
if (!siteAuth) {
  throw new Error('Rusty.Lub Firebase Auth is not configured')
}

export const auth = siteAuth
