// Allot a resident to a room, or move an occupant to another room. Both use
// POST /api/manage/allotments, which moves the member if they already have a room.
import { useState } from 'react';
import { roomsApi } from '../../../api/rooms';
import type { MemberAdmin, MemberPublic, Room } from '../../../api/types';
import { EmptyState } from '../../../components/States';
import { SelectField } from '../../../components/Field';
import { Modal } from '../../../components/Modal';
import { useAction } from '../../../hooks/useAction';
import { enumLabel, money } from '../../../lib/format';

export type AllotTarget = { kind: 'allot'; room: Room } | { kind: 'move'; member: MemberPublic; from: Room };

export function AllotModal({
  target,
  rooms,
  candidates,
  onClose,
  onDone,
}: {
  target: AllotTarget;
  rooms: Room[];
  /** Residents without a room (ACTIVE or INVITED). */
  candidates: MemberAdmin[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, run } = useAction();
  const [choice, setChoice] = useState('');
  const freeRooms = rooms.filter((r) => r.occupants.length < r.capacity && (target.kind === 'allot' || r.id !== target.from.id));

  const submit = async () => {
    if (!choice) return;
    const memberId = target.kind === 'allot' ? Number(choice) : target.member.id;
    const roomId = target.kind === 'allot' ? target.room.id : Number(choice);
    const room = rooms.find((r) => r.id === roomId);
    const out = await run(() => roomsApi.allot(memberId, roomId), `Allotted to ${room?.label ?? 'the room'}`);
    if (out) onDone();
  };

  const title = target.kind === 'allot' ? `Allot a bed in ${target.room.label}` : `Move ${target.member.displayName}`;
  const options = target.kind === 'allot' ? candidates : freeRooms;

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void submit()} disabled={busy || !choice}>
            {target.kind === 'allot' ? 'Allot bed' : 'Move'}
          </button>
        </>
      }
    >
      {options.length === 0 ? (
        <EmptyState title={target.kind === 'allot' ? 'Everyone has a room' : 'No other room has a free bed'}>
          {target.kind === 'allot'
            ? 'Add a resident from Members first; they show up here until they are allotted.'
            : 'Add a room or free up a bed first.'}
        </EmptyState>
      ) : target.kind === 'allot' ? (
        <div className="stack">
          <p className="ink-2">
            {target.room.capacity - target.room.occupants.length} of {target.room.capacity} beds free · {money(target.room.rentPerBed)} per bed
          </p>
          <SelectField label="Resident" value={choice} onChange={(e) => setChoice(e.target.value)} hint="Residents without a room, including invited ones who have not joined yet.">
            <option value="">Choose a resident</option>
            {candidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName} ({m.memberCode}){m.status === 'INVITED' ? ' · invited' : ''}
              </option>
            ))}
          </SelectField>
        </div>
      ) : (
        <div className="stack">
          <p className="ink-2">Currently in {target.from.label}. Their allotment history keeps both rooms.</p>
          <SelectField label="New room" value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="">Choose a room</option>
            {freeRooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label} · {enumLabel(r.kind)} · {r.capacity - r.occupants.length} free · {money(r.rentPerBed)}
              </option>
            ))}
          </SelectField>
        </div>
      )}
    </Modal>
  );
}
