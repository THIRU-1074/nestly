// Rooms and beds: occupancy board, create / edit rooms, allot, move and vacate residents.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { membersApi } from '../../api/members';
import { roomsApi } from '../../api/rooms';
import { ROOM_TAG_PRESETS, type MemberPublic, type Room } from '../../api/types';
import { PageHeader, StatTile, Tabs } from '../../components/Bits';
import { IconBed, IconClock, IconPlus, IconTag } from '../../components/Icons';
import { ConfirmDialog } from '../../components/Modal';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { num } from '../../lib/format';
import { AllotModal, type AllotTarget } from './rooms/AllotModal';
import { HistoryModal } from './rooms/HistoryModal';
import { RoomCard } from './rooms/RoomCard';
import { RoomFormModal } from './rooms/RoomFormModal';
import { tagLabel } from './rooms/TagEditor';

type Confirm = { kind: 'vacate'; member: MemberPublic; room: Room } | { kind: 'delete'; room: Room } | null;

export default function RoomsPage() {
  useTitle('Rooms');
  const rooms = useAsync(() => roomsApi.list(), []);
  const members = useAsync(() => membersApi.listAdmin(), []);
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'AC' || params.get('kind') === 'NON_AC' ? (params.get('kind') as Room['kind']) : '';
  const tag = params.get('tag') ?? '';
  const filtering = kind !== '' || tag !== '';
  // The board shows the server's filtered list (GET /api/rooms?kind=&tag=); totals and the allot
  // dialog keep using every room.
  const filtered = useAsync((signal) => (filtering ? roomsApi.list({ kind, tag }, signal) : Promise.resolve(null)), [kind, tag, rooms.data]);
  const setFilter = (k: 'kind' | 'tag', v: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v) next.set(k, v);
        else next.delete(k);
        return next;
      },
      { replace: true },
    );
  const tagOptions = useMemo(() => {
    const seen = new Set<string>(ROOM_TAG_PRESETS);
    for (const r of rooms.data ?? []) for (const t of r.tags) seen.add(t);
    if (tag) seen.add(tag);
    return [...seen].sort();
  }, [rooms.data, tag]);
  const { busy, run } = useAction();
  const [form, setForm] = useState<{ room: Room | null } | null>(null);
  const [allot, setAllot] = useState<AllotTarget | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [history, setHistory] = useState<{ room: string | null } | null>(null);

  const list = rooms.data ?? [];
  const beds = list.reduce((n, r) => n + r.capacity, 0);
  const occupied = list.reduce((n, r) => n + r.occupants.length, 0);
  const candidates = useMemo(
    () => (members.data ?? []).filter((m) => m.role === 'RESIDENT' && (m.status === 'ACTIVE' || m.status === 'INVITED') && !m.room),
    [members.data],
  );
  const shownRooms = filtering ? filtered.data : rooms.data;
  const byFloor = useMemo(() => {
    const sorted = [...(shownRooms ?? [])].sort((a, b) => a.floor - b.floor || a.label.localeCompare(b.label, 'en-IN', { numeric: true }));
    const groups = new Map<number, Room[]>();
    for (const r of sorted) groups.set(r.floor, [...(groups.get(r.floor) ?? []), r]);
    return [...groups.entries()];
  }, [shownRooms]);

  const refresh = () => {
    rooms.reload();
    members.reload();
  };

  const saved = (r: Room) => {
    rooms.setData((prev) => (prev?.some((x) => x.id === r.id) ? prev.map((x) => (x.id === r.id ? r : x)) : [...(prev ?? []), r]));
    setForm(null);
  };

  const doConfirm = async () => {
    if (!confirm) return;
    if (confirm.kind === 'vacate') {
      const out = await run(() => roomsApi.vacate(confirm.member.id), `${confirm.member.displayName} vacated from ${confirm.room.label}`);
      if (out !== undefined) refresh();
    } else {
      const out = await run(() => roomsApi.remove(confirm.room.id), `Room ${confirm.room.label} deleted`);
      if (out !== undefined) rooms.setData((prev) => prev?.filter((r) => r.id !== confirm.room.id));
    }
    setConfirm(null);
  };

  return (
    <div className="stack-lg">
      <PageHeader
        title="Rooms"
        subtitle="Tap a room to allot a bed, move or vacate someone."
        actions={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setHistory({ room: null })}>
              <IconClock size={18} /> History
            </button>
            <button type="button" className="btn btn--primary" onClick={() => setForm({ room: null })}>
              <IconPlus size={18} /> Add room
            </button>
          </>
        }
      />

      {rooms.data && list.length > 0 && (
        <div className="tiles">
          <StatTile label="Occupancy" value={beds ? `${Math.round((occupied / beds) * 100)}%` : '—'} hint={`${occupied} of ${beds} beds`} tone="accent" />
          <StatTile label="Free beds" value={num(beds - occupied)} tone={beds - occupied > 0 ? 'good' : undefined} />
          <StatTile label="Rooms" value={num(list.length)} />
          <StatTile label="Waiting for a room" value={num(candidates.length)} tone={candidates.length ? 'warn' : undefined} />
        </div>
      )}

      {rooms.data && list.length > 0 && (
        <div className="filter-bar" role="search" aria-label="Filter rooms">
          <Tabs<'' | Room['kind']>
            label="Room type"
            value={kind}
            onChange={(v) => setFilter('kind', v)}
            options={[
              { value: '', label: 'All rooms' },
              { value: 'AC', label: 'AC' },
              { value: 'NON_AC', label: 'Non-AC' },
            ]}
          />
          <div className="filter-bar__tag">
            <label htmlFor="room-tag-filter" className="visually-hidden">
              Tag
            </label>
            <select id="room-tag-filter" className="input input--select" value={tag} onChange={(e) => setFilter('tag', e.target.value)}>
              <option value="">Any tag</option>
              {tagOptions.map((t) => (
                <option key={t} value={t}>
                  {tagLabel(t)}
                </option>
              ))}
            </select>
          </div>
          {filtering && (
            <button type="button" className="link-btn small" onClick={() => setParams({}, { replace: true })}>
              Clear filters
            </button>
          )}
          {filtering && filtered.data && (
            <p className="small muted filter-bar__count" aria-live="polite">
              {filtered.data.length} of {list.length} rooms
            </p>
          )}
        </div>
      )}

      <AsyncView
        state={filtering ? { ...filtered, data: filtered.data ?? undefined } : rooms}
        rows={4}
        empty={
          filtering ? (
            <EmptyState title="No rooms match" icon={<IconTag size={28} />}>
              <p>Try another type or tag, or clear the filters.</p>
            </EmptyState>
          ) : (
            <EmptyState title="No rooms yet" icon={<IconBed size={28} />}>
              <p>Add your rooms with their beds and rent, then allot residents.</p>
            </EmptyState>
          )
        }
      >
        {() => (
          <div className="stack-lg">
            {byFloor.map(([floor, floorRooms]) => (
              <section key={floor} className="stack-sm" aria-label={`Floor ${floor}`}>
                <h2 className="section-title">{floor === 0 ? 'Ground floor' : floor < 0 ? `Basement ${-floor}` : `Floor ${floor}`}</h2>
                <div className="room-grid">
                  {floorRooms.map((r) => (
                    <RoomCard
                      key={r.id}
                      room={r}
                      onEdit={() => setForm({ room: r })}
                      onDelete={() => setConfirm({ kind: 'delete', room: r })}
                      onAllot={() => setAllot({ kind: 'allot', room: r })}
                      onMove={(m) => setAllot({ kind: 'move', member: m, from: r })}
                      onVacate={(m) => setConfirm({ kind: 'vacate', member: m, room: r })}
                      onHistory={() => setHistory({ room: r.label })}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </AsyncView>

      {form && <RoomFormModal room={form.room} onClose={() => setForm(null)} onSaved={saved} />}
      {allot && (
        <AllotModal
          target={allot}
          rooms={list}
          candidates={candidates}
          onClose={() => setAllot(null)}
          onDone={() => {
            setAllot(null);
            refresh();
          }}
        />
      )}
      {history && <HistoryModal roomLabel={history.room} onClose={() => setHistory(null)} />}

      <ConfirmDialog
        open={confirm?.kind === 'vacate'}
        title={confirm?.kind === 'vacate' ? `Vacate ${confirm.member.displayName}?` : 'Vacate'}
        message={
          confirm?.kind === 'vacate' && (
            <p>
              Their bed in {confirm.room.label} becomes free from today. Their account stays active; deactivate them from Members if
              they have left the PG.
            </p>
          )
        }
        confirmLabel="Vacate"
        danger
        busy={busy}
        onConfirm={() => void doConfirm()}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm?.kind === 'delete'}
        title={confirm?.kind === 'delete' ? `Delete room ${confirm.room.label}?` : 'Delete'}
        message={<p>Rooms with allotment history cannot be deleted; edit them instead.</p>}
        confirmLabel="Delete room"
        danger
        busy={busy}
        onConfirm={() => void doConfirm()}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}
