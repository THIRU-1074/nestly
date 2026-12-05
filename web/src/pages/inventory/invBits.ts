// Inventory helpers: units, stepper increments and decimal quantity parsing (max 3 places).
import type { InventoryCategory, InventoryMoveKind, InventoryUnit } from '../../api/types';

export const UNITS: InventoryUnit[] = ['kg', 'g', 'L', 'ml', 'pcs', 'packet', 'bottle'];

export const UNIT_LABEL: Record<InventoryUnit, string> = {
  kg: 'kg',
  g: 'g',
  L: 'litre',
  ml: 'ml',
  pcs: 'pieces',
  packet: 'packets',
  bottle: 'bottles',
};

/** A sensible "one tap" amount for the Use stepper. */
export const STEP: Record<InventoryUnit, number> = { kg: 0.5, g: 100, L: 0.5, ml: 100, pcs: 1, packet: 1, bottle: 1 };

export const CATEGORY_TITLE: Record<InventoryCategory, string> = { FOOD: 'Food materials', CLEANING: 'Cleaning materials' };

export const MOVE_LABEL: Record<InventoryMoveKind, string> = { PURCHASE: 'Purchase', USE: 'Used', WASTE: 'Wasted', ADJUST: 'Count adjusted' };

const QTY_RE = /^\d{1,7}(\.\d{1,3})?$/;

/** A non-negative decimal with at most 3 places, or NaN. */
export function parseQty(text: string): number {
  const t = text.trim();
  if (!QTY_RE.test(t)) return Number.NaN;
  return Number(t);
}

/** Rounds away floating-point noise (0.1 + 0.2) to 3 places. */
export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
