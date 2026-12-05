import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '../../components/Bits';
import { useTitle } from '../../hooks/useTitle';
import { FeedbackPanel } from './FeedbackPanel';
import { PollsPanel } from './PollsPanel';
import { WeekMenuView } from './WeekMenuView';

type Tab = 'week' | 'polls' | 'feedback';
const TABS: Tab[] = ['week', 'polls', 'feedback'];

export default function MenuPage() {
  useTitle('Menu');
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'week';

  return (
    <div className="stack-lg">
      <PageHeader title="Menu" subtitle="What’s cooking, what to cook next, and how it tasted." />
      <Tabs<Tab>
        label="Menu sections"
        value={tab}
        onChange={(t) => setParams(t === 'week' ? {} : { tab: t }, { replace: true })}
        options={[
          { value: 'week', label: 'Weekly menu' },
          { value: 'polls', label: 'Polls' },
          { value: 'feedback', label: 'Feedback' },
        ]}
      />
      {tab === 'week' && <WeekMenuView />}
      {tab === 'polls' && <PollsPanel />}
      {tab === 'feedback' && <FeedbackPanel />}
    </div>
  );
}
