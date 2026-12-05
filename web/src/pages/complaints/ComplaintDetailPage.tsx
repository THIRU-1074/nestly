import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { complaintsApi } from '../../api/complaints';
import type { Complaint, ComplaintDetail } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { Card, MemberName, PageHeader, StatusChip } from '../../components/Bits';
import { TextArea } from '../../components/Field';
import { AuthImage } from '../../components/FileView';
import { LockBadge } from '../../components/Lock';
import { IconCheck, IconRefresh, IconSend } from '../../components/Icons';
import { AsyncView } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { enumLabel, formatDateTime } from '../../lib/format';
import { isAdmin } from '../../lib/roles';
import { AdminControls } from './AdminControls';
import { canReopen, categoryLabel, REOPEN_DAYS } from './complaintBits';
import { Timeline } from './Timeline';

function RaiserActions({ complaint, onDetail }: { complaint: ComplaintDetail; onDetail: (d: ComplaintDetail) => void }) {
  const { busy, run } = useAction();
  const reopenable = canReopen(complaint);
  const act = async (status: 'CLOSED' | 'OPEN') => {
    const out = await run(
      () => complaintsApi.setStatus(complaint.id, status, status === 'OPEN' ? 'Reopened: still not fixed' : 'Confirmed fixed'),
      status === 'CLOSED' ? 'Thanks for confirming. Complaint closed.' : 'Complaint reopened',
    );
    if (out) onDetail(out);
  };
  return (
    <Card title="Is it fixed?" className="card--accent">
      <p className="ink-2 small" style={{ marginBottom: 12 }}>
        Your manager marked this resolved. Confirm to close it, or reopen it if the problem is still there
        {reopenable ? '' : ` (reopening is allowed for ${REOPEN_DAYS} days after it is resolved)`}.
      </p>
      <div className="row">
        <button type="button" className="btn btn--good" disabled={busy} onClick={() => void act('CLOSED')}>
          <IconCheck size={18} /> Yes, close it
        </button>
        <button type="button" className="btn btn--ghost" disabled={busy || !reopenable} onClick={() => void act('OPEN')}>
          <IconRefresh size={18} /> Not fixed, reopen
        </button>
      </div>
    </Card>
  );
}

function CommentBox({ complaint, onDetail }: { complaint: ComplaintDetail; onDetail: (d: ComplaintDetail) => void }) {
  const [body, setBody] = useState('');
  const { busy, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    const comment = await run(() => complaintsApi.comment(complaint.id, text));
    if (comment) {
      onDetail({ ...complaint, comments: [...complaint.comments, comment], commentCount: complaint.commentCount + 1 });
      setBody('');
    }
  };
  return (
    <form className="stack-sm" onSubmit={submit}>
      <TextArea label="Add a comment" rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="row row--end">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !body.trim()}>
          <IconSend size={16} /> Send
        </button>
      </div>
    </form>
  );
}

export default function ComplaintDetailPage() {
  const { id } = useParams();
  const complaintId = Number(id);
  const me = useMe();
  const admin = isAdmin(me.role);
  const detail = useAsync(() => complaintsApi.get(complaintId), [complaintId]);
  useTitle(detail.data?.title ?? 'Complaint');

  const setDetail = (d: ComplaintDetail) => detail.setData(() => d);
  const onAssigned = (c: Complaint) => detail.setData((d) => (d ? { ...d, ...c, comments: d.comments } : d));

  return (
    <div className="stack-lg">
      <PageHeader title={detail.data?.title ?? 'Complaint'} back={admin ? '/manage/complaints' : '/complaints'} subtitle={detail.data ? `#${detail.data.id}` : undefined} />
      <AsyncView state={detail} rows={4}>
        {(c) => {
          const raiser = c.raisedBy.id === me.id;
          return (
            <div className="complaint-layout">
              <div className="stack">
                <Card>
                  <div className="stack">
                    <div className="row">
                      <StatusChip status={c.status} />
                      <StatusChip status={c.priority} />
                      <span className="chip">{categoryLabel(c.category)}</span>
                    </div>
                    <p className="pre-line">{c.description}</p>
                    {c.photoFileId !== null && (
                      <>
                        <AuthImage fileId={c.photoFileId} alt={`Photo for: ${c.title}`} className="complaint-photo" />
                        <p className="tiny muted">
                          <LockBadge text="Encrypted photo" /> Only you and your PG’s owner and managers can open it.
                        </p>
                      </>
                    )}
                    <dl className="kv">
                      <dt>Raised by</dt>
                      <dd>
                        <MemberName member={c.raisedBy} />
                      </dd>
                      <dt>Assigned to</dt>
                      <dd>
                        <MemberName member={c.assignee} showRoom={false} />
                      </dd>
                      <dt>Raised</dt>
                      <dd>{formatDateTime(c.createdAt)}</dd>
                      {c.resolvedAt && (
                        <>
                          <dt>Resolved</dt>
                          <dd>{formatDateTime(c.resolvedAt)}</dd>
                        </>
                      )}
                    </dl>
                  </div>
                </Card>
                {raiser && c.status === 'RESOLVED' && <RaiserActions complaint={c} onDetail={setDetail} />}
                <Card title={`Updates (${c.comments.length})`}>
                  <div className="stack">
                    <Timeline complaint={c} />
                    {c.status !== 'CLOSED' ? <CommentBox complaint={c} onDetail={setDetail} /> : <p className="small muted">{enumLabel(c.status)}: comments are off.</p>}
                  </div>
                </Card>
              </div>
              {admin && <AdminControls complaint={c} onDetail={setDetail} onAssigned={onAssigned} />}
            </div>
          );
        }}
      </AsyncView>
    </div>
  );
}
