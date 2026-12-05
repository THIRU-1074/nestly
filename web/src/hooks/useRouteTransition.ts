// Route change motion. Returns the location <Routes> should render. When the pathname changes
// and the browser supports view transitions, the new location is committed inside
// document.startViewTransition, so the old page snapshot crossfades into the new one. Only
// the main content area carries a view-transition-name (see motion.css), so the shell and nav
// update in place. Query-string-only changes pass straight through without any animation.
// Browsers without view transitions get a keyed WAAPI entrance on <main> instead (Layout.tsx).
//
// Redirects (replace navigations, e.g. <Navigate replace> or "open #general by default") commit
// at once: holding the old page for a frame would let its redirect effect fire again and again.
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigationType, type Location } from 'react-router-dom';
import { canViewTransition } from '../lib/motion';

export function useRouteTransition(): Location {
  const location = useLocation();
  const navType = useNavigationType();
  const [shown, setShown] = useState(location);
  // The location waiting for the running transition's update callback.
  const pending = useRef<Location | null>(null);

  useEffect(() => {
    if (location.pathname === shown.pathname) {
      pending.current = null;
      if (location !== shown) setShown(location);
      return;
    }
    if (navType === 'REPLACE' || !canViewTransition()) {
      pending.current = null;
      setShown(location);
      return;
    }
    // Another navigation to the page already on its way: just update what will be committed.
    if (pending.current?.pathname === location.pathname) {
      pending.current = location;
      return;
    }
    pending.current = location;
    // The callback runs once the old state is captured; flushSync commits the new page inside it.
    document.startViewTransition(() => {
      const next = pending.current;
      pending.current = null;
      if (next) flushSync(() => setShown(next));
    });
  }, [location, shown, navType]);

  // Same pathname (search or hash changed): render the live location immediately.
  return location.pathname === shown.pathname ? location : shown;
}
