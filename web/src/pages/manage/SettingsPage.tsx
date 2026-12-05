// PG settings: branding, rent, meal cut-offs, Wi-Fi, quiet hours and house rules. Security
// (end-to-end encryption, recovery) has its own page, linked from here.
import { Link } from 'react-router-dom';
import { settingsApi } from '../../api/settings';
import { PageHeader } from '../../components/Bits';
import { IconLock } from '../../components/Icons';
import { AsyncView } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { SettingsForm } from './settings/SettingsForm';

export default function SettingsPage() {
  useTitle('PG settings');
  const settings = useAsync(() => settingsApi.get(), []);
  return (
    <div className="stack-lg">
      <PageHeader
        title="PG settings"
        subtitle="These apply to everyone in your PG."
        actions={
          <Link to="/manage/security" className="btn btn--soft">
            <IconLock size={18} /> Security
          </Link>
        }
      />
      <AsyncView state={settings} rows={5}>
        {(s) => <SettingsForm key={JSON.stringify(s)} initial={s} onSaved={(next) => settings.setData(() => next)} />}
      </AsyncView>
    </div>
  );
}
