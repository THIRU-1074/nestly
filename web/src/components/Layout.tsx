// The signed-in app shell: a sidebar on desktop (>= 900px), a top bar plus bottom tab bar on
// phones. The PG's name and accent colour brand the shell.
import { Suspense } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth, useMe } from '../auth/AuthContext';
import { useBadges } from '../hooks/useBadges';
import { ROLE_LABEL } from '../lib/roles';
import { navFor, tabsFor, type NavItem } from '../nav';
import { Avatar, Badge } from './Bits';
import { IconGrid, IconLogout } from './Icons';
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

export function Layout() {
  const me = useMe();
  const { signOut } = useAuth();
  const { counts } = useBadges();
  const navigate = useNavigate();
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
        <nav className="nav">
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
        <main id="main" className="content" tabIndex={-1}>
          <Suspense fallback={<Loading rows={4} />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      <nav className="tabbar" aria-label="Quick navigation">
        {tabs.map((t) => {
          const count = t.badge ? counts[t.badge] : 0;
          return (
            <NavLink key={t.to} to={t.to} end={t.to === '/' || t.to === '/platform'} className="tabbar__link">
              <span className="tabbar__icon">
                {t.icon}
                {count > 0 && <span className="tabbar__dot" aria-label={`${count} new`} />}
              </span>
              <span className="tabbar__label">{t.short ?? t.label}</span>
            </NavLink>
          );
        })}
        {showMore && (
          <NavLink to="/more" className="tabbar__link">
            <span className="tabbar__icon">
              <IconGrid />
              {moreCount > 0 && <span className="tabbar__dot" aria-label={`${moreCount} new`} />}
            </span>
            <span className="tabbar__label">More</span>
          </NavLink>
        )}
      </nav>
    </div>
  );
}
