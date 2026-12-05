// Owner / manager view of every member, with private details. The only screen that shows PII,
// which arrives encrypted and is decrypted here with the PG key. Search by phone or email works on
// the decrypted values, in the browser.
import { useEffect, useMemo, useState } from 'react';
import { membersApi } from '../../api/members';
import { roomsApi } from '../../api/rooms';
import type { CreateMemberRes, MemberAdmin } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { PageHeader, Tabs } from '../../components/Bits';
import { IconPlus, IconSearch, IconUsers } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { usePiiMap, useVault, type PiiView } from '../../crypto/hooks';
import { runKeyMaintenance } from '../../crypto/maintenance';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { InviteCodeModal, type InviteShown } from './members/InviteCodeModal';
import { MemberDetailModal } from './members/MemberDetailModal';
import { MemberFormModal } from './members/MemberFormModal';
import { MemberTable } from './members/MemberTable';

type StatusFilter = 'ALL' | MemberAdmin['status'];

function matches(m: MemberAdmin, pii: PiiView | undefined, q: string): boolean {
  if (!q) return true;
  const secret = pii?.state === 'ok' ? [pii.pii.phone, pii.pii.phone.replace(/\s/g, ''), pii.pii.email] : [];
  const hay = [m.fullName, m.displayName, m.memberCode, m.room ?? '', ...secret].join(' ').toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((part) => hay.includes(part));
}

export default function MembersPage() {
  useTitle('Members');
  const me = useMe();
  const { version } = useVault();
  // Refetched when key maintenance changed wraps or keys became usable.
  const members = useAsync(() => membersApi.listAdmin(), [version]);
  const rooms = useAsync(() => roomsApi.list(), []);
  const pii = usePiiMap(members.data);
  useEffect(() => {
    void runKeyMaintenance();
  }, []);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [form, setForm] = useState<{ member: MemberAdmin | null } | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [invite, setInvite] = useState<InviteShown | null>(null);

  const all = members.data ?? [];
  const open = all.find((m) => m.id === openId) ?? null;
  const count = (s: StatusFilter) => (s === 'ALL' ? all.length : all.filter((m) => m.status === s).length);
  const filtered = useMemo(
    () => (members.data ?? []).filter((m) => (status === 'ALL' || m.status === status) && matches(m, pii.get(m.id), query.trim())),
    [members.data, status, query, pii],
  );

  const upsert = (m: MemberAdmin) =>
    members.setData((prev) => {
      if (!prev) return [m];
      return prev.some((x) => x.id === m.id) ? prev.map((x) => (x.id === m.id ? m : x)) : [m, ...prev];
    });

  const showInvite = (m: Pick<MemberAdmin, 'displayName' | 'memberCode'>, code: string) =>
    setInvite({ code, name: m.displayName, memberCode: m.memberCode, pgName: me.pg?.name ?? 'your PG' });

  const onCreated = (res: CreateMemberRes) => {
    upsert(res.member);
    setForm(null);
    showInvite(res.member, res.inviteCode);
    if (res.member.room) rooms.reload();
  };

  return (
    <div className="stack-lg">
      <PageHeader
        title="Members"
        subtitle="Residents, managers and kitchen staff. Phone numbers and ID details are end-to-end encrypted and shown on this screen only."
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setForm({ member: null })}>
            <IconPlus size={18} /> Add member
          </button>
        }
      />

      <div className="manage-toolbar">
        <label className="search grow">
          <span className="visually-hidden">Search members</span>
          <IconSearch size={18} />
          <input
            className="input"
            type="search"
            placeholder="Search by name, ID, room or phone"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Tabs<StatusFilter>
          label="Filter by status"
          value={status}
          onChange={setStatus}
          options={(['ALL', 'ACTIVE', 'INVITED', 'INACTIVE'] as StatusFilter[]).map((s) => ({
            value: s,
            label: `${s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase()}${members.data ? ` (${count(s)})` : ''}`,
          }))}
        />
      </div>

      <AsyncView
        state={members}
        rows={5}
        empty={
          <EmptyState title="No members yet" icon={<IconUsers size={28} />}>
            Add your first resident to get an invite code you can share on WhatsApp.
          </EmptyState>
        }
      >
        {() =>
          filtered.length === 0 ? (
            <EmptyState title="Nobody matches" icon={<IconSearch size={28} />}>
              Try another name, member ID or room.
            </EmptyState>
          ) : (
            <MemberTable members={filtered} pii={pii} onOpen={(m) => setOpenId(m.id)} />
          )
        }
      </AsyncView>

      {form && (
        <MemberFormModal
          member={form.member}
          pii={form.member ? pii.get(form.member.id) : undefined}
          me={me}
          rooms={rooms.data ?? []}
          onClose={() => setForm(null)}
          onCreated={onCreated}
          onUpdated={(m) => {
            upsert(m);
            setForm(null);
          }}
        />
      )}

      {open && !form && (
        <MemberDetailModal
          member={open}
          pii={pii.get(open.id) ?? { state: 'loading' }}
          me={me}
          onClose={() => setOpenId(null)}
          onEdit={() => setForm({ member: open })}
          onChanged={(m) => {
            upsert(m);
            if (m.room !== open.room || m.status !== open.status) rooms.reload();
          }}
          onInvite={(code) => {
            setOpenId(null);
            showInvite(open, code);
          }}
        />
      )}

      <InviteCodeModal shown={invite} onClose={() => setInvite(null)} />
    </div>
  );
}
