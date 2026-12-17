import { useAuth0 } from '@auth0/auth0-react'
import { useState } from 'react'
import { useAppData } from '../api-context'

export default function AccountPage() {
  const { logout, getIdTokenClaims } = useAuth0()
  const { profile, library, syncError, request } = useAppData()
  const [resetMessage, setResetMessage] = useState('')
  const [resetting, setResetting] = useState(false)
  const name = profile?.name || profile?.email || 'Leep member'
  async function sendPasswordReset() {
    setResetting(true)
    setResetMessage('')
    try {
      const claims = await getIdTokenClaims()
      if (!claims?.__raw) throw new Error('Your login session has no ID token. Sign out and sign in again.')
      const response = await request<{ message: string }>('/api/account/password-reset', {
        method: 'POST',
        body: JSON.stringify({ id_token: claims.__raw }),
      })
      setResetMessage(response.message)
    } catch (error) {
      setResetMessage(error instanceof Error ? error.message : 'The password reset email could not be sent.')
    } finally {
      setResetting(false)
    }
  }
  return (
    <section className="account-page content-page">
      <p className="eyebrow">YOUR LEEP ACCOUNT</p>
      <h1>Welcome, {name}</h1>
      <p className="page-description">{profile?.email || 'Signed in with your Leep account.'}</p>
      <div className="account-panel">
        <span className="account-avatar large-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
        <h2>{profile?.role === 'admin' ? 'Administrator' : 'Your movie lists'}</h2>
        <p>{Object.keys(library.liked).length} liked · {Object.keys(library.watched).length} watched · {Object.keys(library.reminders).length} reminders</p>
        {!profile?.storage_enabled && <p>Lists are saved in this browser. Add Supabase configuration to sync them across devices.</p>}
        {syncError && <p className="error-message">{syncError}</p>}
        {profile?.can_change_password && (
          <button type="button" className="secondary-button" disabled={resetting} onClick={() => void sendPasswordReset()}>
            {resetting ? 'Sending…' : 'Change password'}
          </button>
        )}
        {resetMessage && <p className="muted-copy" role="status">{resetMessage}</p>}
        <button className="primary-link" type="button" onClick={() => void logout({ logoutParams: { returnTo: window.location.origin } })}>Log out</button>
      </div>
    </section>
  )
}
