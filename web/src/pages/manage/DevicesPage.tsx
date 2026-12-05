// Device-change approvals. A member signing in from an unknown browser creates a PENDING
// request; approving it revokes their old device and ends its sessions.
import { devicesApi } from '../../api/devices';
import type { DeviceRequest } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { Card, PageHeader } from '../../components/Bits';
import { IconCheck, IconInfo, IconPhone } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { useBadges } from '../../hooks/useBadges';
import { useTitle } from '../../hooks/useTitle';
import { DeviceRequestList } from './devices/DeviceRequestList';

const RECENT_LIMIT = 15;

export default function DevicesPage() {
  useTitle('Device approvals');
  const me = useMe();
  const badges = useBadges();
  const { busy, run } = useAction();
  const pending = useAsync(() => devicesApi.list('PENDING'), []);
  const recent = useAsync(
    async () =>
      (await devicesApi.list())
        .filter((r) => r.status !== 'PENDING')
        .sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt))
        .slice(0, RECENT_LIMIT),
    [],
  );

  const decided = (r: DeviceRequest) => {
    pending.setData((list) => list?.filter((x) => x.id !== r.id));
    recent.setData((list) => [r, ...(list ?? [])].slice(0, RECENT_LIMIT));
    badges.refresh();
  };

  const approve = async (r: DeviceRequest) => {
    const out = await run(() => devicesApi.approve(r.id), `${r.member.displayName} can now use ${r.label}`);
    if (out) decided(out);
  };

  const reject = async (r: DeviceRequest) => {
    const out = await run(() => devicesApi.reject(r.id), `Request from ${r.label} rejected`);
    if (out) decided(out);
  };

  return (
    <div className="stack-lg">
      <PageHeader title="Device approvals" subtitle="Each account works on one device. Approve only phones you know belong to the member." />

      <div className="notice">
        <IconInfo size={18} />
        <p>
          Approving signs the member out of their old device. {me.role === 'PG_MANAGER' ? 'Managers approve residents and kitchen staff; the owner approves managers.' : 'You approve managers, residents and kitchen staff; your own device changes go to the Nestly platform admin.'}
        </p>
      </div>

      <Card title="Waiting for approval">
        <AsyncView
          state={pending}
          empty={
            <EmptyState title="No pending requests" icon={<IconCheck size={28} />}>
              When someone signs in from a new phone or browser, it shows up here.
            </EmptyState>
          }
        >
          {(list) => <DeviceRequestList requests={list} busy={busy} onApprove={(r) => void approve(r)} onReject={(r) => void reject(r)} />}
        </AsyncView>
      </Card>

      <Card title="Recent decisions">
        <AsyncView
          state={recent}
          empty={
            <EmptyState title="No decisions yet" icon={<IconPhone size={28} />}>
              Approved and rejected requests appear here.
            </EmptyState>
          }
        >
          {(list) => <DeviceRequestList requests={list} busy={busy} />}
        </AsyncView>
      </Card>
    </div>
  );
}
