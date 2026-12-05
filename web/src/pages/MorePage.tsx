import { Link, useNavigate } from 'react-router-dom';
import { useAuth, useMe } from '../auth/AuthContext';
import { Badge, PageHeader } from '../components/Bits';
import { IconLogout } from '../components/Icons';
import { useBadges } from '../hooks/useBadges';
import { useTitle } from '../hooks/useTitle';
import { navFor, type NavItem } from '../nav';

function Grid({ items, counts }: { items: NavItem[]; counts: Record<string, number> }) {
  return (
    <div className="more-grid">
      {items.map((i) => (
        <Link key={i.to} to={i.to} className="more-grid__item">
          {i.icon}
          {i.label}
          {i.badge && <Badge count={counts[i.badge] ?? 0} />}
        </Link>
      ))}
    </div>
  );
}

/** Everything the role can open, for phones where the tab bar only fits four items. */
export default function MorePage() {
  useTitle('More');
  const me = useMe();
  const { signOut } = useAuth();
  const { counts } = useBadges();
  const navigate = useNavigate();
  const items = navFor(me.role);
  const main = items.filter((i) => i.section === 'main');
  const manage = items.filter((i) => i.section === 'manage');
  const platform = items.filter((i) => i.section === 'platform');

  return (
    <div className="stack-lg">
      <PageHeader title="More" subtitle={me.pg?.name} />
      {main.length > 0 && <Grid items={main} counts={counts} />}
      {manage.length > 0 && (
        <section className="stack-sm">
          <h2 className="section-title">Manage</h2>
          <Grid items={manage} counts={counts} />
        </section>
      )}
      {platform.length > 0 && <Grid items={platform} counts={counts} />}
      <button
        type="button"
        className="btn btn--ghost btn--block"
        onClick={async () => {
          await signOut();
          navigate('/login', { replace: true });
        }}
      >
        <IconLogout size={18} /> Sign out
      </button>
    </div>
  );
}
