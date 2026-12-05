import type { MemberPublic, Room } from '../../../api/types';
import { Chip } from '../../../components/Bits';
import { IconClock, IconEdit, IconPlus, IconSparkle, IconTrash } from '../../../components/Icons';
import { money } from '../../../lib/format';
import { tagLabel } from './TagEditor';

/** AC rooms get a cool blue chip with a snowflake-like mark; Non-AC a plain one. */
export function KindChip({ kind }: { kind: Room['kind'] }) {
  return kind === 'AC' ? (
    <Chip tone="info">
      <IconSparkle size={12} /> AC
    </Chip>
  ) : (
    <Chip tone="neutral">Non-AC</Chip>
  );
}

function floorName(floor: number): string {
  if (floor === 0) return 'Ground floor';
  if (floor < 0) return `Basement ${-floor}`;
  return `Floor ${floor}`;
}

/** One room: bed dots (filled = occupied), occupants with move / vacate, and room actions. */
export function RoomCard({
  room,
  onEdit,
  onDelete,
  onAllot,
  onMove,
  onVacate,
  onHistory,
}: {
  room: Room;
  onEdit: () => void;
  onDelete: () => void;
  onAllot: () => void;
  onMove: (m: MemberPublic) => void;
  onVacate: (m: MemberPublic) => void;
  onHistory: () => void;
}) {
  const free = room.capacity - room.occupants.length;
  const beds = Array.from({ length: room.capacity }, (_, i) => room.occupants[i] ?? null);

  return (
    <article className={`room-card ${free === 0 ? 'room-card--full' : ''}`} aria-label={`Room ${room.label}`}>
      <header className="room-card__head">
        <div>
          <h3 className="room-card__label">{room.label}</h3>
          <p className="tiny muted">
            {floorName(room.floor)} · {money(room.rentPerBed)}/bed
          </p>
        </div>
        <KindChip kind={room.kind} />
      </header>

      {room.tags.length > 0 && (
        <ul className="room-tags" aria-label="Tags">
          {room.tags.map((t) => (
            <li key={t} className="room-tag">
              {tagLabel(t)}
            </li>
          ))}
        </ul>
      )}

      <div className="beds" role="img" aria-label={`${room.occupants.length} of ${room.capacity} beds occupied`}>
        {beds.map((m, i) => (
          <span key={i} className={`bed ${m ? 'bed--taken' : ''}`} title={m ? m.displayName : 'Free bed'} />
        ))}
        <span className="small muted beds__text">{free === 0 ? 'Full' : `${free} free`}</span>
      </div>

      {room.occupants.length > 0 ? (
        <ul className="room-card__people">
          {room.occupants.map((m) => (
            <li key={m.id} className="room-card__person">
              <span className="grow truncate">
                {m.displayName} <span className="mono tiny muted">{m.memberCode}</span>
              </span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onMove(m)} aria-label={`Move ${m.displayName}`}>
                Move
              </button>
              <button type="button" className="btn btn--danger-ghost btn--sm" onClick={() => onVacate(m)} aria-label={`Vacate ${m.displayName}`}>
                Vacate
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">Empty room</p>
      )}

      <footer className="room-card__foot">
        {free > 0 && (
          <button type="button" className="btn btn--soft btn--sm" onClick={onAllot}>
            <IconPlus size={16} /> Allot
          </button>
        )}
        <button type="button" className="icon-btn icon-btn--sm" onClick={onHistory} aria-label={`History of ${room.label}`} title="History">
          <IconClock size={18} />
        </button>
        <button type="button" className="icon-btn icon-btn--sm" onClick={onEdit} aria-label={`Edit ${room.label}`} title="Edit">
          <IconEdit size={18} />
        </button>
        {room.occupants.length === 0 && (
          <button type="button" className="icon-btn icon-btn--sm" onClick={onDelete} aria-label={`Delete ${room.label}`} title="Delete">
            <IconTrash size={18} />
          </button>
        )}
      </footer>
    </article>
  );
}
