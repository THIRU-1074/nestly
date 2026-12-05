// Utilities billing for owners and managers: record room meter readings, then preview and create
// electricity (EB) and internet charges for a month. The policy itself lives in PG settings.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { settingsApi } from '../../api/settings';
import type { UtilityPolicy } from '../../api/types';
import { Card, Chip, PageHeader } from '../../components/Bits';
import { TextField } from '../../components/Field';
import { IconBolt, IconCheck, IconSettings, IconWifi } from '../../components/Icons';
import { AsyncView } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { addMonths } from '../../lib/dates';
import { formatPeriod, money } from '../../lib/format';
import { currentPeriod } from './shared';
import { GenerateCharges } from './utilities/GenerateCharges';
import { MeterGrid } from './utilities/MeterGrid';

function Included({ what }: { what: string }) {
  return (
    <div className="calm-state">
      <span className="calm-state__icon" aria-hidden="true">
        <IconCheck size={22} />
      </span>
      <div>
        <p className="strong">Included in rent.</p>
        <p className="small muted">
          Residents are not charged for {what}. <Link to="/manage/settings#utilities">Change this in Settings</Link>.
        </p>
      </div>
    </div>
  );
}

function modeChip(u: UtilityPolicy, which: 'electricity' | 'internet') {
  if (which === 'electricity') {
    const e = u.electricity;
    if (e.mode === 'INCLUDED') return <Chip>Included</Chip>;
    const who = e.appliesTo === 'AC_ROOMS' ? ' · AC rooms only' : '';
    return <Chip tone="accent">{e.mode === 'METERED_PER_ROOM' ? `Metered at ₹${e.ratePerUnit}/unit${who}` : `Split equally${who}`}</Chip>;
  }
  const n = u.internet;
  if (n.mode === 'INCLUDED') return <Chip>Included</Chip>;
  return <Chip tone="accent">{n.mode === 'FIXED_PER_RESIDENT' ? `${money(n.monthlyPerResident)} per resident` : 'Split equally'}</Chip>;
}

export default function UtilitiesPage() {
  useTitle('Utilities');
  const settings = useAsync(() => settingsApi.get(), []);
  // Utilities are billed in arrears, so the natural month to work on is last month.
  const [period, setPeriod] = useState(addMonths(currentPeriod(), -1));

  return (
    <div className="stack-lg">
      <PageHeader
        title="Utilities"
        subtitle="Bill electricity (EB) and internet to residents for a month. They pay these like rent."
        actions={
          <Link to="/manage/settings#utilities" className="btn btn--ghost">
            <IconSettings size={18} /> Utility settings
          </Link>
        }
      />

      <div className="form-row form-row--3 manage-filters">
        <TextField
          label="Month used"
          type="month"
          value={period}
          max={currentPeriod()}
          onChange={(e) => e.target.value && setPeriod(e.target.value)}
          hint={`Charges for ${formatPeriod(period)} fall due next month.`}
        />
      </div>

      <AsyncView state={settings} rows={4}>
        {(s) => {
          const u = s.utilities;
          return (
            <>
              <Card
                title={
                  <span className="row">
                    <IconBolt size={18} /> Electricity (EB)
                  </span>
                }
                actions={modeChip(u, 'electricity')}
              >
                {u.electricity.mode === 'INCLUDED' ? (
                  <Included what="electricity" />
                ) : u.electricity.mode === 'METERED_PER_ROOM' ? (
                  <div className="stack-lg">
                    <div className="stack-sm">
                      <h3 className="section-title">Meter readings for {formatPeriod(period)}</h3>
                      <p className="small muted">
                        Note each room’s sub-meter at the end of the month. Units × ₹{u.electricity.ratePerUnit} is split between the room’s
                        residents.
                      </p>
                    </div>
                    <MeterGrid period={period} />
                    <GenerateCharges utility="electricity" period={period} needsTotal={false} />
                  </div>
                ) : (
                  <GenerateCharges utility="electricity" period={period} needsTotal />
                )}
              </Card>

              <Card
                title={
                  <span className="row">
                    <IconWifi size={18} /> Internet
                  </span>
                }
                actions={modeChip(u, 'internet')}
              >
                {u.internet.mode === 'INCLUDED' ? (
                  <Included what="internet" />
                ) : (
                  <GenerateCharges utility="internet" period={period} needsTotal={u.internet.mode === 'SPLIT_EQUAL'} />
                )}
              </Card>
            </>
          );
        }}
      </AsyncView>
    </div>
  );
}
