// Kitchen: the main screen for kitchen staff, also open to owners and managers. Headcounts for
// today and tomorrow first, then menu, polls and feedback.
import { useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Card, PageHeader, Tabs } from '../../components/Bits';
import { useTitle } from '../../hooks/useTitle';
import { addDays, today } from '../../lib/dates';
import { FeedbackSummaryPanel } from './kitchen/FeedbackSummaryPanel';
import { HeadcountPanel } from './kitchen/HeadcountPanel';
import { MenuEditor } from './kitchen/MenuEditor';
import { PollsAdmin } from './kitchen/PollsAdmin';
import { SavingsPanel } from './kitchen/SavingsPanel';
import { StockTile } from './kitchen/StockTile';

type Tab = 'menu' | 'polls' | 'feedback';

export default function KitchenPage() {
  useTitle('Kitchen');
  const me = useMe();
  const [tab, setTab] = useState<Tab>('menu');
  const day = today();

  return (
    <div className="stack-lg">
      <PageHeader
        title="Kitchen"
        subtitle={me.role === 'KITCHEN_STAFF' ? `Namaste ${me.displayName}. Cook for the plates below.` : 'How many plates to cook, and what residents think of the food.'}
      />

      <StockTile />

      <div className="grid-2">
        <HeadcountPanel date={day} title="Today" />
        <HeadcountPanel date={addDays(day, 1)} title="Tomorrow" />
      </div>

      <SavingsPanel />

      <Card>
        <div className="stack">
          <Tabs<Tab>
            label="Kitchen tools"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'menu', label: 'Week menu' },
              { value: 'polls', label: 'Polls' },
              { value: 'feedback', label: 'Feedback' },
            ]}
          />
          {tab === 'menu' && <MenuEditor />}
          {tab === 'polls' && <PollsAdmin />}
          {tab === 'feedback' && <FeedbackSummaryPanel />}
        </div>
      </Card>
    </div>
  );
}
