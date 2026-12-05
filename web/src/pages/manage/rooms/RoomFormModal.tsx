import { useState, type FormEvent } from 'react';
import { roomsApi } from '../../../api/rooms';
import type { Room, RoomReq } from '../../../api/types';
import { SelectField, TextField } from '../../../components/Field';
import { BusyLabel } from '../../../components/Bits';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';
import { fieldErrors, parseRupees } from '../shared';
import { TagEditor } from './TagEditor';

interface FormState {
  label: string;
  floor: string;
  kind: RoomReq['kind'];
  capacity: string;
  rentPerBed: string;
  tags: string[];
}

function validate(f: FormState, occupied: number): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.label.trim()) e.label = 'Give the room a label, like A-101';
  if (!/^-?\d+$/.test(f.floor.trim())) e.floor = 'Enter a floor number (0 for ground)';
  const cap = Number(f.capacity);
  if (!Number.isInteger(cap) || cap < 1 || cap > 20) e.capacity = 'Beds must be between 1 and 20';
  else if (cap < occupied) e.capacity = `${occupied} people live here now; vacate someone first`;
  if (Number.isNaN(parseRupees(f.rentPerBed))) e.rentPerBed = 'Enter whole rupees, like 8000';
  return e;
}

/** Create a room (room = null) or edit one. */
export function RoomFormModal({ room, onClose, onSaved }: { room: Room | null; onClose: () => void; onSaved: (r: Room) => void }) {
  const toast = useToast();
  const [form, setForm] = useState<FormState>({
    label: room?.label ?? '',
    floor: String(room?.floor ?? 0),
    kind: room?.kind ?? 'NON_AC',
    capacity: String(room?.capacity ?? 2),
    rentPerBed: String(room?.rentPerBed ?? ''),
    tags: room?.tags ?? [],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local = validate(form, room?.occupants.length ?? 0);
    setErrors(local);
    if (Object.keys(local).length) return;
    const req: RoomReq = {
      label: form.label.trim(),
      floor: Number(form.floor),
      kind: form.kind,
      capacity: Number(form.capacity),
      rentPerBed: parseRupees(form.rentPerBed),
      tags: form.tags,
    };
    setBusy(true);
    try {
      const saved = room ? await roomsApi.update(room.id, req) : await roomsApi.create(req);
      toast.show(room ? `Room ${saved.label} updated` : `Room ${saved.label} added`, 'success');
      onSaved(saved);
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) setErrors(fe);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={room ? `Edit room ${room.label}` : 'Add a room'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="room-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy}>{room ? 'Save room' : 'Add room'}</BusyLabel>
          </button>
        </>
      }
    >
      <form id="room-form" className="form" onSubmit={submit} noValidate>
        <div className="form-row">
          <TextField label="Label" value={form.label} onChange={set('label')} maxLength={20} placeholder="A-101" error={errors.label} required />
          <TextField label="Floor" inputMode="numeric" value={form.floor} onChange={set('floor')} hint="0 = ground floor" error={errors.floor} />
        </div>
        <div className="form-row">
          <SelectField label="Type" value={form.kind} onChange={set('kind')} error={errors.kind}>
            <option value="NON_AC">Non-AC</option>
            <option value="AC">AC</option>
          </SelectField>
          <TextField label="Beds" type="number" min={1} max={20} value={form.capacity} onChange={set('capacity')} error={errors.capacity} />
        </div>
        <TextField
          label="Rent per bed (₹ / month)"
          inputMode="numeric"
          value={form.rentPerBed}
          onChange={set('rentPerBed')}
          placeholder="8000"
          error={errors.rentPerBed}
        />
        <TagEditor value={form.tags} onChange={(tags) => setForm((f) => ({ ...f, tags }))} error={errors.tags ?? Object.entries(errors).find(([k]) => k.startsWith('tags['))?.[1]} />
      </form>
    </Modal>
  );
}
