/// <reference types="vite-plugin-pwa/client" />

import { Router, Link, Switch, Route, useLocation } from 'wouter'
import { lazy, Suspense } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { AccountPage, GuestSaveBanner, LoginGate, useIsGuest } from './components/LoginGate'
import { CloudSyncStatus } from './components/CloudSyncStatus'
import { UpdateBanner } from './components/UpdateBanner'
import { BeefcakeBadge, BeefcakeAvatar, useBeefcakeStreak } from './components/BeefcakeBadge'
import { RestTimer } from './components/RestTimer'
import { WorkoutBar } from './components/WorkoutBar'
import { BrandMark } from './components/BrandMark'
import { useDismiss } from './components/useDismiss'
import { isCloudSyncConfigured } from './services/cloudSyncService'
import { getResumableWorkout } from './services/dataService'
import { Card } from './components/Card'
import { Button } from './components/Button'
import { EmptyState } from './components/EmptyState'
import { RouteErrorBoundary } from './components/RouteErrorBoundary'
import { Home } from './pages/Home'
import { LogSession } from './pages/LogSession'
import { LogCardio } from './pages/LogCardio'
import { QuickLog } from './pages/QuickLog'
import { Templates } from './pages/Templates'
import { Settings } from './pages/Settings'
import { History } from './pages/History'
import { SessionDetail } from './pages/SessionDetail'
import { ExerciseDetail } from './pages/ExerciseDetail'
import { ExerciseDatabase } from './pages/ExerciseDatabase'
import { YearRecap } from './pages/YearRecap'
import { icon } from './icons'
import type { BeefcakeStreak } from './lib/streak'
import './app.css'

// Utan service worker (första besöket) finns chunken bara på servern: efter en deploy är den
// borta från Pages och ett nätfel ger samma sak. Utan fångst blev hela sidan tom.
const Stats = lazy(async () => {
  try {
    const m = await import('./pages/Stats')
    return { default: m.Stats }
  } catch (err) {
    console.error('Kunde inte ladda Statistik:', err)
    return { default: StatsLoadError }
  }
})

function StatsLoadError() {
  return (
    <div>
      <h1 class="page-title">Statistik</h1>
      <EmptyState
        title="Statistiken gick inte att ladda"
        message="Kontrollera nätet och ladda om sidan."
        action={<Button onClick={() => window.location.reload()}>Ladda om</Button>}
      />
    </div>
  )
}

const navItems = [
  { href: '/', label: 'Hem', icon: 'home-icon' },
  { href: '/log', label: 'Logga pass', icon: 'log-icon' },
  { href: '/templates', label: 'Program', icon: 'template-icon' },
  { href: '/ovningar', label: 'Övningar', icon: 'barbell-icon' },
  { href: '/history', label: 'Historik', icon: 'history-icon' },
  { href: '/stats', label: 'Statistik', icon: 'stats-icon' },
  { href: '/settings', label: 'Inställningar', icon: 'settings-icon' },
]
// Sidebar och rail visar allt utom Inställningar, som ligger i sidfoten
const MAIN_NAV = navItems.slice(0, -1)
const SETTINGS_NAV = navItems[navItems.length - 1]

function NavLink({ href, label, icon: iconId, showLabel = true }: { href: string; label: string; icon: string; showLabel?: boolean }) {
  const [location] = useLocation()
  const isActive = location === href || (href !== '/' && location.startsWith(href))
  return (
    <Link href={href} class={isActive ? 'nav-link active' : 'nav-link'} aria-label={showLabel ? undefined : label}>
      <svg class="nav-icon" width="24" height="24" viewBox="0 0 24 24">
        <use href={icon(iconId)} />
      </svg>
      {showLabel && <span class="nav-text">{label}</span>}
    </Link>
  )
}

// Märket på Hem länkar till sidan du redan står på: då är toppen det man vill åt
function scrollToTop() {
  window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

function SidebarNav({ avatar }: { avatar: BeefcakeStreak | null }) {
  return (
    <aside class="sidebar" aria-label="Meny">
      <div class="sidebar-header">
        <Link href="/" class="brand-link" aria-label="Beefcake, till Hem" onClick={scrollToTop}>
          {avatar ? <BeefcakeAvatar streak={avatar} /> : <BrandMark />}
          <span class="sidebar-wordmark">Beefcake</span>
        </Link>
      </div>
      <nav class="sidebar-nav">
        {MAIN_NAV.map(item => (
          <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} showLabel />
        ))}
      </nav>
      <div class="sidebar-footer">
        {useIsGuest() && <Link href="/konto" class="nav-link guest-login-link">Logga in eller skapa konto</Link>}
        <NavLink href={SETTINGS_NAV.href} label={SETTINGS_NAV.label} icon={SETTINGS_NAV.icon} showLabel />
      </div>
    </aside>
  )
}

function RailNav({ avatar }: { avatar: BeefcakeStreak | null }) {
  return (
    <aside class="rail" aria-label="Meny">
      <div class="rail-header">
        <Link href="/" class="brand-link" aria-label="Beefcake, till Hem" onClick={scrollToTop}>
          {avatar ? <BeefcakeAvatar streak={avatar} /> : <BrandMark />}
        </Link>
      </div>
      <nav class="rail-nav">
        {MAIN_NAV.map(item => (
          <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} showLabel={false} />
        ))}
      </nav>
      <div class="rail-footer">
        <NavLink href={SETTINGS_NAV.href} label={SETTINGS_NAV.label} icon={SETTINGS_NAV.icon} showLabel={false} />
      </div>
    </aside>
  )
}

function BottomNav() {
  const [moreOpen, setMoreOpen] = useState(false)
  const [location] = useLocation()
  const guest = useIsGuest()
  useEffect(() => setMoreOpen(false), [location])
  useDismiss(moreOpen, '.mobile-more-menu, .mobile-more-button', () => setMoreOpen(false))
  const mobileNavItems = [navItems[0], navItems[1], navItems[4], navItems[5]]
  return (
    <>
    {moreOpen && (
      <div class="mobile-more-menu" role="menu" aria-label="Mer">
        {navItems.filter(item => ['/templates', '/ovningar', '/settings'].includes(item.href)).map(item => (
          <Link key={item.href} href={item.href} role="menuitem" onClick={() => setMoreOpen(false)}>{item.label}</Link>
        ))}
        {guest && <Link href="/konto" role="menuitem" onClick={() => setMoreOpen(false)}>Konto</Link>}
      </div>
    )}
    <nav class="bottom-nav">
      {mobileNavItems.map(item => (
        <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} showLabel />
      ))}
      <button type="button" class={`nav-link mobile-more-button ${moreOpen || ['/templates', '/ovningar', '/settings', '/konto'].includes(location) ? 'active' : ''}`} aria-expanded={moreOpen} aria-label="Mer" onClick={() => setMoreOpen(open => !open)}>
        <svg class="nav-icon" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>
        <span class="nav-text">Mer</span>
      </button>
    </nav>
    </>
  )
}

function HeaderNav() {
  return (
    <div class="header-nav-right flex gap-sm">
      {useIsGuest() && <Link href="/konto" class="header-settings header-login">Logga in</Link>}
      <Link href="/settings" class="header-settings" aria-label="Inställningar">
        <svg width="24" height="24" viewBox="0 0 24 24">
          <use href={icon('settings-icon')} />
        </svg>
      </Link>
    </div>
  )
}

// Egen <title> per vy: skärmläsare läser den vid sidbyte och flikar och historik skiljer vyerna åt (WCAG 2.4.2)
const VIEW_TITLES: Record<string, string> = { log: 'Logga pass', cardio: 'Logga cardio', snabb: 'Snabblogga pass', templates: 'Program', history: 'Historik', exercises: 'Övning', ovningar: 'Övningar', stats: 'Statistik', aret: 'Ditt träningsår', settings: 'Inställningar', konto: 'Konto' }

function Shell() {
  const [location, navigate] = useLocation()
  useEffect(() => {
    document.title = location === '/'
      ? 'Beefcake · Träningslogg för styrketräning'
      : `${VIEW_TITLES[location.split('/')[1]] ?? 'Sidan hittades inte'} · Beefcake`
    window.scrollTo(0, 0)
  }, [location])
  // Det som är sticky under headern (sökfältet i övningsdatabasen) behöver headerns verkliga höjd
  const headerRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const header = headerRef.current
    if (!header) return
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty('--header-h', `${header.offsetHeight}px`))
    observer.observe(header)
    return () => observer.disconnect()
  }, [])
  const streak = useBeefcakeStreak()
  // Cartman visas bara när inloggning finns och användaren passerat LoginGate.
  const guest = useIsGuest()
  const showCartman = isCloudSyncConfigured() && !guest
  // Hem har märket i full storlek, alla andra sidor får 40 px avatar i navigeringen
  const isHome = location === '/'
  const avatar = isHome || !showCartman ? null : streak
  // Appen startar på Hem (start_url i manifestet). Ligger ett påbörjat pass kvar ska den
  // öppnas i loggvyn direkt, som när iOS kastat ut appen i bakgrunden och startat om den.
  useEffect(() => {
    if (location !== '/') return
    let cancelled = false
    getResumableWorkout()
      .then(active => { if (!cancelled && active) navigate('/log') })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  return (
    <div class="app">
      <SidebarNav avatar={avatar} />
      <RailNav avatar={avatar} />
      <header ref={headerRef} class="header">
        <Link href="/" class="header-brand brand-link" aria-label="Beefcake, till Hem" onClick={scrollToTop}>
          {avatar ? <BeefcakeAvatar streak={avatar} /> : <BrandMark />}
          <h1>Beefcake</h1>
        </Link>
        <HeaderNav />
      </header>
      <main class="main">
        <UpdateBanner />
        <CloudSyncStatus />
        <GuestSaveBanner />
        {isHome && showCartman && <BeefcakeBadge streak={streak} />}
        <RouteErrorBoundary>
        <Switch>
            <Route path="/" component={Home} />
            <Route path="/log" component={LogSession} />
            <Route path="/cardio" component={LogCardio} />
            <Route path="/snabb" component={QuickLog} />
            <Route path="/templates" component={Templates} />
            <Route path="/history" component={History} />
            <Route path="/history/:id" component={SessionDetail} />
            <Route path="/exercises/:id" component={ExerciseDetail} />
            <Route path="/ovningar" component={ExerciseDatabase} />
            <Route path="/ovningar/:id" component={ExerciseDatabase} />
            <Route path="/stats" component={() => (
              <Suspense fallback={<Card class="skeleton skeleton-card"></Card>}>
                <Stats />
              </Suspense>
            )} />
          <Route path="/aret" component={YearRecap} />
          <Route path="/settings" component={Settings} />
          <Route path="/konto" component={AccountPage} />
          <Route>
            <EmptyState
              title="Sidan hittades inte"
              message="Adressen finns inte i Beefcake."
              action={<Button href="/">Till startsidan</Button>}
            />
          </Route>
        </Switch>
        </RouteErrorBoundary>
      </main>
      {/* Vilan går vidare när du tittar i historiken: loggvyn har den synliga timern, här hörs bara signalen */}
      {location !== '/log' && <div hidden><RestTimer /></div>}
      {location !== '/log' && location !== '/' && <WorkoutBar key={location} />}
      <BottomNav />
    </div>
  )
}

function AppContent() {
  return (
    <Router base="/beefcake">
      <Shell />
    </Router>
  )
}

export function App() {
  return (
    <LoginGate>
      <AppContent />
    </LoginGate>
  )
}
