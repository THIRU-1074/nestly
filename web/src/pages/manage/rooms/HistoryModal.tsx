import { roomsApi } from '../../../api/rooms';
import { Modal } from '../../../components/Modal';
import { AsyncView, EmptyState } from '../../../components/States';
import { useAsync } from '../../../hooks/useAsync';
import { formatDate } from '../../../lib/format';

/** Allotment history, for one room (filtered by label) or the whole PG. */
export function HistoryModal({ roomLabel, onClose }: { roomLabel: string | null; onClose: () => void }) {
  const history = useAsync(async () => {
    const all = await roomsApi.history();
    const rows = roomLabel ? all.filter((h) => h.room === roomLabel) : all;
    return [...rows].sort((a, b) => b.from.localeCompare(a.from));
  }, [roomLabel]);

  return (
    <Modal open wide title={roomLabel ? `History of ${roomLabel}` : 'Allotment history'} onClose={onClose}>
      <AsyncView state={history} empty={<EmptyState title="No allotments yet">Allotments, moves and vacates are recorded here.</EmptyState>}>
        {(rows) => (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Resident</th>
                  {!roomLabel && <th scope="col">Room</th>}
                  <th scope="col">From</th>
                  <th scope="col">To</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((h, i) => (
                  <tr key={`${h.memberId}-${h.from}-${i}`}>
                    <td>{h.displayName}</td>
                    {!roomLabel && <td>{h.room}</td>}
                    <td className="nowrap">{formatDate(h.from)}</td>
                    <td className="nowrap">{h.to ? formatDate(h.to) : <span className="chip chip--good">Current</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncView>
    </Modal>
  );
}
