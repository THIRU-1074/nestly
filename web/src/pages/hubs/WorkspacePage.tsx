import { settingsApi } from '../../api/settings';
import { Card, CopyButton, PageHeader } from '../../components/Bits';
import { IconQuiet, IconWifi } from '../../components/Icons';
import { AsyncView } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { BookingBoard } from './BookingBoard';

/** WFH corner: Wi-Fi details, quiet hours and desk / meeting-room booking. */
export default function WorkspacePage() {
  useTitle('Workspace');
  const settings = useAsync(() => settingsApi.get(), []);

  return (
    <div className="stack-lg">
      <PageHeader title="Workspace hub" subtitle="Working from the PG today? Book a desk or the meeting room so nobody double-books." />

      <AsyncView state={settings} rows={1}>
        {(s) => (
          <div className="grid-2">
            <Card className="card--accent">
              <div className="info-tile">
                <span className="info-tile__icon" aria-hidden="true">
                  <IconWifi size={22} />
                </span>
                <div className="grow stack-sm">
                  <p className="section-title">Wi-Fi</p>
                  {s.wifiName ? (
                    <>
                      <div className="row row--between">
                        <span>
                          <span className="muted small">Network </span>
                          <span className="strong">{s.wifiName}</span>
                        </span>
                        <CopyButton text={s.wifiName} label="Copy name" />
                      </div>
                      <div className="row row--between">
                        <span>
                          <span className="muted small">Password </span>
                          <span className="strong mono">{s.wifiPassword || '—'}</span>
                        </span>
                        {s.wifiPassword && <CopyButton text={s.wifiPassword} label="Copy password" />}
                      </div>
                    </>
                  ) : (
                    <p className="muted">Your PG has not added Wi-Fi details yet.</p>
                  )}
                </div>
              </div>
            </Card>
            <Card>
              <div className="info-tile">
                <span className="info-tile__icon" aria-hidden="true">
                  <IconQuiet size={22} />
                </span>
                <div className="grow stack-sm">
                  <p className="section-title">Quiet hours</p>
                  <p className="strong">{s.quietHours || 'Not set'}</p>
                  <p className="small muted">Keep calls and music low during these hours. Use headphones in the workspace.</p>
                </div>
              </div>
            </Card>
          </div>
        )}
      </AsyncView>

      <BookingBoard hub="WORKSPACE" />
    </div>
  );
}
