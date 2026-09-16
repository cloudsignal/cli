import { getCredentials } from '../lib/config.js'
import { decodeJwt } from '../lib/auth.js'

export async function whoamiCommand(): Promise<void> {
  const creds = getCredentials()
  if (!creds) {
    console.log('Not logged in. Run `cloudsignal login` first.')
    return
  }

  const payload = decodeJwt(creds.access_token)
  const now = Math.floor(Date.now() / 1000)
  const exp = payload.exp || 0
  const remainingMinutes = Math.max(0, Math.floor((exp - now) / 60))

  console.log(`Email: ${payload.email || 'unknown'}`)
  console.log(`Organization: ${payload.org_id || 'unknown'}`)

  if (exp <= now) {
    console.log('Token expires: expired')
  } else {
    console.log(`Token expires: in ${remainingMinutes} minutes`)
  }
}
