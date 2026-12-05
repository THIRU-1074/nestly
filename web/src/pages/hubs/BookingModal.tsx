// Booking form on the 15-minute grid. Validates the 4-hour cap and visible overlaps before
// posting; a 409 SLOT_TAKEN from the server (someone was quicker) is shown inline.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { hubsApi } from '../../api/hubs';
import type { Hub, HubBooking, HubResource } from '../../api/types';
import { SelectField, TextField } from '../../components/Field';
import { BusyLabel } from '../../components/Bits';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toasts';
import { nowClock, today } from '../../lib/dates';
import { formatClock, formatDate } from '../../lib/format';
import {
  DAY_END_MIN,
  DAY_START_MIN,
  MAX_BOOKING_MIN,
  STEP_MIN,
  ceilToStep,
  clockOf,
  minutesOf,
  slotOptions,
  validateSlot,
} from './slots';

function defaultStart(date: string): number {
  if (date !== today()) return 9 * 60;
  const now = ceilToStep(minutesOf(nowClock()));
  return Math.min(Math.max(now, DAY_START_MIN), DAY_END_MIN - STEP_MIN);
}

function label(hhmm: string): string {
  return hhmm === '24:00' ? 'Midnight' : formatClock(hhmm);
}

export function BookingModal({
  open,
  hub,
  date,
  resources,
  bookings,
  initialResourceId,
  onClose,
  onBooked,
}: {
  open: boolean;
  hub: Hub;
  date: string;
  resources: HubResource[];
  bookings: HubBooking[];
  initialResourceId?: number;
  onClose: () => void;
  onBooked: (b: HubBooking) => void;
}) {
  const toast = useToast();
  const [resourceId, setResourceId] = useState<number>(initialResourceId ?? resources[0]?.id ?? 0);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('10:00');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  // Reset the form each time it opens.
  useEffect(() => {
    if (!open) return;
    const s = defaultStart(date);
    setResourceId(initialResourceId ?? resources[0]?.id ?? 0);
    setStart(clockOf(s));
    setEnd(clockOf(Math.min(s + 60, DAY_END_MIN)));
    setNote('');
    setError(undefined);
  }, [open, date, initialResourceId, resources]);

  const startOptions = useMemo(() => slotOptions(DAY_START_MIN, DAY_END_MIN - STEP_MIN), []);
  const endOptions = useMemo(() => {
    const s = minutesOf(start);
    return slotOptions(s + STEP_MIN, Math.min(s + MAX_BOOKING_MIN, DAY_END_MIN));
  }, [start]);

  const changeStart = (value: string) => {
    setStart(value);
    const s = minutesOf(value);
    const e = minutesOf(end);
    if (e <= s || e - s > MAX_BOOKING_MIN) setEnd(clockOf(Math.min(s + 60, DAY_END_MIN)));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = validateSlot(start, end, bookings, resourceId);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const booked = await hubsApi.book(hub, { resourceId, date, start, end, note: note.trim() || undefined });
      toast.show(`Booked ${booked.resourceName}, ${label(booked.start)} to ${label(booked.end)}`, 'success');
      onBooked(booked);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SLOT_TAKEN') {
        setError('Someone booked that slot a moment ago. Pick another time; the timeline has been refreshed.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not book');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Book a slot"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="booking-form" className="btn btn--primary" disabled={busy || !resourceId}>
            <BusyLabel busy={busy}>Book</BusyLabel>
          </button>
        </>
      }
    >
      <form id="booking-form" className="form" onSubmit={submit} noValidate>
        <p className="muted small">{formatDate(date)} · 15-minute slots, up to 4 hours.</p>
        <SelectField label="What" value={resourceId} onChange={(e) => setResourceId(Number(e.target.value))}>
          {resources.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
              {r.capacity > 1 ? ` (up to ${r.capacity})` : ''}
            </option>
          ))}
        </SelectField>
        <div className="form-row">
          <SelectField label="From" value={start} onChange={(e) => changeStart(e.target.value)}>
            {startOptions.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </SelectField>
          <SelectField label="To" value={end} onChange={(e) => setEnd(e.target.value)}>
            {endOptions.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField
          label="Note (optional)"
          value={note}
          maxLength={120}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Client call, doubles match…"
        />
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
