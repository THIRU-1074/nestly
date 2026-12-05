import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IconCheck, IconLock } from '../../components/Icons';

// The PG building's windows: 3 full floors of 4 plus the two either side of the door.
const COLS = [52, 78, 106, 132];
const ROWS = [54, 82, 110, 138];
const WINDOWS: { x: number; y: number }[] = ROWS.flatMap((y, r) => COLS.filter((_, c) => r < 3 || c === 0 || c === 3).map((x) => ({ x, y })));
/** The order the windows light up in: scattered, the way a building wakes up at dusk. */
const LIGHT_ORDER = [5, 0, 9, 3, 12, 7, 1, 10, 13, 4, 8, 2, 11, 6];
/** The one window that flickers now and then. */
const FLICKER = 6;

/**
 * A small PG building at dusk. With the entrance its windows light up one by one in marigold;
 * otherwise (and under reduced motion) they are simply lit.
 */
function PgBuilding() {
  return (
    <svg className="pg-building" viewBox="0 0 200 172" aria-hidden="true" focusable="false">
      {/* water tank and stair headroom on the terrace */}
      <rect x="50" y="30" width="30" height="12" rx="1.5" className="pg-building__body" />
      <rect x="122" y="18" width="26" height="18" rx="3" className="pg-building__body" />
      <rect x="133" y="36" width="4" height="6" className="pg-building__body" />
      <rect x="40" y="42" width="120" height="130" rx="2" className="pg-building__body" />
      <rect x="36" y="40" width="128" height="5" rx="1.5" className="pg-building__ledge" />
      {[0, 1, 2].map((r) => (
        <rect key={r} x="44" y={ROWS[r]! + 20} width="112" height="2" rx="1" className="pg-building__ledge" />
      ))}
      <rect x="88" y="136" width="24" height="36" rx="2" className="pg-building__door" />
      {WINDOWS.map((w, i) => (
        <g key={i}>
          <rect x={w.x} y={w.y} width="16" height="14" rx="1.5" className="pg-building__window" />
          <rect
            x={w.x}
            y={w.y}
            width="16"
            height="14"
            rx="1.5"
            className={`pg-building__lit ${i === FLICKER ? 'is-flicker' : ''}`}
            style={{ ['--n' as string]: LIGHT_ORDER.indexOf(i) }}
          />
        </g>
      ))}
    </svg>
  );
}

/**
 * Two-panel layout for the signed-out pages: an indigo dusk hero with the lit PG building, and
 * the form. With `entrance`, one short staggered sequence plays on arrival: brand, heading,
 * form, while the windows light up. On phones the hero is a compact band above the form.
 */
export function PublicShell({ children, entrance }: { children: ReactNode; entrance?: boolean }) {
  return (
    <div className={`public public-theme ${entrance ? 'public--enter' : ''}`}>
      <section className="public__hero">
        <div className="public__intro">
          <Link to="/login" className="public__logo">
            <span className="brand-mark" aria-hidden="true">
              N
            </span>
            Nestly
          </Link>
          <p className="public__tagline">Your PG, running smoothly from one phone.</p>
          <p className="public__blurb">Meals, rent, complaints and your PG community in one place. Built for paying-guest homes across India.</p>
          <ul className="public__points">
            <li>
              <IconCheck /> Meals marked IN or OUT before cut-off, so the kitchen cooks only what gets eaten.
            </li>
            <li>
              <IconCheck /> Rent paid by UPI, with the screenshot as proof.
            </li>
            <li>
              <IconCheck /> Complaints with a photo, followed until fixed.
            </li>
            <li>
              <IconCheck /> A desk for WFH or the carrom board, booked in a tap.
            </li>
          </ul>
        </div>
        <PgBuilding />
      </section>
      <main className="public__panel">
        <div className="public__card">{children}</div>
      </main>
    </div>
  );
}

/** The one-device rule, as a quiet note. */
export function DeviceNote({ children }: { children: ReactNode }) {
  return (
    <p className="public__note">
      <IconLock size={16} />
      <span>{children}</span>
    </p>
  );
}
