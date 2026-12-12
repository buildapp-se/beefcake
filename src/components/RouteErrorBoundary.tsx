import type { ComponentChildren } from 'preact'
import { useEffect, useErrorBoundary } from 'preact/hooks'
import { useLocation } from 'wouter'
import { reportClientError } from '../services/cloudSyncService'
import { Button } from './Button'
import { EmptyState } from './EmptyState'

/** Ett renderfel i en vy visar en felruta i stället för att tömma hela appen; ruttbyte försöker igen. */
export function RouteErrorBoundary({ children }: { children: ComponentChildren }) {
  const [location, navigate] = useLocation()
  const [error, resetError] = useErrorBoundary(err => {
    // Fångade fel når inte window.onerror i main.tsx, så rapporten skickas här
    void reportClientError(err instanceof Error ? err.message : String(err), location)
  })
  const search = typeof window === 'undefined' ? '' : window.location.search
  useEffect(() => { if (error) resetError() }, [location, search])

  if (!error) return <>{children}</>
  return (
    <div role="alert">
    <EmptyState
      title="Något gick fel på sidan"
      message="Ladda om sidan eller gå till Hem."
      action={<div class="flex gap-sm justify-center flex-wrap">
        <Button onClick={() => window.location.reload()}>Ladda om</Button>
        <Button variant="secondary" onClick={() => { resetError(); navigate('/') }}>Till startsidan</Button>
      </div>}
    />
    </div>
  )
}
