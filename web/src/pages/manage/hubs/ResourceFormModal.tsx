import { useState, type FormEvent } from 'react';
import { ApiError } from '../../../api/client';
import { hubsApi } from '../../../api/hubs';
import type { Hub, HubResource } from '../../../api/types';
import { TextArea, TextField } from '../../../components/Field';
import { BusyLabel } from '../../../components/Bits';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';

/** Suggested kinds per hub; the contract keeps `kind` free text. */
export const KIND_SUGGESTIONS: Record<Hub, string[]> = {
  WORKSPACE: ['DESK', 'MEETING_ROOM', 'PHONE_BOOTH'],
  PLAY: ['BOARD_GAME', 'SPORT', 'CONSOLE', 'CARD_GAME'],
};

interface Form {
  name: string;
  kind: string;
  capacity: string;
  description: string;
  active: boolean;
}

export function ResourceFormModal({
  hub,
  resource,
  onClose,
  onSaved,
}: {
  hub: Hub;
  /** null = create a new resource. */
  resource: HubResource | null;
  onClose: () => void;
  onSaved: (r: HubResource) => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => ({
    name: resource?.name ?? '',
    kind: resource?.kind ?? KIND_SUGGESTIONS[hub][0] ?? '',
    capacity: String(resource?.capacity ?? 1),
    description: resource?.description ?? '',
    active: resource?.active ?? true,
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const listId = `kinds-${hub}`;

  const set = (k: 'name' | 'kind' | 'capacity' | 'description') => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const capacity = Number(form.capacity);
    const local: Record<string, string> = {};
    if (!form.name.trim()) local.name = 'Give it a name, like “Desk 3” or “Carrom”';
    if (!form.kind.trim()) local.kind = 'Pick or type a kind';
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 50) local.capacity = 'Between 1 and 50';
    setErrors(local);
    if (Object.keys(local).length) return;
    const body = {
      name: form.name.trim(),
      kind: form.kind.trim().toUpperCase().replace(/\s+/g, '_'),
      capacity,
      description: form.description.trim(),
    };
    setBusy(true);
    try {
      const saved = resource
        ? await hubsApi.updateResource(hub, resource.id, { ...body, active: form.active })
        : await hubsApi.createResource(hub, body);
      toast.show(resource ? `${saved.name} updated` : `${saved.name} added`, 'success');
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) setErrors(err.errors);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={resource ? `Edit ${resource.name}` : hub === 'WORKSPACE' ? 'Add a desk or room' : 'Add a game or equipment'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="resource-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy}>Save</BusyLabel>
          </button>
        </>
      }
    >
      <form id="resource-form" className="form" onSubmit={submit} noValidate>
        <TextField
          label="Name"
          value={form.name}
          onChange={set('name')}
          maxLength={60}
          placeholder={hub === 'WORKSPACE' ? 'Desk 3' : 'Table tennis'}
          error={errors.name}
          required
        />
        <div className="form-row">
          <TextField
            label="Kind"
            value={form.kind}
            onChange={set('kind')}
            list={listId}
            maxLength={30}
            hint="A tag such as DESK or BOARD_GAME."
            error={errors.kind}
          />
          <TextField
            label="Capacity"
            type="number"
            inputMode="numeric"
            min={1}
            max={50}
            value={form.capacity}
            onChange={set('capacity')}
            hint="People at once."
            error={errors.capacity}
          />
        </div>
        <datalist id={listId}>
          {KIND_SUGGESTIONS[hub].map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        <TextArea
          label="Description (optional)"
          rows={3}
          maxLength={300}
          value={form.description}
          onChange={set('description')}
          placeholder={hub === 'WORKSPACE' ? 'Window seat, power socket, monitor' : 'Bats and balls with the warden'}
          error={errors.description}
        />
        {resource && (
          <label className="switch">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
            <span>
              <span className="strong">Bookable</span>
              <span className="small muted"> · turn off while it is broken or under repair</span>
            </span>
          </label>
        )}
      </form>
    </Modal>
  );
}
