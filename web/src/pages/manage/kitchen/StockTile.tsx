// The kitchen's "Low stock food" tile, linking to Inventory, with the names of what is running out.
import { Link } from 'react-router-dom';
import { inventoryApi } from '../../../api/inventory';
import { StatTile } from '../../../components/Bits';
import { IconBox } from '../../../components/Icons';
import { useAsync } from '../../../hooks/useAsync';
import { num } from '../../../lib/format';

export function StockTile() {
  const low = useAsync((signal) => inventoryApi.items({ category: 'FOOD', low: true }, signal), []);
  if (low.error) {
    return (
      <Link to="/inventory" className="btn btn--soft">
        <IconBox size={18} /> Open inventory
      </Link>
    );
  }
  const items = (low.data ?? []).filter((i) => i.active);
  const names = items.slice(0, 3).map((i) => i.name).join(', ');
  return (
    <div className="tiles">
      <StatTile
        label="Low stock food"
        value={low.data ? num(items.length) : '…'}
        hint={low.data ? (items.length ? `${names}${items.length > 3 ? ` and ${items.length - 3} more` : ''}` : 'All food items are stocked') : 'Checking stock'}
        tone={items.length ? 'warn' : low.data ? 'good' : undefined}
        to="/inventory"
      />
      <Link to="/inventory" className="tile tile--link tile--action">
        <IconBox size={22} />
        <span className="strong">Inventory</span>
        <span className="tile__hint">Use, purchase, waste</span>
      </Link>
    </div>
  );
}
