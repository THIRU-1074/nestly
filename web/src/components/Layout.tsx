// The signed-in app shell: a sidebar on desktop (>= 900px), a top bar plus bottom tab bar on
// phones. The PG's name and accent colour brand the shell.
import { Suspense, useLayoutEffect, useRef, type RefObject } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, useMe } from '../auth/AuthContext';
import { useBadges } from '../hooks/useBadges';
import { animate, DUR, EASE_OUT, usePopOnIncrease, useSlidingIndicator } from '../lib/motion';
import { ROLE_LABEL } from '../lib/roles';
import { navFor, tabsFor, type NavItem } from '../nav';
import { Avatar, Badge } from './Bits';
import { IconGrid, IconLogout } from './Icons';
import { KeyBanner, KeyMaintenance } from './Lock';
import { Loading } from './States';

function BrandMark({ name }: { name: string }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join('')
    .toUpperCase();
  return (
    <span className="brand-mark" aria-hidden="true">
      {letters || 'N'}
    </span>
  );
}

function NavLinkItem({ item, count }: { item: NavItem; count: number }) {
  return (
    <NavLink to={item.to} end={item.to === '/' || item.to === '/platform'} className="nav__link">
      {item.icon}
      <span className="grow">{item.label}</span>
      <Badge count={count} label={`${count} pending`} />
    </NavLink>
  );
}

/** The tab bar's red dot; pops when the count behind it goes up. */
function TabDot({ count }: { count: number }) {
  const ref = usePopOnIncrease<HTMLSpanElement>(count);
  return count > 0 ? <span ref={ref} className="tabbar__dot" aria-label={`${count} new`} /> : null;
}

/**
 * Browsers without view transitions: a quick keyed entrance on <main> when the pathname
 * changes (never on first paint, never for query-string changes).
 */
function useRouteEntranceFallback(main: RefObject<HTMLElement>) {
  const { pathname } = useLocation();
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if ('startViewTransition' in document) return;
    animate(main.current, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: DUR.base, easing: EASE_OUT });
  }, [pathname, main]);
}

export function Layout() {
  const me = useMe();
  const { signOut } = useAuth();
  const { counts } = useBadges();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const navPill = useRef<HTMLSpanElement>(null);
  const tabRef = useRef<HTMLElement>(null);
  const tabPill = useRef<HTMLSpanElement>(null);
  useSlidingIndicator(navRef, navPill, '.nav__link.active', pathname);
  useSlidingIndicator(tabRef, tabPill, '.tabbar__link.active .tabbar__icon', pathname);
  useRouteEntranceFallback(mainRef);
  const items = navFor(me.role);
  const tabs = tabsFor(me.role);
  const brand = me.pg?.name ?? 'Nestly';
  const sections: { key: NavItem['section']; title: string | null }[] = [
    { key: 'main', title: null },
    { key: 'manage', title: 'Manage' },
    { key: 'platform', title: 'Platform' },
  ];
  const moreCount = items
    .filter((i) => !tabs.includes(i) && i.badge)
    .reduce((sum, i) => sum + (i.badge ? counts[i.badge] : 0), 0);
  const showMore = items.length > tabs.length;

  const logout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      <aside className="sidebar" aria-label="Main navigation">
        <Link to="/" className="sidebar__brand">
          <BrandMark name={brand} />
          <span className="sidebar__brand-text">
            <span className="sidebar__pg">{brand}</span>
            <span className="sidebar__by">{me.pg ? 'on Nestly' : 'Platform console'}</span>
          </span>
        </Link>
        <nav className="nav" ref={navRef}>
          <span ref={navPill} className="nav__pill" aria-hidden="true" />
          {sections.map((s) => {
            const list = items.filter((i) => i.section === s.key);
            if (list.length === 0) return null;
            return (
              <div key={s.key} className="nav__section">
                {s.title && <p className="nav__title">{s.title}</p>}
                {list.map((i) => (
                  <NavLinkItem key={i.to} item={i} count={i.badge ? counts[i.badge] : 0} />
                ))}
              </div>
            );
          })}
        </nav>
        <div className="sidebar__foot">
          <Avatar name={me.displayName} size={36} />
          <div className="grow">
            <p className="strong truncate">{me.displayName}</p>
            {me.displayName !== ROLE_LABEL[me.role] && (
              <p className="tiny muted truncate">
                {ROLE_LABEL[me.role]}
                {me.memberCode && ` · ${me.memberCode}`}
              </p>
            )}
          </div>
          <button type="button" className="icon-btn" onClick={logout} aria-label="Sign out">
            <IconLogout />
          </button>
        </div>
      </aside>

      <div className="shell__main">
        <header className="topbar">
          <Link to="/" className="topbar__brand">
            <BrandMark name={brand} />
            <span className="truncate">{brand}</span>
          </Link>
          {me.role === 'PLATFORM_ADMIN' ? (
            <button type="button" className="icon-btn" onClick={logout} aria-label="Sign out">
              <IconLogout />
            </button>
          ) : (
            <Link to="/profile" className="topbar__me" aria-label="Your profile">
              <Avatar name={me.displayName} size={34} />
            </Link>
          )}
        </header>
        <main id="main" ref={mainRef} className="content" tabIndex={-1}>
          <KeyMaintenance />
          <KeyBanner />
          <Suspense fallback={<Loading rows={4} />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      <nav className="tabbar" aria-label="Quick navigation" ref={tabRef}>
        <span ref={tabPill} className="tabbar__pill" aria-hidden="true" />
        {tabs.map((t) => {
          const count = t.badge ? counts[t.badge] : 0;
          return (
            <NavLink key={t.to} to={t.to} end={t.to === '/' || t.to === '/platform'} className="tabbar__link">
              <span className="tabbar__icon">
                {t.icon}
                <TabDot count={count} />
              </span>
              <span className="tabbar__label">{t.short ?? t.label}</span>
            </NavLink>
          );
        })}
        {showMore && (
          <NavLink to="/more" className="tabbar__link">
            <span className="tabbar__icon">
              <IconGrid />
              <TabDot count={moreCount} />
            </span>
            <span className="tabbar__label">More</span>
          </NavLink>
        )}
      </nav>
    </div>
  );
}
