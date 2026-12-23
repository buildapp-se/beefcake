import { expect, it, vi } from 'vitest'
import { signInWithEmail, subscribeToAuth } from './authService'

// getAuth kastar tills nätet är tillbaka: samma väg genom koden som en SDK som inte går att hämta
const { net, listeners } = vi.hoisted(() => ({ net: { up: false }, listeners: new Set<(user: unknown) => void>() }))
vi.mock('https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js', () => ({ initializeApp: () => ({}) }))
vi.mock('https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js', () => ({
  getAuth: () => { if (!net.up) throw new TypeError('Failed to fetch'); return {} },
  onAuthStateChanged: (_auth: unknown, fn: (user: unknown) => void) => { listeners.add(fn); return () => listeners.delete(fn) },
  signInWithEmailAndPassword: async () => { for (const fn of listeners) fn({ uid: 'u1' }) }
}))

it('SDK:n gick inte att ladda vid start: en senare inloggning når prenumeranten, annars stod formuläret kvar (2026-12-23)', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const next = vi.fn()
  const stopped = vi.fn()
  await new Promise<void>(resolve => subscribeToAuth(next, resolve))
  await new Promise<void>(resolve => { const stop = subscribeToAuth(stopped, () => { stop(); resolve() }) })
  net.up = true
  await signInWithEmail('a@example.invalid', 'hemligt')
  expect(next).toHaveBeenCalledWith({ uid: 'u1' })
  expect(stopped).not.toHaveBeenCalled()
})
