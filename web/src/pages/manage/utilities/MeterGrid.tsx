// Monthly sub-meter readings, one row per room. Opening defaults to last month's closing; the
// units column updates as you type. Everything is saved in one go (all-or-nothing on the server).
import { useMemo, useState } from 'react';
import { utilitiesApi } from '../../../api/utilities';
import type { MeterReadingRow, MeterReadingsReq } from '../../../api/types';
import { BusyLabel, Chip } from '../../../components/Bits';
import { IconBolt } from '../../../components/Icons';
import { AsyncView, EmptyState, Loading } from '../../../components/States';
import { useToast } from '../../../components/Toasts';
import { useDoneFlash } from '../../../hooks/useAction';
import { useAsync } from '../../../hooks/useAsync';
import { formatPeriod, num } from '../../../lib/format';
import { KindChip } from '../rooms/RoomCard';
import { fieldErrors } from '../shared';

interface Draft {
  opening: string;
  closing: string;
}

function toDrafts(rows: MeterReadingRow[]): Record<number, Draft> {
  const out: Record<number, Draft> = {};
  for (const r of rows) out[r.roomId] = { opening: r.opening === null ? '' : String(r.opening), closing: r.closing === null ? '' : String(r.closing) };
  return out;
}

const WHOLE = /^\d{1,9}$/;

function Grid({ period, rows, onSaved }: { period: string; rows: MeterReadingRow[]; onSaved: (rows: MeterReadingRow[]) => void }) {
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() => toDrafts(rows));
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, flash] = useDoneFlash();

  const set = (roomId: number, k: keyof Draft, v: string) => {
    setDrafts((d) => ({ ...d, [roomId]: { ...(d[roomId] ?? { opening: '', closing: '' }), [k]: v.replace(/[^\d]/g, '') } }));
    setErrors((e) => ({ ...e, [roomId]: '' }));
  };

  const changed = useMemo(
    () =>
      rows.filter((r) => {
        const d = drafts[r.roomId];
        if (!d || d.closing === '') return false;
        return d.closing !== String(r.closing ?? '') || d.opening !== String(r.opening ?? '') || !r.recorded;
      }),
    [rows, drafts],
  );

  const save = async () => {
    const local: Record<number, string> = {};
    const readings: MeterReadingsReq['readings'] = [];
    for (const r of changed) {
      const d = drafts[r.roomId] as Draft;
      if (!WHOLE.test(d.closing)) local[r.roomId] = 'Enter the closing reading in whole units';
      else if (d.opening !== '' && !WHOLE.test(d.opening)) local[r.roomId] = 'Enter the opening reading in whole units';
      else if (d.opening !== '' && Number(d.closing) < Number(d.opening)) local[r.roomId] = 'Closing cannot be less than opening';
      else readings.push(d.opening === '' ? { roomId: r.roomId, closing: Number(d.closing) } : { roomId: r.roomId, opening: Number(d.opening), closing: Number(d.closing) });
    }
    setErrors(local);
    if (Object.keys(local).length) {
      toast.show('Some readings need fixing', 'error');
      return;
    }
    setBusy(true);
    try {
      const saved = await utilitiesApi.saveReadings({ period, readings });
      toast.show(`${readings.length} reading${readings.length === 1 ? '' : 's'} saved for ${formatPeriod(period)}`, 'success');
      flash();
      onSaved(saved);
      setDrafts(toDrafts(saved));
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) {
        // Keys look like "readings[2].closing": map the index back to the room it was sent for.
        const mapped: Record<number, string> = {};
        for (const [k, msg] of Object.entries(fe)) {
          const m = /^readings\[(\d+)\]\.(\w+)$/.exec(k);
          const sent = m ? readings[Number(m[1])] : undefined;
          if (sent && m) mapped[sent.roomId] = `${m[2] === 'opening' ? 'Opening' : 'Closing'} ${msg}`;
        }
        setErrors(mapped);
      }
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const recorded = rows.filter((r) => r.recorded).length;

  return (
    <div className="stack">
      <div className="table-wrap">
        <table className="table rtable meter-table">
          <thead>
            <tr>
              <th scope="col">Room</th>
              <th scope="col" className="num">
                Opening
              </th>
              <th scope="col" className="num">
                Closing
              </th>
              <th scope="col" className="num">
                Units
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const d = drafts[r.roomId] ?? { opening: '', closing: '' };
              const units = d.opening !== '' && d.closing !== '' ? Number(d.closing) - Number(d.opening) : null;
              const err = errors[r.roomId];
              return (
                <tr key={r.roomId} className={r.billable ? '' : 'is-dim'}>
                  <td className="rtable__main">
                    <span className="row row--nowrap">
                      <span className="strong">{r.roomLabel}</span>
                      <KindChip kind={r.kind} />
                      {r.recorded && <Chip tone="good">Saved</Chip>}
                    </span>
                    <span className="tiny muted">
                      {r.residents} resident{r.residents === 1 ? '' : 's'}
                      {!r.billable && ' · not charged (Non-AC)'}
                    </span>
                    {err && (
                      <span className="field__error meter-table__err" role="alert">
                        {err}
                      </span>
                    )}
                  </td>
                  <td data-label="Opening" className="num">
                    <input
                      className="input input--num"
                      inputMode="numeric"
                      value={d.opening}
                      onChange={(e) => set(r.roomId, 'opening', e.target.value)}
                      placeholder="—"
                      aria-label={`${r.roomLabel} opening reading`}
                      aria-invalid={err ? true : undefined}
                    />
                  </td>
                  <td data-label="Closing" className="num">
                    <input
                      className="input input--num"
                      inputMode="numeric"
                      value={d.closing}
                      onChange={(e) => set(r.roomId, 'closing', e.target.value)}
                      placeholder="—"
                      aria-label={`${r.roomLabel} closing reading`}
                      aria-invalid={err ? true : undefined}
                    />
                  </td>
                  <td data-label="Units" className={`num strong ${units !== null && units < 0 ? 'text-bad' : ''}`}>
                    {units === null ? <span className="muted">—</span> : num(units)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row row--between">
        <span className="small muted">
          {recorded} of {rows.length} rooms recorded{changed.length > 0 && ` · ${changed.length} to save`}
        </span>
        <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={busy || changed.length === 0}>
          <BusyLabel busy={busy} done={done}>
            Save readings
          </BusyLabel>
        </button>
      </div>
    </div>
  );
}

export function MeterGrid({ period, onSaved }: { period: string; onSaved?: () => void }) {
  const rows = useAsync((signal) => utilitiesApi.readings(period, signal), [period]);
  // Never show last month's rows under a new month: the grid's drafts are seeded once per mount.
  if (rows.loading) return <Loading rows={4} label="Loading meter readings" />;
  return (
    <AsyncView
      state={rows}
      rows={4}
      empty={
        <EmptyState title="No rooms yet" icon={<IconBolt size={28} />}>
          Add rooms first; each room gets a meter row here.
        </EmptyState>
      }
    >
      {(list) => (
        <Grid
          key={period}
          period={period}
          rows={list}
          onSaved={(saved) => {
            rows.setData(() => saved);
            onSaved?.();
          }}
        />
      )}
    </AsyncView>
  );
}
