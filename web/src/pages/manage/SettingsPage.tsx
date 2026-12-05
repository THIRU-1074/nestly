// PG settings: branding, rent, meal cut-offs, Wi-Fi, quiet hours and house rules.
import { settingsApi } from '../../api/settings';
import { PageHeader } from '../../components/Bits';
import { AsyncView } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { SettingsForm } from './settings/SettingsForm';

export default function SettingsPage() {
  useTitle('PG settings');
  const settings = useAsync(() => settingsApi.get(), []);
  return (
    <div className="stack-lg">
      <PageHeader title="PG settings" subtitle="These apply to everyone in your PG." />
      <AsyncView state={settings} rows={5}>
        {(s) => <SettingsForm key={JSON.stringify(s)} initial={s} onSaved={(next) => settings.setData(() => next)} />}
      </AsyncView>
    </div>
  );
}
