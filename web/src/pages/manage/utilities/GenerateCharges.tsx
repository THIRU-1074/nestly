// "Generate EB / internet charges": always previews first (dryRun), showing each resident's line,
// rooms skipped for missing readings and lines already billed, then creates the dues on confirm.
import { useState } from 'react';
import { ApiError } from '../../../api/client';
import { utilitiesApi } from '../../../api/utilities';
import type { Utility, UtilityGenerateRes } from '../../../api/types';
import { BusyLabel, Chip, CountUp } from '../../../components/Bits';
import { TextField } from '../../../components/Field';
import { IconAlert, IconBolt, IconCheck, IconWifi } from '../../../components/Icons';
import { Modal } from '../../../components/Modal';
import { EmptyState } from '../../../components/States';
import { useToast } from '../../../components/Toasts';
import { useAction } from '../../../hooks/useAction';
import { formatPeriodShort, money, num } from '../../../lib/format';
import { parseRupees } from '../shared';

const NAME: Record<Utility, string> = { electricity: 'EB', internet: 'internet' };

function Preview({ res }: { res: UtilityGenerateRes }) {
  const fresh = res.lines.filter((l) => !l.alreadyBilled);
  const billed = res.lines.filter((l) => l.alreadyBilled);
  const metered = res.mode === 'METERED_PER_ROOM';
  return (
    <div className="stack">
      <div className="tiles">
        <div className="tile tile--accent">
          <span className="tile__label">To charge</span>
          <span className="tile__value">
            <CountUp value={res.totalCharged} format={money} fromZero />
          </span>
          <span className="tile__hint">
            {res.created} new charge{res.created === 1 ? '' : 's'}
          </span>
        </div>
        <div className="tile">
          <span className="tile__label">Already billed</span>
          <span className="tile__value">{num(billed.length)}</span>
          <span className="tile__hint">skipped, not charged twice</span>
        </div>
      </div>

      {res.missingReadings.length > 0 && (
        <div className="notice notice--warn" role="status">
          <IconAlert size={18} />
          <p>
            <strong>No meter reading for {res.missingReadings.join(', ')}.</strong> Residents of these rooms are skipped. Save their readings,
            then generate again to bill them.
          </p>
        </div>
      )}

      {res.lines.length === 0 ? (
        <EmptyState title="Nobody to charge">No active residents with a room match this policy for {formatPeriodShort(res.period)}.</EmptyState>
      ) : (
        <div className="table-wrap">
          <table className="table rtable">
            <thead>
              <tr>
                <th scope="col">Resident</th>
                <th scope="col">Room</th>
                {metered && (
                  <th scope="col" className="num">
                    Room units
                  </th>
                )}
                <th scope="col" className="num">
                  Amount
                </th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {[...fresh, ...billed].map((l) => (
                <tr key={l.member.id} className={l.alreadyBilled ? 'is-dim' : ''}>
                  <td className="rtable__main">
                    <span className="strong">{l.member.displayName}</span> <span className="mono tiny muted">{l.member.memberCode}</span>
                  </td>
                  <td data-label="Room">{l.roomLabel}</td>
                  {metered && (
                    <td data-label="Room units" className="num">
                      {l.units === null || l.units === undefined ? '—' : num(l.units)}
                    </td>
                  )}
                  <td data-label="Amount" className="num strong">
                    {money(l.amount)}
                  </td>
                  <td data-label="Status">{l.alreadyBilled ? <Chip>Already billed</Chip> : <Chip tone="accent">New</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small muted">Amounts are rounded up to the next rupee per person. Charges are due on your rent due day next month.</p>
    </div>
  );
}

export function GenerateCharges({ utility, period, needsTotal }: { utility: Utility; period: string; needsTotal: boolean }) {
  const toast = useToast();
  const [total, setTotal] = useState('');
  const [totalErr, setTotalErr] = useState<string>();
  const [preview, setPreview] = useState<UtilityGenerateRes | null>(null);
  const previewing = useAction();
  const creating = useAction();
  const label = `Generate ${NAME[utility]} charges`;

  const req = () => {
    if (!needsTotal) return { period };
    return { period, totalBill: parseRupees(total) };
  };

  const openPreview = async () => {
    if (needsTotal) {
      const n = parseRupees(total);
      if (Number.isNaN(n) || n <= 0) {
        setTotalErr('Enter the bill total in whole rupees');
        return;
      }
    }
    setTotalErr(undefined);
    const out = await previewing.run(() => utilitiesApi.generate(utility, { ...req(), dryRun: true }));
    if (out) setPreview(out);
  };

  const confirm = async () => {
    const out = await creating.run(async () => {
      try {
        return await utilitiesApi.generate(utility, { ...req(), dryRun: false });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'INVALID_STATE') throw new Error('This utility is included in rent now. Change it in Settings.');
        throw e;
      }
    });
    if (out) {
      toast.show(
        out.created === 0
          ? 'Nothing new to charge. Everyone was already billed.'
          : `${out.created} ${NAME[utility]} charge${out.created === 1 ? '' : 's'} created, ${money(out.totalCharged)} in all`,
        'success',
      );
      setPreview(null);
    }
  };

  return (
    <div className="stack">
      <div className="generate-row">
        {needsTotal && (
          <TextField
            label={`Total ${utility === 'electricity' ? 'EB' : 'internet'} bill for ${formatPeriodShort(period)} (₹)`}
            inputMode="numeric"
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            placeholder={utility === 'electricity' ? '12000' : '2400'}
            error={totalErr}
            hint="Shared equally by everyone who is charged."
          />
        )}
        <button type="button" className="btn btn--primary" onClick={() => void openPreview()} disabled={previewing.busy}>
          <BusyLabel busy={previewing.busy}>
            {utility === 'electricity' ? <IconBolt size={18} /> : <IconWifi size={18} />} {label}
          </BusyLabel>
        </button>
      </div>

      <Modal
        open={preview !== null}
        wide
        title={`Preview: ${utility === 'electricity' ? 'electricity' : 'internet'} for ${formatPeriodShort(period)}`}
        onClose={() => setPreview(null)}
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setPreview(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary" onClick={() => void confirm()} disabled={creating.busy || !preview || preview.created === 0}>
              <BusyLabel busy={creating.busy}>
                <IconCheck size={18} />{' '}
                {preview && preview.created > 0 ? `Create ${preview.created} charge${preview.created === 1 ? '' : 's'} (${money(preview.totalCharged)})` : 'Nothing to create'}
              </BusyLabel>
            </button>
          </>
        }
      >
        {preview && <Preview res={preview} />}
      </Modal>
    </div>
  );
}
