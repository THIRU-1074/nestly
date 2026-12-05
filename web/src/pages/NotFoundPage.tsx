import { Link } from 'react-router-dom';
import { EmptyState } from '../components/States';
import { IconHome } from '../components/Icons';
import { useTitle } from '../hooks/useTitle';

export default function NotFoundPage() {
  useTitle('Not found');
  return (
    <EmptyState title="This page does not exist" icon={<IconHome size={28} />}>
      <p>The link may be old, or this screen is not available for your role.</p>
      <p style={{ marginTop: 16 }}>
        <Link to="/" className="btn btn--primary">
          Go home
        </Link>
      </p>
    </EmptyState>
  );
}
