// The booking UI shared by the workspace and play hubs: pick a day, see every resource's
// bookings on a timeline, book a slot, and cancel your own bookings (admins can cancel any).
import { useState } from 'react';
import { hubsApi } from '../../api/hubs';
import type { Hub, HubBooking } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { Card, Chip } from '../../components/Bits';
import { IconCalendar, IconChevronLeft, IconChevronRight, IconPlus, IconTrash } from '../../components/Icons';
import { ConfirmDialog } from '../../components/Modal';
import { AsyncView, EmptyState, ErrorState, Loading } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { addDays, nowClock, today } from '../../lib/dates';
import { formatClock, formatDate } from '../../lib/format';
import { animateOut, DUR, EASE_IN } from '../../lib/motion';
import { isAdmin } from '../../lib/roles';
import { BookingModal } from './BookingModal';
import { DAY_END_MIN, DAY_START_MIN, minutesOf } from './slots';
import { BAR_EXIT, Timeline } from './Timeline';

export function BookingBoard({ hub }: { hub: Hub }) {
  const me = useMe();
  const admin = isAdmin(me.role);
  const [date, setDate] = useState(today());
  const [bookingFor, setBookingFor] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [toCancel, setToCancel] = useState<HubBooking | null>(null);
  const { busy, run } = useAction();

  const resources = useAsync(() => hubsApi.resources(hub), [hub]);
  const bookings = useAsync(() => hubsApi.bookings(hub, date), [hub, date]);

  const active = (resources.data ?? []).filter((r) => r.active);
  const isToday = date === today();
  const nowMin = minutesOf(nowClock());
  const nowPercent =
    isToday && nowMin >= DAY_START_MIN && nowMin <= DAY_END_MIN
      ? ((nowMin - DAY_START_MIN) / (DAY_END_MIN - DAY_START_MIN)) * 100
      : null;

  const openBooking = (resourceId?: number) => {
    setBookingFor(resourceId ?? null);
    setModalOpen(true);
  };

  const cancel = async () => {
    if (!toCancel) return;
    const target = toCancel;
    const ok = await run(() => hubsApi.cancel(hub, target.id), 'Booking cancelled');
    setToCancel(null);
    if (ok === undefined) return;
    // Collapse the bar and fade the list row, then drop the booking.
    const sel = `[data-booking="${target.id}"]`;
    await Promise.all([
      animateOut(document.querySelectorAll(`.timeline__bar${sel}`), BAR_EXIT, { duration: DUR.base, easing: EASE_IN }),
      animateOut(document.querySelectorAll(`.list__item${sel}`), [{ opacity: 1 }, { opacity: 0 }], { duration: DUR.base, easing: EASE_IN }),
    ]);
    bookings.setData((list) => list?.filter((b) => b.id !== target.id));
  };

  const sorted = [...(bookings.data ?? [])].sort((a, b) => a.start.localeCompare(b.start));

  return (
    <div className="stack">
      <div className="day-picker">
        <button type="button" className="icon-btn" onClick={() => setDate((d) => addDays(d, -1))} aria-label="Previous day" disabled={isToday}>
          <IconChevronLeft />
        </button>
        <label className="day-picker__field">
          <IconCalendar size={18} />
          <span className="visually-hidden">Date</span>
          <input
            type="date"
            className="input"
            value={date}
            min={today()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        </label>
        <button type="button" className="icon-btn" onClick={() => setDate((d) => addDays(d, 1))} aria-label="Next day">
          <IconChevronRight />
        </button>
        <span className="day-picker__label">{isToday ? 'Today' : formatDate(date)}</span>
        <button type="button" className="btn btn--primary btn--sm day-picker__book" onClick={() => openBooking()} disabled={active.length === 0}>
          <IconPlus size={16} /> Book
        </button>
      </div>

      <Card className="card--flush">
        <AsyncView
          state={resources}
          isEmpty={(list) => list.filter((r) => r.active).length === 0}
          empty={
            <div className="card__pad">
              <EmptyState title="Nothing to book yet">
                {admin ? 'Add desks, rooms or games under Manage › Hubs.' : 'Your PG has not added anything to book here yet.'}
              </EmptyState>
            </div>
          }
        >
          {() =>
            bookings.error ? (
              <div className="card__pad">
                <ErrorState error={bookings.error} onRetry={bookings.reload} />
              </div>
            ) : bookings.data === undefined ? (
              <div className="card__pad">
                <Loading rows={active.length || 2} />
              </div>
            ) : (
              // While a fetch is in flight the shown bars may belong to the previous day.
              <Timeline date={bookings.loading ? '' : date} resources={active} bookings={bookings.data} myId={me.id} nowPercent={nowPercent} onBook={openBooking} />
            )
          }
        </AsyncView>
      </Card>

      {bookings.data && active.length > 0 && (
        <Card title={`Bookings · ${isToday ? 'today' : formatDate(date, { day: 'numeric', month: 'short' })}`}>
          {sorted.length === 0 ? (
            <EmptyState title="All free">No bookings for this day yet. Grab a slot.</EmptyState>
          ) : (
            <ul className="list">
              {sorted.map((b) => {
                const mine = b.member.id === me.id;
                return (
                  <li key={b.id} className="list__item" data-booking={b.id}>
                    <div className="booking-time num">
                      {formatClock(b.start)}
                      <span className="muted"> – {formatClock(b.end)}</span>
                    </div>
                    <div className="grow">
                      <p className="list__title truncate">{b.resourceName}</p>
                      <p className="small muted truncate">
                        {mine ? 'You' : b.member.displayName}
                        {b.member.room && !mine ? ` · ${b.member.room}` : ''}
                        {b.note ? ` · ${b.note}` : ''}
                      </p>
                    </div>
                    {mine && <Chip tone="accent">Yours</Chip>}
                    {(mine || admin) && (
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setToCancel(b)}
                        aria-label={`Cancel ${b.resourceName} booking at ${formatClock(b.start)}`}
                      >
                        <IconTrash size={18} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      <BookingModal
        open={modalOpen}
        hub={hub}
        date={date}
        resources={active}
        bookings={bookings.data ?? []}
        initialResourceId={bookingFor ?? undefined}
        onClose={() => {
          setModalOpen(false);
          bookings.reload();
        }}
        onBooked={(b) => {
          setModalOpen(false);
          bookings.setData((list) => [...(list ?? []), b]);
        }}
      />

      <ConfirmDialog
        open={toCancel !== null}
        title="Cancel this booking?"
        message={
          toCancel && (
            <p>
              {toCancel.resourceName}, {formatClock(toCancel.start)} to {formatClock(toCancel.end)} on {formatDate(toCancel.date)}
              {toCancel.member.id !== me.id ? ` (booked by ${toCancel.member.displayName})` : ''}.
            </p>
          )
        }
        confirmLabel="Cancel booking"
        danger
        busy={busy}
        onConfirm={cancel}
        onClose={() => setToCancel(null)}
      />
    </div>
  );
}
