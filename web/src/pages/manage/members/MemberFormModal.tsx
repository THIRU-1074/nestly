// Create or edit a member, including their private details (PII). Only owners and managers
// reach this form; only the owner may create or promote a manager.
import { useState, type FormEvent } from 'react';
import { membersApi, type UpdateMemberReq } from '../../../api/members';
import type { CreateMemberReq, CreateMemberRes, Me, MemberAdmin, Room } from '../../../api/types';
import { SelectField, TextArea, TextField } from '../../../components/Field';
import { BusyLabel } from '../../../components/Bits';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';
import { money } from '../../../lib/format';
import { ROLE_LABEL } from '../../../lib/roles';
import { fieldErrors, parseRupees, PHONE_RE } from '../shared';
import { canChangeRole, canEditRent } from './permissions';

type CreatableRole = CreateMemberReq['role'];

interface FormState {
  fullName: string;
  displayName: string;
  role: CreatableRole;
  phone: string;
  email: string;
  monthlyRent: string;
  roomId: string;
  homeAddress: string;
  emergencyContact: string;
  idProofType: string;
  idProofNumber: string;
}

const ID_PROOFS = ['Aadhaar', 'PAN', 'Passport', 'Driving licence', 'Voter ID', 'Other'];

function initialState(m: MemberAdmin | null): FormState {
  return {
    fullName: m?.fullName ?? '',
    displayName: m?.displayName ?? '',
    role: m && m.role !== 'PG_OWNER' && m.role !== 'PLATFORM_ADMIN' ? m.role : 'RESIDENT',
    phone: m?.pii.phone ?? '',
    email: m?.pii.email ?? '',
    monthlyRent: m ? String(m.monthlyRent) : '',
    roomId: '',
    homeAddress: m?.pii.homeAddress ?? '',
    emergencyContact: m?.pii.emergencyContact ?? '',
    idProofType: m?.pii.idProofType ?? '',
    idProofNumber: m?.pii.idProofNumber ?? '',
  };
}

function validate(f: FormState): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.fullName.trim()) e.fullName = 'Enter the full name';
  if (!PHONE_RE.test(f.phone.trim())) e.phone = 'Enter a phone number, like +91 98765 43210';
  if (f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'Enter a valid email or leave it blank';
  if (f.monthlyRent.trim() && Number.isNaN(parseRupees(f.monthlyRent))) e.monthlyRent = 'Enter whole rupees, like 8500';
  return e;
}

export function MemberFormModal({
  member,
  me,
  rooms,
  onClose,
  onCreated,
  onUpdated,
}: {
  /** null = create a new member. */
  member: MemberAdmin | null;
  me: Me;
  rooms: Room[];
  onClose: () => void;
  onCreated: (res: CreateMemberRes) => void;
  onUpdated: (m: MemberAdmin) => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<FormState>(() => initialState(member));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const editing = member !== null;
  const isOwner = me.role === 'PG_OWNER';
  const roleEditable = editing ? canChangeRole(me, member) : true;
  const rentEditable = editing ? canEditRent(me, member) : true;
  const freeRooms = rooms.filter((r) => r.occupants.length < r.capacity);

  const set = (k: keyof FormState) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, [k]: value };
      // Picking a room pre-fills the rent from the room's rent per bed.
      if (k === 'roomId' && !f.monthlyRent.trim()) {
        const room = rooms.find((r) => String(r.id) === value);
        if (room) next.monthlyRent = String(room.rentPerBed);
      }
      return next;
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local = validate(form);
    setErrors(local);
    if (Object.keys(local).length) return;
    const rent = form.monthlyRent.trim() ? parseRupees(form.monthlyRent) : undefined;
    setBusy(true);
    try {
      if (!editing) {
        const req: CreateMemberReq = {
          fullName: form.fullName.trim(),
          displayName: form.displayName.trim() || undefined,
          role: form.role,
          phone: form.phone.trim(),
          email: form.email.trim() || undefined,
          monthlyRent: rent,
          roomId: form.roomId ? Number(form.roomId) : undefined,
          homeAddress: form.homeAddress.trim() || undefined,
          emergencyContact: form.emergencyContact.trim() || undefined,
          idProofType: form.idProofType || undefined,
          idProofNumber: form.idProofNumber.trim() || undefined,
        };
        onCreated(await membersApi.create(req));
      } else {
        const req: UpdateMemberReq = {
          fullName: form.fullName.trim(),
          displayName: form.displayName.trim(),
          phone: form.phone.trim(),
          email: form.email.trim(),
          // Your own rent is not yours to change (server 403), so it is not sent at all.
          monthlyRent: rentEditable ? rent : undefined,
          homeAddress: form.homeAddress.trim(),
          emergencyContact: form.emergencyContact.trim(),
          idProofType: form.idProofType,
          idProofNumber: form.idProofNumber.trim(),
        };
        if (roleEditable && form.role !== member.role) req.role = form.role;
        onUpdated(await membersApi.update(member.id, req));
        toast.show('Member updated', 'success');
      }
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) setErrors(fe);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      wide
      title={editing ? `Edit ${member.displayName}` : 'Add a member'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="member-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy}>{editing ? 'Save changes' : 'Add and get invite code'}</BusyLabel>
          </button>
        </>
      }
    >
      <form id="member-form" className="form" onSubmit={submit} noValidate>
        <div className="form-row">
          <TextField label="Full name" value={form.fullName} onChange={set('fullName')} maxLength={80} error={errors.fullName} required />
          <TextField
            label="Display name"
            value={form.displayName}
            onChange={set('displayName')}
            maxLength={40}
            hint="Shown to other residents. Defaults to the first name."
            error={errors.displayName}
          />
        </div>
        <div className="form-row">
          <SelectField label="Role" value={form.role} onChange={set('role')} disabled={!roleEditable} error={errors.role}>
            <option value="RESIDENT">{ROLE_LABEL.RESIDENT}</option>
            <option value="KITCHEN_STAFF">{ROLE_LABEL.KITCHEN_STAFF}</option>
            {(isOwner || form.role === 'PG_MANAGER') && <option value="PG_MANAGER">{ROLE_LABEL.PG_MANAGER}</option>}
          </SelectField>
          <TextField
            label="Monthly rent (₹)"
            inputMode="numeric"
            value={form.monthlyRent}
            onChange={set('monthlyRent')}
            placeholder="8500"
            disabled={!rentEditable}
            hint={rentEditable ? undefined : 'You cannot change your own rent.'}
            error={errors.monthlyRent}
          />
        </div>
        {!editing && (
          <SelectField
            label="Room (optional)"
            value={form.roomId}
            onChange={set('roomId')}
            hint={freeRooms.length === 0 ? 'No room has a free bed. You can allot one later from Rooms.' : 'You can also allot later from Rooms.'}
            error={errors.roomId}
          >
            <option value="">No room yet</option>
            {freeRooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label} · {r.capacity - r.occupants.length} of {r.capacity} beds free · {money(r.rentPerBed)}/bed
              </option>
            ))}
          </SelectField>
        )}

        <fieldset className="manage-fieldset">
          <legend>Private details</legend>
          <p className="small muted">Only the owner and managers can see these. Residents never see each other’s phone or address.</p>
          <div className="form-row">
            <TextField label="Phone" type="tel" autoComplete="off" value={form.phone} onChange={set('phone')} error={errors.phone} required />
            <TextField label="Email" type="email" autoComplete="off" value={form.email} onChange={set('email')} maxLength={120} error={errors.email} />
          </div>
          <TextArea label="Home address" rows={2} value={form.homeAddress} onChange={set('homeAddress')} maxLength={300} error={errors.homeAddress} />
          <TextField
            label="Emergency contact"
            value={form.emergencyContact}
            onChange={set('emergencyContact')}
            maxLength={120}
            placeholder="Name and phone"
            error={errors.emergencyContact}
          />
          <div className="form-row">
            <SelectField label="ID proof type" value={form.idProofType} onChange={set('idProofType')} error={errors.idProofType}>
              <option value="">Not collected</option>
              {ID_PROOFS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
              {form.idProofType && !ID_PROOFS.includes(form.idProofType) && <option value={form.idProofType}>{form.idProofType}</option>}
            </SelectField>
            <TextField label="ID proof number" value={form.idProofNumber} onChange={set('idProofNumber')} maxLength={40} error={errors.idProofNumber} />
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
