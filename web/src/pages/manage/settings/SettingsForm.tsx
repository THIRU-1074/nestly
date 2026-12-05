// The PG settings form. Saving refreshes the signed-in Me so the name and accent colour update
// across the app immediately.
import { useEffect, useState, type FormEvent } from 'react';
import { membersApi } from '../../../api/members';
import { settingsApi } from '../../../api/settings';
import type { PgSettings } from '../../../api/types';
import { useAuth } from '../../../auth/AuthContext';
import { BusyLabel, Card } from '../../../components/Bits';
import { useDoneFlash } from '../../../hooks/useAction';
import { TextArea, TextField } from '../../../components/Field';
import { useToast } from '../../../components/Toasts';
import { fieldErrors } from '../shared';
import { CutoffFields } from './CutoffFields';
import { UtilityFields, validateUtilities } from './UtilityFields';

const HEX = /^#[0-9a-fA-F]{6}$/;

function validate(s: PgSettings): Record<string, string> {
  const e: Record<string, string> = {};
  if (!s.name.trim()) e.name = 'Enter the PG name';
  if (!HEX.test(s.accent)) e.accent = 'Use a colour like #0F766E';
  if (!Number.isInteger(s.rentDueDay) || s.rentDueDay < 1 || s.rentDueDay > 28) e.rentDueDay = 'Pick a day from 1 to 28';
  if (!Number.isInteger(s.mealCostPerPlate) || s.mealCostPerPlate < 0 || s.mealCostPerPlate > 10000) e.mealCostPerPlate = 'Enter whole rupees from 0 to 10,000';
  if (s.upiId && !/^[\w.\-]{2,}@[\w.\-]{2,}$/.test(s.upiId.trim())) e.upiId = 'A UPI ID looks like name@bank';
  if (s.utilities) Object.assign(e, validateUtilities(s.utilities));
  return e;
}

export function SettingsForm({ initial, onSaved }: { initial: PgSettings; onSaved: (s: PgSettings) => void }) {
  const toast = useToast();
  const { setMe } = useAuth();
  const [s, setS] = useState<PgSettings>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, flashDone] = useDoneFlash();
  const dirty = JSON.stringify(s) !== JSON.stringify(initial);

  // The Utilities page links here as /manage/settings#utilities.
  useEffect(() => {
    if (window.location.hash === '#utilities') document.getElementById('utilities')?.scrollIntoView({ block: 'start' });
  }, []);

  const text = (k: keyof PgSettings) => (e: { target: { value: string } }) => setS((prev) => ({ ...prev, [k]: e.target.value }));
  const int = (k: 'rentDueDay' | 'mealCostPerPlate') => (e: { target: { value: string } }) =>
    setS((prev) => ({ ...prev, [k]: e.target.value === '' ? Number.NaN : Number(e.target.value) }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local = validate(s);
    setErrors(local);
    if (Object.keys(local).length) {
      toast.show('Some settings need fixing', 'error');
      return;
    }
    setBusy(true);
    try {
      const saved = await settingsApi.save({ ...s, name: s.name.trim(), upiId: s.upiId.trim(), accent: s.accent.toUpperCase() });
      onSaved(saved);
      toast.show('Settings saved', 'success');
      flashDone();
      try {
        setMe(await membersApi.me());
      } catch {
        // The settings are saved; the header refreshes on the next sign-in.
      }
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) setErrors(fe);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack-lg settings-form" onSubmit={submit} noValidate>
      <Card title="Your PG">
        <div className="form">
          <TextField label="PG name" value={s.name} onChange={text('name')} maxLength={80} error={errors.name} required />
          <div className="form-row">
            <div className="field">
              <label className="field__label" htmlFor="accent-hex">
                Accent colour
              </label>
              <div className="input-group">
                <input
                  type="color"
                  className="color-input"
                  value={HEX.test(s.accent) ? s.accent : '#0F766E'}
                  onChange={(e) => setS((p) => ({ ...p, accent: e.target.value.toUpperCase() }))}
                  aria-label="Pick accent colour"
                />
                <input
                  id="accent-hex"
                  className="input mono"
                  value={s.accent}
                  maxLength={7}
                  onChange={text('accent')}
                  aria-invalid={errors.accent ? true : undefined}
                  aria-describedby="accent-hint"
                />
              </div>
              <p id="accent-hint" className="field__hint">
                Buttons, the logo and highlights use this colour.
              </p>
              {errors.accent && <p className="field__error">{errors.accent}</p>}
            </div>
            <TextField label="City" value={s.city} onChange={text('city')} maxLength={60} error={errors.city} />
          </div>
          <TextArea label="Address" rows={2} value={s.address} onChange={text('address')} maxLength={300} error={errors.address} />
        </div>
      </Card>

      <Card title="Rent">
        <div className="form-row">
          <TextField
            label="UPI ID"
            value={s.upiId}
            onChange={text('upiId')}
            placeholder="sunrisepg@okhdfcbank"
            hint="Shown on every resident’s rent page with a copy button."
            error={errors.upiId}
          />
          <TextField
            label="Rent due day"
            type="number"
            min={1}
            max={28}
            value={Number.isNaN(s.rentDueDay) ? '' : s.rentDueDay}
            onChange={int('rentDueDay')}
            hint="Day of the month rent is due (1 to 28)."
            error={errors.rentDueDay}
          />
        </div>
      </Card>

      {s.utilities && (
        <section id="utilities" className="settings-anchor">
          <Card title="Electricity and internet">
            <UtilityFields value={s.utilities} errors={errors} onChange={(utilities) => setS((p) => ({ ...p, utilities }))} />
          </Card>
        </section>
      )}

      <Card title="Meals">
        <div className="form">
          <p className="small ink-2">After a meal’s cut-off, residents cannot change IN/OUT and the kitchen’s headcount is final.</p>
          <CutoffFields value={s.mealCutoffs} errors={errors} onChange={(mealCutoffs) => setS((p) => ({ ...p, mealCutoffs }))} />
          <TextField
            label="Cost per plate (₹)"
            type="number"
            min={0}
            max={10000}
            value={Number.isNaN(s.mealCostPerPlate) ? '' : s.mealCostPerPlate}
            onChange={int('mealCostPerPlate')}
            hint="Used to estimate money saved when residents skip meals."
            error={errors.mealCostPerPlate}
            className="settings-narrow"
          />
        </div>
      </Card>

      <Card title="Workspace and house">
        <div className="form">
          <div className="form-row">
            <TextField label="Wi-Fi name" value={s.wifiName} onChange={text('wifiName')} maxLength={64} error={errors.wifiName} autoComplete="off" />
            <TextField
              label="Wi-Fi password"
              value={s.wifiPassword}
              onChange={text('wifiPassword')}
              maxLength={64}
              hint="Visible to members of this PG only."
              error={errors.wifiPassword}
              autoComplete="off"
            />
          </div>
          <TextField label="Quiet hours" value={s.quietHours} onChange={text('quietHours')} placeholder="22:00-07:00" maxLength={60} error={errors.quietHours} />
          <TextArea
            label="House rules"
            rows={6}
            value={s.houseRules}
            onChange={text('houseRules')}
            maxLength={4000}
            hint={`${s.houseRules.length} / 4000`}
            error={errors.houseRules}
          />
        </div>
      </Card>

      <div className="settings-bar">
        <span className="small muted">{dirty ? 'You have unsaved changes' : 'All changes saved'}</span>
        <div className="row">
          <button type="button" className="btn btn--ghost" disabled={!dirty || busy} onClick={() => setS(initial)}>
            Discard
          </button>
          <button type="submit" className="btn btn--primary" disabled={!dirty || busy}>
            <BusyLabel busy={busy} done={done}>
              Save settings
            </BusyLabel>
          </button>
        </div>
      </div>
    </form>
  );
}
