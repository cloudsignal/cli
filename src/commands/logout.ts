import { deleteCredentials } from '../lib/config.js'

export function logoutCommand(): void {
  deleteCredentials()
  console.log('✓ Logged out')
}
