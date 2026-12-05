// Owner / manager: the bookable things in each hub (desks, meeting rooms, games, equipment).
import { useState } from 'react';
import { hubsApi } from '../../api/hubs';
import type { Hub, HubResource } from '../../api/types';
import { Card, Chip, PageHeader, Tabs } from '../../components/Bits';
import { IconEdit, IconLaptop, IconPlay, IconPlus } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { enumLabel } from '../../lib/format';
import { ResourceFormModal } from './hubs/ResourceFormModal';

export default function HubsAdminPage() {
  useTitle('Hubs');
  const [hub, setHub] = useState<Hub>('WORKSPACE');
  const resources = useAsync(() => hubsApi.resources(hub), [hub]);
  const [editing, setEditing] = useState<{ resource: HubResource | null } | null>(null);

  const saved = (r: HubResource) => {
    resources.setData((list) => (list?.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [...(list ?? []), r]));
    setEditing(null);
  };

  const workspace = hub === 'WORKSPACE';

  return (
    <div className="stack-lg">
      <PageHeader
        title="Hubs"
        subtitle="What residents can book: desks and meeting rooms for WFH days, games and equipment for the play area."
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setEditing({ resource: null })}>
            <IconPlus size={18} /> {workspace ? 'Add desk or room' : 'Add game'}
          </button>
        }
      />
      <Tabs<Hub>
        label="Hub"
        value={hub}
        onChange={setHub}
        options={[
          { value: 'WORKSPACE', label: 'Workspace' },
          { value: 'PLAY', label: 'Play area' },
        ]}
      />

      <AsyncView
        state={resources}
        empty={
          <EmptyState title={workspace ? 'No desks or rooms yet' : 'No games yet'} icon={workspace ? <IconLaptop size={28} /> : <IconPlay size={28} />}>
            {workspace ? 'Add desks and the meeting room so WFH residents can book them.' : 'Add carrom, table tennis, chess or a console.'}
          </EmptyState>
        }
      >
        {(list) => (
          <div className="resource-grid">
            {[...list]
              .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'en-IN', { numeric: true }))
              .map((r) => (
                <Card key={r.id} className={`resource-card ${r.active ? '' : 'is-off'}`}>
                  <div className="row row--between row--nowrap">
                    <div className="grow">
                      <h3 className="resource-card__name truncate">{r.name}</h3>
                      <p className="tiny muted">
                        {enumLabel(r.kind)} · up to {r.capacity} {r.capacity === 1 ? 'person' : 'people'}
                      </p>
                    </div>
                    <button type="button" className="icon-btn" onClick={() => setEditing({ resource: r })} aria-label={`Edit ${r.name}`}>
                      <IconEdit size={18} />
                    </button>
                  </div>
                  {r.description && <p className="small ink-2">{r.description}</p>}
                  <div>{r.active ? <Chip tone="good">Bookable</Chip> : <Chip>Not bookable</Chip>}</div>
                </Card>
              ))}
          </div>
        )}
      </AsyncView>

      {editing && <ResourceFormModal key={`${hub}-${editing.resource?.id ?? 'new'}`} hub={hub} resource={editing.resource} onClose={() => setEditing(null)} onSaved={saved} />}
    </div>
  );
}
