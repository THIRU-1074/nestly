// Who pays for electricity (EB) and internet. Each choice is a radio card with a plain-language
// example worked out from the numbers on screen, so an owner can see what a resident will pay.
import type { ReactNode } from 'react';
import type { ElectricityMode, InternetMode, UtilityPolicy } from '../../../api/types';
import { IconBolt, IconWifi } from '../../../components/Icons';
import { money } from '../../../lib/format';

/** Rupees with up to 2 decimals (the rate per unit). */
function rate(n: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
}

export function validateUtilities(u: UtilityPolicy): Record<string, string> {
  const e: Record<string, string> = {};
  const r = u.electricity.ratePerUnit;
  if (Number.isNaN(r) || r < 0 || r > 100) e['utilities.electricity.ratePerUnit'] = 'Enter a rate from ₹0 to ₹100';
  else if (Math.abs(Math.round(r * 100) - r * 100) > 1e-6) e['utilities.electricity.ratePerUnit'] = 'Use at most 2 decimals, like 9.50';
  else if (u.electricity.mode === 'METERED_PER_ROOM' && r <= 0) e['utilities.electricity.ratePerUnit'] = 'Metered billing needs a rate above ₹0';
  const m = u.internet.monthlyPerResident;
  if (!Number.isInteger(m) || m < 0 || m > 100000) e['utilities.internet.monthlyPerResident'] = 'Enter whole rupees';
  else if (u.internet.mode === 'FIXED_PER_RESIDENT' && m <= 0) e['utilities.internet.monthlyPerResident'] = 'Enter the monthly amount per resident';
  return e;
}

function Choice<T extends string>({
  name,
  value,
  current,
  title,
  onPick,
  children,
}: {
  name: string;
  value: T;
  current: T;
  title: string;
  onPick: (v: T) => void;
  children: ReactNode;
}) {
  const id = `${name}-${value}`;
  const on = current === value;
  return (
    <label htmlFor={id} className={`choice ${on ? 'is-on' : ''}`}>
      <input id={id} type="radio" name={name} value={value} checked={on} onChange={() => onPick(value)} />
      <span className="choice__body">
        <span className="choice__title">{title}</span>
        <span className="choice__text">{children}</span>
      </span>
    </label>
  );
}

export function UtilityFields({
  value,
  errors,
  onChange,
}: {
  value: UtilityPolicy;
  errors: Record<string, string>;
  onChange: (next: UtilityPolicy) => void;
}) {
  const el = value.electricity;
  const net = value.internet;
  const setEl = (patch: Partial<UtilityPolicy['electricity']>) => onChange({ ...value, electricity: { ...el, ...patch } });
  const setNet = (patch: Partial<UtilityPolicy['internet']>) => onChange({ ...value, internet: { ...net, ...patch } });
  const rateErr = errors['utilities.electricity.ratePerUnit'];
  const netErr = errors['utilities.internet.monthlyPerResident'];
  const exRate = el.ratePerUnit > 0 ? el.ratePerUnit : 9;
  const exUnits = 84;
  const exTotal = Math.round(exUnits * exRate * 100) / 100;
  const exFixed = net.monthlyPerResident > 0 ? net.monthlyPerResident : 300;

  return (
    <div className="stack-lg">
      <fieldset className="utility-set">
        <legend className="utility-set__legend">
          <IconBolt size={18} /> Electricity (EB)
        </legend>
        <div className="choices">
          <Choice<ElectricityMode> name="eb-mode" value="INCLUDED" current={el.mode} title="Included in rent" onPick={(mode) => setEl({ mode })}>
            You pay the EB bill. Residents are never charged for electricity.
          </Choice>
          <Choice<ElectricityMode> name="eb-mode" value="METERED_PER_ROOM" current={el.mode} title="Metered per room" onPick={(mode) => setEl({ mode })}>
            Each room has its own sub-meter. You note the reading every month; the room’s units are split between its residents.{' '}
            <em>
              Example: Room B-201 used {exUnits} units × {rate(exRate)} = {rate(exTotal)}, split between 2 residents ={' '}
              {money(Math.ceil(exTotal / 2))} each.
            </em>
          </Choice>
          <Choice<ElectricityMode> name="eb-mode" value="SPLIT_EQUAL" current={el.mode} title="Split the bill equally" onPick={(mode) => setEl({ mode })}>
            Enter the total EB bill each month; everyone charged pays the same share.{' '}
            <em>Example: a ₹12,000 bill shared by 24 residents = ₹500 each.</em>
          </Choice>
        </div>

        {el.mode !== 'INCLUDED' && (
          <div className="form-row utility-set__extra">
            {el.mode === 'METERED_PER_ROOM' ? (
              <div className={`field ${rateErr ? 'field--error' : ''}`}>
                <label className="field__label" htmlFor="eb-rate">
                  Rate per unit (₹ per kWh)
                </label>
                <input
                  id="eb-rate"
                  className="input"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step={0.01}
                  value={Number.isNaN(el.ratePerUnit) ? '' : el.ratePerUnit}
                  onChange={(e) => setEl({ ratePerUnit: e.target.value === '' ? Number.NaN : Number(e.target.value) })}
                  aria-invalid={rateErr ? true : undefined}
                  aria-describedby="eb-rate-hint"
                />
                <p id="eb-rate-hint" className="field__hint">
                  Check your EB bill for the per-unit tariff. Up to 2 decimals, like 9.50.
                </p>
                {rateErr && <p className="field__error">{rateErr}</p>}
              </div>
            ) : (
              <p className="small muted utility-set__note">You enter the bill amount when you generate the charges on the Utilities page.</p>
            )}
            <div className="field">
              <span className="field__label" id="eb-ac-label">
                Who is charged
              </span>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={el.appliesTo === 'AC_ROOMS'}
                  onChange={(e) => setEl({ appliesTo: e.target.checked ? 'AC_ROOMS' : 'ALL_ROOMS' })}
                  aria-describedby="eb-ac-hint"
                />
                <span>Charge AC rooms only</span>
              </label>
              <p id="eb-ac-hint" className="field__hint">
                {el.appliesTo === 'AC_ROOMS'
                  ? 'Only residents of AC rooms pay. Non-AC rooms stay included in rent.'
                  : 'Residents of every room pay.'}
              </p>
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="utility-set">
        <legend className="utility-set__legend">
          <IconWifi size={18} /> Internet
        </legend>
        <div className="choices">
          <Choice<InternetMode> name="net-mode" value="INCLUDED" current={net.mode} title="Included in rent" onPick={(mode) => setNet({ mode })}>
            You pay for the Wi-Fi. Residents are never charged for it.
          </Choice>
          <Choice<InternetMode>
            name="net-mode"
            value="FIXED_PER_RESIDENT"
            current={net.mode}
            title="Fixed amount per resident"
            onPick={(mode) => setNet({ mode })}
          >
            Every resident pays the same amount each month. <em>Example: {money(exFixed)} a month each, whatever the bill.</em>
          </Choice>
          <Choice<InternetMode> name="net-mode" value="SPLIT_EQUAL" current={net.mode} title="Split the bill equally" onPick={(mode) => setNet({ mode })}>
            Enter the broadband bill each month; it is shared equally. <em>Example: a ₹2,400 fibre bill shared by 24 residents = ₹100 each.</em>
          </Choice>
        </div>
        {net.mode === 'FIXED_PER_RESIDENT' && (
          <div className={`field settings-narrow utility-set__extra ${netErr ? 'field--error' : ''}`}>
            <label className="field__label" htmlFor="net-amount">
              Amount per resident (₹ / month)
            </label>
            <input
              id="net-amount"
              className="input"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={Number.isNaN(net.monthlyPerResident) ? '' : net.monthlyPerResident}
              onChange={(e) => setNet({ monthlyPerResident: e.target.value === '' ? Number.NaN : Number(e.target.value) })}
              aria-invalid={netErr ? true : undefined}
            />
            {netErr && <p className="field__error">{netErr}</p>}
          </div>
        )}
      </fieldset>
      <p className="small muted">
        Charges are never added automatically. Each month you review and create them on the Utilities page, and residents pay them like
        rent.
      </p>
    </div>
  );
}
