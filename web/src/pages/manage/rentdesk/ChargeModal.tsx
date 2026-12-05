import { useState, type FormEvent } from 'react';
import { membersApi } from '../../../api/members';
import { rentApi } from '../../../api/rent';
import { SelectField, TextField } from '../../../components/Field';
import { BusyLabel } from '../../../components/Bits';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';
import { useAsync } from '../../../hooks/useAsync';
import { formatPeriod, money } from '../../../lib/format';
import { fieldErrors, parseRupees } from '../shared';

/** Adds a one-off charge (electricity, damage, laundry...) as an extra due. */
export function ChargeModal({ period, onClose, onAdded }: { period: string; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const members = useAsync(async () => (await membersApi.listAdmin()).filter((m) => m.status === 'ACTIVE' && m.role === 'RESIDENT'), []);
  const [memberId, setMemberId] = useState('');
  const [month, setMonth] = useState(period);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!memberId) local.memberId = 'Choose a resident';
    const rupees = parseRupees(amount);
    if (Number.isNaN(rupees) || rupees <= 0) local.amount = 'Enter whole rupees, like 450';
    if (!note.trim()) local.note = 'Say what it is for, like “Electricity, November”';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await rentApi.addCharge({ memberId: Number(memberId), period: month, amount: rupees, note: note.trim() });
      toast.show(`${money(rupees)} charge added for ${formatPeriod(month)}`, 'success');
      onAdded();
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
      title="Add extra charge"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="charge-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy}>Add charge</BusyLabel>
          </button>
        </>
      }
    >
      <form id="charge-form" className="form" onSubmit={submit} noValidate>
        <SelectField
          label="Resident"
          value={memberId}
          onChange={(e) => setMemberId(e.target.value)}
          error={errors.memberId}
          hint={members.error ? 'Could not load residents.' : undefined}
        >
          <option value="">{members.loading ? 'Loading residents…' : 'Choose a resident'}</option>
          {(members.data ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.fullName} ({m.memberCode}){m.room ? ` · ${m.room}` : ''}
            </option>
          ))}
        </SelectField>
        <div className="form-row">
          <TextField label="Month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} error={errors.period} />
          <TextField label="Amount (₹)" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} />
        </div>
        <TextField label="What is it for?" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
      </form>
    </Modal>
  );
}
