// Stock of food and cleaning materials. Owners and managers see both; kitchen staff see food only
// (the server filters lists and refuses cleaning items for them).
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { inventoryApi } from '../../api/inventory';
import type { InventoryCategory, InventoryItem, InventoryMoveKind, InventoryMoveRes } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { CountUp, PageHeader, StatTile, Tabs } from '../../components/Bits';
import { IconAlert, IconBox, IconPlus } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { money, qty } from '../../lib/format';
import { isAdmin } from '../../lib/roles';
import { CATEGORY_TITLE } from './invBits';
import { ItemCard } from './ItemCard';
import { ItemFormModal } from './ItemFormModal';
import { ItemHistoryModal } from './ItemHistoryModal';
import { MoveModal } from './MoveModal';

type Dialog =
  | { kind: 'move'; item: InventoryItem; move: InventoryMoveKind }
  | { kind: 'form'; item: InventoryItem | null }
  | { kind: 'history'; item: InventoryItem }
  | null;

export default function InventoryPage() {
  useTitle('Inventory');
  const me = useMe();
  const admin = isAdmin(me.role);
  const [params, setParams] = useSearchParams();
  const tab: InventoryCategory = admin && params.get('tab') === 'cleaning' ? 'CLEANING' : 'FOOD';
  const items = useAsync((signal) => inventoryApi.items({}, signal), []);
  const summary = useAsync((signal) => inventoryApi.summary(signal), []);
  const [dialog, setDialog] = useState<Dialog>(null);

  const all = useMemo(() => (items.data ?? []).filter((i) => admin || i.category === 'FOOD'), [items.data, admin]);
  const shown = useMemo(
    () => all.filter((i) => i.category === tab).sort((a, b) => Number(b.active) - Number(a.active) || Number(b.low) - Number(a.low) || a.name.localeCompare(b.name)),
    [all, tab],
  );
  const low = all.filter((i) => i.low);
  const lowIn = (c: InventoryCategory) => all.filter((i) => i.low && i.category === c).length;

  const upsert = (i: InventoryItem) =>
    items.setData((prev) => (prev?.some((x) => x.id === i.id) ? prev.map((x) => (x.id === i.id ? i : x)) : [...(prev ?? []), i]));
  const moved = (res: InventoryMoveRes) => {
    upsert(res.item);
    if (res.move.kind === 'PURCHASE') summary.reload();
  };

  const bought = summary.data?.purchaseValueThisMonth[tab] ?? 0;

  return (
    <div className="stack-lg">
      <PageHeader
        title="Inventory"
        subtitle={admin ? 'Food and cleaning stock. Kitchen staff update food as they cook.' : 'Tap Use as you cook so the stock stays right.'}
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setDialog({ kind: 'form', item: null })}>
            <IconPlus size={18} /> Add item
          </button>
        }
      />

      {low.length > 0 && (
        <section className="low-panel" aria-labelledby="low-title">
          <h2 id="low-title" className="low-panel__title">
            <IconAlert size={18} /> Running low ({low.length})
          </h2>
          <ul className="low-panel__list">
            {low.map((i) => (
              <li key={i.id} className="low-panel__item">
                <span className="grow">
                  <span className="strong">{i.name}</span>{' '}
                  <span className="small muted">
                    {qty(i.quantity)} {i.unit} left · reorder at {qty(i.reorderLevel)}
                    {admin && i.category === 'CLEANING' && ' · cleaning'}
                  </span>
                </span>
                <button type="button" className="btn btn--soft btn--sm" onClick={() => setDialog({ kind: 'move', item: i, move: 'PURCHASE' })}>
                  Restock
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {admin && (
        <Tabs<InventoryCategory>
          label="Stock kind"
          value={tab}
          onChange={(c) => setParams(c === 'CLEANING' ? { tab: 'cleaning' } : {}, { replace: true })}
          options={[
            { value: 'FOOD', label: CATEGORY_TITLE.FOOD, badge: lowIn('FOOD') },
            { value: 'CLEANING', label: CATEGORY_TITLE.CLEANING, badge: lowIn('CLEANING') },
          ]}
        />
      )}

      {items.data && (
        <div className="tiles">
          <StatTile label="Items" value={shown.filter((i) => i.active).length} hint={CATEGORY_TITLE[tab].toLowerCase()} />
          <StatTile label="Low stock" value={lowIn(tab)} tone={lowIn(tab) ? 'warn' : 'good'} />
          {summary.data && <StatTile label="Bought this month" value={<CountUp value={bought} format={money} />} />}
        </div>
      )}

      <AsyncView
        state={{ ...items, data: items.data ? shown : undefined }}
        rows={4}
        empty={
          <EmptyState title={`No ${CATEGORY_TITLE[tab].toLowerCase()} yet`} icon={<IconBox size={28} />}>
            <p>Add what you keep in stock, with today’s quantity and the level at which to reorder.</p>
          </EmptyState>
        }
      >
        {(list) => (
          <div className="inv-grid">
            {list.map((i) => (
              <ItemCard
                key={i.id}
                item={i}
                onMoved={moved}
                onOpen={(move) => setDialog({ kind: 'move', item: i, move })}
                onEdit={() => setDialog({ kind: 'form', item: i })}
                onHistory={() => setDialog({ kind: 'history', item: i })}
              />
            ))}
          </div>
        )}
      </AsyncView>

      {dialog?.kind === 'move' && (
        <MoveModal
          item={dialog.item}
          kind={dialog.move}
          admin={admin}
          onClose={() => setDialog(null)}
          onDone={(res) => {
            moved(res);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'form' && (
        <ItemFormModal
          item={dialog.item}
          category={tab}
          canChooseCategory={admin}
          onClose={() => setDialog(null)}
          onSaved={(i) => {
            upsert(i);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'history' && <ItemHistoryModal item={dialog.item} onClose={() => setDialog(null)} />}
    </div>
  );
}
