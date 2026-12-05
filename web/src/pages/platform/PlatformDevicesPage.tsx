// Platform admin: approve or reject device changes requested by PG owners.
import { platformApi } from '../../api/platform';
import type { DeviceRequest } from '../../api/types';
import { Card, PageHeader } from '../../components/Bits';
import { IconCheck, IconInfo } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { DeviceRequestList } from '../manage/devices/DeviceRequestList';

export default function PlatformDevicesPage() {
  useTitle('Owner devices');
  const { busy, run } = useAction();
  const requests = useAsync(() => platformApi.deviceRequests(), []);

  const replace = (r: DeviceRequest) => requests.setData((list) => list?.map((x) => (x.id === r.id ? r : x)));

  const approve = async (r: DeviceRequest) => {
    const out = await run(() => platformApi.approveDevice(r.id), `${r.member.displayName}’s new device approved`);
    if (out) replace(out);
  };

  const reject = async (r: DeviceRequest) => {
    const out = await run(() => platformApi.rejectDevice(r.id), 'Request rejected');
    if (out) replace(out);
  };

  return (
    <div className="stack-lg">
      <PageHeader title="Owner devices" subtitle="PG owners cannot approve their own device changes, so they come to you." />
      <div className="notice">
        <IconInfo size={18} />
        <p>Before approving, confirm with the owner over a known phone number that they really changed devices.</p>
      </div>
      <Card>
        <AsyncView
          state={requests}
          empty={
            <EmptyState title="No owner device requests" icon={<IconCheck size={28} />}>
              Requests appear when a PG owner signs in from a new phone or browser.
            </EmptyState>
          }
        >
          {(list) => (
            <DeviceRequestList
              requests={[...list].sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING'))}
              busy={busy}
              onApprove={(r) => void approve(r)}
              onReject={(r) => void reject(r)}
            />
          )}
        </AsyncView>
      </Card>
    </div>
  );
}
