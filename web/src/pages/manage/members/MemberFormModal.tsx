// Create or edit a member, including their private details (PII). Only owners and managers
// reach this form; only the owner may create or promote a manager. PII is validated and encrypted
// here, in the browser: the server only ever receives the sealed blob.
import { useState, type FormEvent } from 'react';
import { membersApi, type UpdateMemberReq } from '../../../api/members';
import type { CreateMemberReq, CreateMemberRes, Me, MemberAdmin, MemberPii, Room } from '../../../api/types';
import { SelectField, TextArea, TextField } from '../../../components/Field';
import { BusyLabel } from '../../../components/Bits';
import { LockBadge } from '../../../components/Lock';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';
import { useVault, type PiiView } from '../../../crypto/hooks';
import { EMPTY_PII, sealPii, validatePii } from '../../../crypto/pii';
import { money } from '../../../lib/format';
import { ROLE_LABEL } from '../../../lib/roles';
import { fieldErrors, parseRupees } from '../shared';
import { canChangeRole, canEditRent } from './permissions';

type CreatableRole = CreateMemberReq['role'];

interface FormState extends MemberPii {
  fullName: string;
  displayName: string;
  role: CreatableRole;
  monthlyRent: string;
  roomId: string;
}

const ID_PROOFS = ['Aadhaar', 'PAN', 'Passport', 'Driving licence', 'Voter ID', 'Other'];

function initialPii(view: PiiView | undefined): MemberPii {
  return view?.state === 'ok' ? view.pii : EMPTY_PII;
}

function initialState(m: MemberAdmin | null, pii: MemberPii): FormState {
  return {
    ...pii,
    fullName: m?.fullName ?? '',
    displayName: m?.displayName ?? '',
    role: m && m.role !== 'PG_OWNER' && m.role !== 'PLATFORM_ADMIN' ? m.role : 'RESIDENT',
    monthlyRent: m ? String(m.monthlyRent) : '',
    roomId: '',
  };
}

function piiOf(f: FormState): MemberPii {
  return {
    phone: f.phone,
    email: f.email,
    homeAddress: f.homeAddress,
    emergencyContact: f.emergencyContact,
    idProofType: f.idProofType,
    idProofNumber: f.idProofNumber,
  };
}

function samePii(a: MemberPii, b: MemberPii): boolean {
  return (Object.keys(a) as (keyof MemberPii)[]).every((k) => a[k].trim() === b[k].trim());
}

export function MemberFormModal({
  member,
  pii,
  me,
  rooms,
  onClose,
  onCreated,
  onUpdated,
}: {
  /** null = create a new member. */
  member: MemberAdmin | null;
  /** The member's decrypted PII (edit only). */
  pii?: PiiView;
  me: Me;
  rooms: Room[];
  onClose: () => void;
  onCreated: (res: CreateMemberRes) => void;
  onUpdated: (m: MemberAdmin) => void;
}) {
  const toast = useToast();
  const vaultState = useVault();
  const startPii = initialPii(pii);
  const [form, setForm] = useState<FormState>(() => initialState(member, startPii));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const editing = member !== null;
  const isOwner = me.role === 'PG_OWNER';
  const roleEditable = editing ? canChangeRole(me, member) : true;
  const rentEditable = editing ? canEditRent(me, member) : true;
  const freeRooms = rooms.filter((r) => r.occupants.length < r.capacity);
  // New PII needs only the PG's public key; editing existing PII needs to have read it first.
  const pgKeyExists = vaultState.pgKeyId !== null;
  const piiEditable = pgKeyExists && (!editing || pii?.state === 'ok' || pii?.state === 'none');
  const piiLockedReason = !pgKeyExists
    ? 'Your PG has no encryption key yet. The owner can set it up in Settings, Security.'
    : pii?.state === 'locked'
      ? pii.message
      : null;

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

  const validate = (f: FormState): Record<string, string> => {
    const e: Record<string, string> = piiEditable ? validatePii(piiOf(f), !editing) : {};
    if (!f.fullName.trim()) e.fullName = 'Enter the full name';
    if (f.monthlyRent.trim() && Number.isNaN(parseRupees(f.monthlyRent))) e.monthlyRent = 'Enter whole rupees, like 8500';
    return e;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local = validate(form);
    setErrors(local);
    if (Object.keys(local).length) return;
    const rent = form.monthlyRent.trim() ? parseRupees(form.monthlyRent) : undefined;
    setBusy(true);
    try {
      const nextPii = piiOf(form);
      if (!editing) {
        const req: CreateMemberReq = {
          fullName: form.fullName.trim(),
          displayName: form.displayName.trim() || undefined,
          role: form.role,
          monthlyRent: rent,
          roomId: form.roomId ? Number(form.roomId) : undefined,
          // A new member has no key yet: sealed to the PG key only; maintenance adds theirs after they join.
          pii: piiEditable ? await sealPii(nextPii, null) : undefined,
        };
        onCreated(await membersApi.create(req));
      } else {
        const req: UpdateMemberReq = {
          fullName: form.fullName.trim(),
          displayName: form.displayName.trim(),
          // Your own rent is not yours to change (server 403), so it is not sent at all.
          monthlyRent: rentEditable ? rent : undefined,
        };
        if (piiEditable && !samePii(nextPii, startPii)) req.pii = await sealPii(nextPii, member.key);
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
          <legend>
            Private details <LockBadge text="Encrypted" />
          </legend>
          {piiLockedReason ? (
            <p className="pii-locked">{piiLockedReason}</p>
          ) : (
            <>
              <p className="small muted">
                Encrypted in this browser before saving. Only owners, managers and the member can read them; residents never see
                each other’s phone or address, and Nestly’s servers store only ciphertext.
              </p>
              <div className="form-row">
                <TextField label="Phone" type="tel" autoComplete="off" value={form.phone} onChange={set('phone')} maxLength={16} error={errors.phone} required={!editing} />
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
            </>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}
