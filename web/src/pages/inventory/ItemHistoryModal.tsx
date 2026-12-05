import { inventoryApi } from '../../api/inventory';
import type { InventoryItem } from '../../api/types';
import { Chip, type Tone } from '../../components/Bits';
import { IconClock } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { formatDateTime, money, qty } from '../../lib/format';
import { MOVE_LABEL } from './invBits';

const TONE: Record<string, Tone> = { PURCHASE: 'good', USE: 'info', WASTE: 'bad', ADJUST: 'neutral' };

/** The latest 50 stock moves of one item, newest first. */
export function ItemHistoryModal({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const moves = useAsync((signal) => inventoryApi.moves(item.id, 50, signal), [item.id]);
  return (
    <Modal open title={`History: ${item.name}`} onClose={onClose}>
      <AsyncView
        state={moves}
        empty={
          <EmptyState title="No moves yet" icon={<IconClock size={28} />}>
            Purchases, use and waste show up here.
          </EmptyState>
        }
      >
        {(list) => (
          <ul className="list">
            {list.map((m) => (
              <li key={m.id} className="list__item list__item--top">
                <div className="grow stack-sm">
                  <div className="row row--between">
                    <Chip tone={TONE[m.kind]}>{MOVE_LABEL[m.kind]}</Chip>
                    <span className={`strong num ${m.delta < 0 ? 'text-bad' : m.delta > 0 ? 'text-good' : ''}`}>
                      {m.delta > 0 ? '+' : m.delta < 0 ? '−' : '±'}
                      {qty(Math.abs(m.delta))} {item.unit}
                    </span>
                  </div>
                  <p className="small muted">
                    {m.kind === 'ADJUST' && `Set to ${qty(m.quantity)} ${item.unit} · `}
                    {m.totalCost !== null && `${money(m.totalCost)}${m.unitCost !== null ? ` (${money(m.unitCost)}/${item.unit})` : ''} · `}
                    {m.by.displayName} · {formatDateTime(m.at)}
                    {m.expenseId !== null && ' · recorded as expense'}
                  </p>
                  {m.note && <p className="small">{m.note}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </AsyncView>
    </Modal>
  );
}
