// Add or edit a stock item. Opening stock is set only when the item is created; after that the
// quantity changes only through purchases, use, waste and count adjustments.
import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { inventoryApi } from '../../api/inventory';
import type { InventoryCategory, InventoryItem, InventoryUnit } from '../../api/types';
import { BusyLabel } from '../../components/Bits';
import { SelectField, TextField } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toasts';
import { useDoneFlash } from '../../hooks/useAction';
import { qty } from '../../lib/format';
import { fieldErrors } from '../manage/shared';
import { CATEGORY_TITLE, parseQty, UNIT_LABEL, UNITS } from './invBits';

export function ItemFormModal({
  item,
  category,
  canChooseCategory,
  onClose,
  onSaved,
}: {
  item: InventoryItem | null;
  category: InventoryCategory;
  canChooseCategory: boolean;
  onClose: () => void;
  onSaved: (i: InventoryItem) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(item?.name ?? '');
  const [cat, setCat] = useState<InventoryCategory>(item?.category ?? category);
  const [unit, setUnit] = useState<InventoryUnit>(item?.unit ?? (category === 'FOOD' ? 'kg' : 'bottle'));
  const [opening, setOpening] = useState('');
  const [reorder, setReorder] = useState(item ? String(item.reorderLevel) : '');
  const [active, setActive] = useState(item?.active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, flash] = useDoneFlash();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    const open = opening.trim() === '' ? 0 : parseQty(opening);
    const re = reorder.trim() === '' ? 0 : parseQty(reorder);
    if (!name.trim()) local.name = 'Name the item, like Rice (sona masoori)';
    if (!item && Number.isNaN(open)) local.quantity = 'A number, up to 3 decimals';
    if (Number.isNaN(re)) local.reorderLevel = 'A number, up to 3 decimals';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const saved = item
        ? await inventoryApi.update(item.id, { name: name.trim(), category: cat, unit, reorderLevel: re, active })
        : await inventoryApi.create({ name: name.trim(), category: cat, unit, quantity: open, reorderLevel: re });
      toast.show(item ? `${saved.name} updated` : `${saved.name} added with ${qty(saved.quantity)} ${saved.unit}`, 'success');
      flash();
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFLICT') setErrors({ name: 'An item with this name already exists' });
      else {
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
      title={item ? `Edit ${item.name}` : 'Add an item'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="item-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy} done={done}>
              {item ? 'Save item' : 'Add item'}
            </BusyLabel>
          </button>
        </>
      }
    >
      <form id="item-form" className="form" onSubmit={submit} noValidate>
        <TextField label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Toor dal" error={errors.name} required />
        <div className="form-row">
          {canChooseCategory ? (
            <SelectField label="Kind" value={cat} onChange={(e) => setCat(e.target.value as InventoryCategory)} error={errors.category}>
              <option value="FOOD">{CATEGORY_TITLE.FOOD}</option>
              <option value="CLEANING">{CATEGORY_TITLE.CLEANING}</option>
            </SelectField>
          ) : null}
          <SelectField label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as InventoryUnit)} error={errors.unit}>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {UNIT_LABEL[u]}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="form-row">
          {!item && (
            <TextField
              label={`Opening stock (${unit})`}
              inputMode="decimal"
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
              placeholder="0"
              hint="What you have today. Later changes go through purchase, use and adjust."
              error={errors.quantity}
            />
          )}
          <TextField
            label={`Reorder at (${unit})`}
            inputMode="decimal"
            value={reorder}
            onChange={(e) => setReorder(e.target.value)}
            placeholder="0"
            hint="Shown as LOW at or below this."
            error={errors.reorderLevel}
          />
        </div>
        {item && (
          <>
            <p className="small muted">
              Stock is {qty(item.quantity)} {item.unit}. To change it, use Purchase, Use, Waste or Adjust count.
            </p>
            <label className="switch">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              <span>Active (inactive items are hidden from low-stock alerts)</span>
            </label>
          </>
        )}
      </form>
    </Modal>
  );
}
