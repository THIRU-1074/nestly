// Rent desk for owners and managers: verify uploaded payment proofs, see dues by month, generate
// monthly rent and add extra charges.
import { useState } from 'react';
import { rentApi } from '../../api/rent';
import { PageHeader, Tabs } from '../../components/Bits';
import { IconCalendar, IconPlus } from '../../components/Icons';
import { ConfirmDialog } from '../../components/Modal';
import { useToast } from '../../components/Toasts';
import { useAction } from '../../hooks/useAction';
import { useTitle } from '../../hooks/useTitle';
import { formatPeriod } from '../../lib/format';
import { ChargeModal } from './rentdesk/ChargeModal';
import { DuesPanel } from './rentdesk/DuesPanel';
import { PaymentQueue } from './rentdesk/PaymentQueue';
import { currentPeriod } from './shared';

type Tab = 'queue' | 'dues';

export default function RentDeskPage() {
  useTitle('Rent desk');
  const [tab, setTab] = useState<Tab>('queue');
  const [period, setPeriod] = useState(currentPeriod());
  const [version, setVersion] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [charging, setCharging] = useState(false);
  const { busy, run } = useAction();
  const toast = useToast();

  const bump = () => setVersion((v) => v + 1);

  const generate = async () => {
    const out = await run(() => rentApi.generate(period));
    setGenerating(false);
    if (out) {
      toast.show(
        out.created === 0 ? `Rent for ${formatPeriod(period)} was already generated` : `${out.created} dues created for ${formatPeriod(period)}`,
        'success',
      );
      bump();
      setTab('dues');
    }
  };

  return (
    <div className="stack-lg">
      <PageHeader
        title="Rent desk"
        subtitle="Check each proof against your UPI or bank app before approving."
        actions={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setCharging(true)}>
              <IconPlus size={18} /> Add extra charge
            </button>
            <button type="button" className="btn btn--primary" onClick={() => setGenerating(true)}>
              <IconCalendar size={18} /> Generate rent for {formatPeriod(period)}
            </button>
          </>
        }
      />

      <Tabs<Tab>
        label="Rent desk sections"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'queue', label: 'Verification queue' },
          { value: 'dues', label: 'Dues' },
        ]}
      />

      {tab === 'queue' ? <PaymentQueue onDecided={bump} /> : <DuesPanel period={period} onPeriod={setPeriod} version={version} />}

      <ConfirmDialog
        open={generating}
        title={`Generate rent for ${formatPeriod(period)}?`}
        message={
          <>
            <p>One due is created for every active resident with a room, using their monthly rent.</p>
            <p>Running it again for the same month does nothing, so it is safe to repeat. Change the month on the Dues tab.</p>
          </>
        }
        confirmLabel="Generate"
        busy={busy}
        onConfirm={() => void generate()}
        onClose={() => setGenerating(false)}
      />

      {charging && (
        <ChargeModal
          period={period}
          onClose={() => setCharging(false)}
          onAdded={() => {
            setCharging(false);
            bump();
          }}
        />
      )}
    </div>
  );
}
