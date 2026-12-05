// One stock item: quantity, a bar against its reorder level, a LOW badge, and a quick "Use"
// stepper (the kitchen's most common action, sized for thumbs). Other moves open a sheet.
import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { inventoryApi } from '../../api/inventory';
import type { InventoryItem, InventoryMoveKind, InventoryMoveRes } from '../../api/types';
import { BusyLabel, Chip } from '../../components/Bits';
import { IconClock, IconEdit, IconMinus, IconPlus } from '../../components/Icons';
import { useToast } from '../../components/Toasts';
import { useDoneFlash } from '../../hooks/useAction';
import { money, qty } from '../../lib/format';
import { shake } from '../../lib/motion';
import { parseQty, round3, STEP } from './invBits';

export function StockBar({ item }: { item: InventoryItem }) {
  // The reorder level sits at the 40% mark, so "how far above it" reads at a glance.
  const scale = item.reorderLevel > 0 ? item.reorderLevel / 0.4 : Math.max(item.quantity, 1);
  const pct = Math.min(100, (item.quantity / scale) * 100);
  return (
    <div className="stock-bar" aria-hidden="true">
      <span className={`stock-bar__fill ${item.low ? 'is-low' : ''}`} style={{ width: `${pct}%` }} />
      {item.reorderLevel > 0 && <span className="stock-bar__mark" style={{ left: '40%' }} />}
    </div>
  );
}

export function ItemCard({
  item,
  onMoved,
  onOpen,
  onEdit,
  onHistory,
}: {
  item: InventoryItem;
  onMoved: (res: InventoryMoveRes) => void;
  onOpen: (kind: InventoryMoveKind) => void;
  onEdit: () => void;
  onHistory: () => void;
}) {
  const toast = useToast();
  const step = STEP[item.unit];
  const [using, setUsing] = useState(false);
  const [amount, setAmount] = useState(String(step));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, flash] = useDoneFlash();
  const boxRef = useRef<HTMLDivElement>(null);
  const inputId = `use-${item.id}`;

  const bump = (dir: 1 | -1) => {
    const cur = parseQty(amount);
    const next = round3(Math.max(0, (Number.isNaN(cur) ? 0 : cur) + dir * step));
    setAmount(String(next));
    setError(undefined);
  };

  const use = async () => {
    const q = parseQty(amount);
    if (Number.isNaN(q) || q <= 0) {
      setError(`Enter how much ${item.unit} you used`);
      shake(boxRef.current);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const res = await inventoryApi.move(item.id, { kind: 'USE', quantity: q });
      toast.show(`Used ${qty(q)} ${item.unit} ${item.name}. ${qty(res.item.quantity)} ${item.unit} left.`, 'success');
      flash();
      onMoved(res);
      setUsing(false);
      setAmount(String(step));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT_STOCK') {
        setError(`Only ${qty(item.quantity)} ${item.unit} in stock. Use less, or fix the count with “Adjust”.`);
        shake(boxRef.current);
      } else {
        toast.error(err);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`inv-card ${item.low ? 'inv-card--low' : ''} ${item.active ? '' : 'inv-card--inactive'}`} aria-label={item.name}>
      <header className="inv-card__head">
        <div className="grow">
          <h3 className="inv-card__name">
            {item.name} {item.low && <span className="low-badge">LOW</span>}
            {!item.active && <Chip>Inactive</Chip>}
          </h3>
          <p className="tiny muted">
            {item.reorderLevel > 0 ? `Reorder at ${qty(item.reorderLevel)} ${item.unit}` : 'No reorder level'}
            {item.lastPurchaseCost !== null && ` · last bought at ${money(item.lastPurchaseCost)}/${item.unit}`}
          </p>
        </div>
        <p className="inv-card__qty">
          <span className="num">{qty(item.quantity)}</span> <span className="inv-card__unit">{item.unit}</span>
        </p>
      </header>
      <StockBar item={item} />

      {using ? (
        <div className="use-box" ref={boxRef}>
          <label htmlFor={inputId} className="small strong">
            How much did you use?
          </label>
          <div className="stepper">
            <button type="button" className="stepper__btn" onClick={() => bump(-1)} aria-label={`Less, by ${step} ${item.unit}`}>
              <IconMinus size={20} />
            </button>
            <input
              id={inputId}
              className="input stepper__input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setError(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void use();
                if (e.key === 'Escape') setUsing(false);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${inputId}-err` : undefined}
            />
            <span className="stepper__unit">{item.unit}</span>
            <button type="button" className="stepper__btn" onClick={() => bump(1)} aria-label={`More, by ${step} ${item.unit}`}>
              <IconPlus size={20} />
            </button>
          </div>
          {error && (
            <p id={`${inputId}-err`} className="field__error" role="alert">
              {error}
            </p>
          )}
          <div className="row row--end">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setUsing(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary" onClick={() => void use()} disabled={busy}>
              <BusyLabel busy={busy} done={done}>
                Use {Number.isNaN(parseQty(amount)) ? '' : `${qty(parseQty(amount))} ${item.unit}`}
              </BusyLabel>
            </button>
          </div>
        </div>
      ) : (
        <footer className="inv-card__foot">
          <button
            type="button"
            className="btn btn--soft inv-card__use"
            onClick={() => {
              setAmount(String(step));
              setError(undefined);
              setUsing(true);
            }}
            disabled={!item.active}
          >
            <IconMinus size={16} /> Use
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen('PURCHASE')}>
            <IconPlus size={16} /> Purchase
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen('WASTE')}>
            Waste
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen('ADJUST')}>
            Adjust
          </button>
          <span className="grow" />
          <button type="button" className="icon-btn icon-btn--sm" onClick={onHistory} aria-label={`History of ${item.name}`} title="History">
            <IconClock size={18} />
          </button>
          <button type="button" className="icon-btn icon-btn--sm" onClick={onEdit} aria-label={`Edit ${item.name}`} title="Edit">
            <IconEdit size={18} />
          </button>
        </footer>
      )}
    </article>
  );
}
