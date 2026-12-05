import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IconCheck } from '../../components/Icons';

/** Two-panel layout for the signed-out pages: a warm landing blurb and the form. */
export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <div className="public">
      <section className="public__hero">
        <Link to="/login" className="public__logo">
          <span className="brand-mark" aria-hidden="true">
            N
          </span>
          Nestly
        </Link>
        <p className="public__tagline">Your PG, running smoothly from one phone.</p>
        <p className="public__blurb">
          Meals, rent, complaints, rooms and your PG community in one place. Built for paying-guest homes across India.
        </p>
        <ul className="public__points">
          <li>
            <IconCheck /> Mark meals IN or OUT before cut-off, so the kitchen cooks only what gets eaten.
          </li>
          <li>
            <IconCheck /> Pay rent by UPI and upload the screenshot. No more chasing receipts.
          </li>
          <li>
            <IconCheck /> Raise a complaint with a photo and follow it until it is fixed.
          </li>
          <li>
            <IconCheck /> Book a desk for WFH days or the carrom board for the evening.
          </li>
        </ul>
      </section>
      <main className="public__panel">
        <div className="public__card">{children}</div>
      </main>
    </div>
  );
}
