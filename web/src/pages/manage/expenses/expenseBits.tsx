// Labels and icons for expense categories and payment methods.
import type { ReactNode } from 'react';
import type { BillMonthStatus, ExpenseCategory, ExpenseMethod } from '../../../api/types';
import type { Tone } from '../../../components/Bits';
import {
  IconBolt,
  IconBuilding,
  IconDrop,
  IconFlame,
  IconPot,
  IconReceipt,
  IconSofa,
  IconSparkle,
  IconUsers,
  IconWifi,
  IconWrench,
} from '../../../components/Icons';

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  ELECTRICITY: 'Electricity (EB)',
  INTERNET: 'Internet',
  WATER: 'Water',
  GAS: 'Gas (LPG)',
  GROCERIES: 'Groceries',
  CLEANING_SUPPLIES: 'Cleaning supplies',
  SALARY: 'Staff salary',
  MAINTENANCE: 'Maintenance',
  RENT_LEASE: 'Building rent / lease',
  FURNITURE: 'Furniture',
  OTHER: 'Other',
};

export function categoryIcon(c: ExpenseCategory, size = 16): ReactNode {
  switch (c) {
    case 'ELECTRICITY':
      return <IconBolt size={size} />;
    case 'INTERNET':
      return <IconWifi size={size} />;
    case 'WATER':
      return <IconDrop size={size} />;
    case 'GAS':
      return <IconFlame size={size} />;
    case 'GROCERIES':
      return <IconPot size={size} />;
    case 'CLEANING_SUPPLIES':
      return <IconSparkle size={size} />;
    case 'SALARY':
      return <IconUsers size={size} />;
    case 'MAINTENANCE':
      return <IconWrench size={size} />;
    case 'RENT_LEASE':
      return <IconBuilding size={size} />;
    case 'FURNITURE':
      return <IconSofa size={size} />;
    default:
      return <IconReceipt size={size} />;
  }
}

export function CategoryChip({ category }: { category: ExpenseCategory }) {
  return (
    <span className={`cat-chip cat-chip--${category.toLowerCase()}`}>
      {categoryIcon(category, 14)}
      {CATEGORY_LABEL[category]}
    </span>
  );
}

export const METHOD_LABEL: Record<ExpenseMethod, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CARD: 'Card',
  CHEQUE: 'Cheque',
};
export const METHODS: ExpenseMethod[] = ['UPI', 'CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE'];

export const BILL_STATUS: Record<BillMonthStatus, { label: string; tone: Tone }> = {
  RECORDED: { label: 'Recorded', tone: 'good' },
  DUE: { label: 'Due', tone: 'warn' },
  OVERDUE: { label: 'Overdue', tone: 'bad' },
};

/** "5th", "21st", for a due day of the month. */
export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}
