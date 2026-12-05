// Purchase, waste, adjust count (and a full "use" form) for one item. Purchases can also be
// recorded as an expense by owners and managers.
import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { inventoryApi } from '../../api/inventory';
import type { ExpenseMethod, InventoryItem, InventoryMoveKind, InventoryMoveReq, InventoryMoveRes } from '../../api/types';
import { BusyLabel } from '../../components/Bits';
import { SelectField, TextField } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toasts';
import { useDoneFlash } from '../../hooks/useAction';
import { money, qty } from '../../lib/format';
import { shake } from '../../lib/motion';
import { METHOD_LABEL, METHODS } from '../manage/expenses/expenseBits';
import { fieldErrors, parseRupees } from '../manage/shared';
import { parseQty, round3 } from './invBits';

const TITLE: Record<InventoryMoveKind, string> = { PURCHASE: 'Record a purchase', USE: 'Use stock', WASTE: 'Record waste', ADJUST: 'Adjust count' };
const ACTION: Record<InventoryMoveKind, string> = { PURCHASE: 'Add to stock', USE: 'Use', WASTE: 'Record waste', ADJUST: 'Save count' };

export function MoveModal({
  item,
  kind,
  admin,
  onClose,
  onDone,
}: {
  item: InventoryItem;
  kind: InventoryMoveKind;
  admin: boolean;
  onClose: () => void;
  onDone: (res: InventoryMoveRes) => void;
}) {
  const toast = useToast();
  const [quantity, setQuantity] = useState(kind === 'ADJUST' ? String(item.quantity) : '');
  const [unitCost, setUnitCost] = useState(item.lastPurchaseCost ? String(item.lastPurchaseCost) : '');
  const [totalCost, setTotalCost] = useState('');
  const [costFrom, setCostFrom] = useState<'unit' | 'total'>('unit');
  const [recordExpense, setRecordExpense] = useState(admin);
  const [method, setMethod] = useState<ExpenseMethod>('CASH');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, flash] = useDoneFlash();
  const qtyRef = useRef<HTMLDivElement>(null);

  const q = parseQty(quantity);
  const derivedTotal = costFrom === 'unit' && !Number.isNaN(q) && unitCost.trim() !== '' && !Number.isNaN(parseRupees(unitCost)) ? Math.round(parseRupees(unitCost) * q) : null;
  const derivedUnit = costFrom === 'total' && !Number.isNaN(q) && q > 0 && totalCost.trim() !== '' && !Number.isNaN(parseRupees(totalCost)) ? parseRupees(totalCost) / q : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (Number.isNaN(q) || (kind === 'ADJUST' ? q < 0 : q <= 0)) local.quantity = `Enter a quantity in ${item.unit}, up to 3 decimals`;
    else if ((kind === 'USE' || kind === 'WASTE') && q > item.quantity) local.quantity = `Only ${qty(item.quantity)} ${item.unit} in stock`;
    const req: InventoryMoveReq = { kind, quantity: q, note: note.trim() || undefined };
    if (kind === 'PURCHASE') {
      if (costFrom === 'unit' && unitCost.trim()) {
        const u = parseRupees(unitCost);
        if (Number.isNaN(u)) local.unitCost = 'Whole rupees per unit';
        else req.unitCost = u;
      }
      if (costFrom === 'total' && totalCost.trim()) {
        const t = parseRupees(totalCost);
        if (Number.isNaN(t)) local.totalCost = 'Whole rupees';
        else req.totalCost = t;
      }
      if (admin && recordExpense) {
        if (req.unitCost === undefined && req.totalCost === undefined && !local.unitCost && !local.totalCost) local.totalCost = 'Enter a cost to record it as an expense';
        req.recordExpense = true;
        req.method = method;
      }
    }
    setErrors(local);
    if (Object.keys(local).length) {
      shake(qtyRef.current);
      return;
    }
    setBusy(true);
    try {
      const res = await inventoryApi.move(item.id, req);
      const verb = kind === 'PURCHASE' ? 'added' : kind === 'ADJUST' ? 'counted' : kind === 'USE' ? 'used' : 'wasted';
      toast.show(
        `${qty(kind === 'ADJUST' ? res.item.quantity : q)} ${item.unit} ${item.name} ${verb}${res.move.expenseId ? ', expense recorded' : ''}`,
        'success',
      );
      flash();
      onDone(res);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT_STOCK') {
        setErrors({ quantity: `Not enough stock: only ${qty(item.quantity)} ${item.unit} recorded. Use less, or fix the count with “Adjust count”.` });
        shake(qtyRef.current);
      } else {
        const fe = fieldErrors(err);
        if (fe) setErrors(fe);
        toast.error(err);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`${TITLE[kind]}: ${item.name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="move-form" className={`btn ${kind === 'WASTE' ? 'btn--danger' : 'btn--primary'}`} disabled={busy}>
            <BusyLabel busy={busy} done={done}>
              {ACTION[kind]}
            </BusyLabel>
          </button>
        </>
      }
    >
      <form id="move-form" className="form" onSubmit={submit} noValidate>
        <p className="small ink-2">
          In stock now: <span className="strong">{qty(item.quantity)} {item.unit}</span>
          {item.reorderLevel > 0 && ` · reorder at ${qty(item.reorderLevel)} ${item.unit}`}
        </p>
        <div ref={qtyRef}>
          <TextField
            label={kind === 'ADJUST' ? `Counted quantity (${item.unit})` : `Quantity (${item.unit})`}
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            hint={kind === 'ADJUST' ? 'What you actually have on the shelf. Stock is set to this number.' : 'Up to 3 decimals, like 2.5'}
            error={errors.quantity}
            autoFocus
            required
          />
        </div>
        {kind === 'PURCHASE' && (
          <>
            <div className="form-row">
              <TextField
                label={`Cost per ${item.unit} (₹)`}
                inputMode="numeric"
                value={costFrom === 'unit' ? unitCost : derivedUnit !== null ? String(Math.round(derivedUnit * 100) / 100) : ''}
                onChange={(e) => {
                  setCostFrom('unit');
                  setUnitCost(e.target.value);
                }}
                error={errors.unitCost}
              />
              <TextField
                label="Total paid (₹)"
                inputMode="numeric"
                value={costFrom === 'total' ? totalCost : derivedTotal !== null ? String(derivedTotal) : ''}
                onChange={(e) => {
                  setCostFrom('total');
                  setTotalCost(e.target.value);
                }}
                hint={derivedTotal !== null && costFrom === 'unit' ? `${qty(q)} × ${money(parseRupees(unitCost))}` : 'Fill either one'}
                error={errors.totalCost}
              />
            </div>
            {admin && (
              <>
                <label className="switch">
                  <input type="checkbox" checked={recordExpense} onChange={(e) => setRecordExpense(e.target.checked)} />
                  <span>Record as expense ({item.category === 'FOOD' ? 'Groceries' : 'Cleaning supplies'})</span>
                </label>
                {recordExpense && (
                  <SelectField label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as ExpenseMethod)} error={errors.method}>
                    {METHODS.map((m) => (
                      <option key={m} value={m}>
                        {METHOD_LABEL[m]}
                      </option>
                    ))}
                  </SelectField>
                )}
              </>
            )}
          </>
        )}
        {kind === 'ADJUST' && !Number.isNaN(q) && q !== item.quantity && (
          <p className="small muted">
            Change: {q > item.quantity ? '+' : '−'}
            {qty(round3(Math.abs(q - item.quantity)))} {item.unit}
          </p>
        )}
        <TextField
          label="Note (optional)"
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          placeholder={kind === 'WASTE' ? 'Spoiled, rats, expired…' : kind === 'PURCHASE' ? 'Shop name' : ''}
          error={errors.note}
        />
      </form>
    </Modal>
  );
}
