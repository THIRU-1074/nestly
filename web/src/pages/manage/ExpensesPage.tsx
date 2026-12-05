// Bills, expenses and the finance summary for owners and managers. The tab lives in ?tab= so the
// dashboard can link straight to "Bills due" or "Finance".
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '../../components/Bits';
import { useTitle } from '../../hooks/useTitle';
import { BillsManagePanel } from './expenses/BillsManagePanel';
import { BillsMonthPanel } from './expenses/BillsMonthPanel';
import { ExpensesPanel } from './expenses/ExpensesPanel';
import { FinancePanel } from './expenses/FinancePanel';

type Tab = 'month' | 'expenses' | 'bills' | 'finance';
const TABS: Tab[] = ['month', 'expenses', 'bills', 'finance'];

export default function ExpensesPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'month';
  useTitle(tab === 'finance' ? 'Finance' : 'Expenses');
  const setTab = (t: Tab) => setParams(t === 'month' ? {} : { tab: t }, { replace: true });

  return (
    <div className="stack-lg">
      <PageHeader title="Expenses" subtitle="What your PG spends, what is due, and what is left over each month." />
      <Tabs<Tab>
        label="Expenses sections"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'month', label: 'This month' },
          { value: 'expenses', label: 'Expenses' },
          { value: 'bills', label: 'Bills' },
          { value: 'finance', label: 'Finance' },
        ]}
      />
      {tab === 'month' && <BillsMonthPanel onManage={() => setParams({ tab: 'bills', add: '1' }, { replace: true })} />}
      {tab === 'expenses' && <ExpensesPanel />}
      {tab === 'bills' && <BillsManagePanel autoAdd={params.get('add') === '1'} />}
      {tab === 'finance' && <FinancePanel />}
    </div>
  );
}
