import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { complaintsApi } from '../../api/complaints';
import { filesApi } from '../../api/files';
import type { Complaint, ComplaintCategory } from '../../api/types';
import { BusyLabel, Card, PageHeader } from '../../components/Bits';
import { SelectField, TextArea, TextField } from '../../components/Field';
import { useToast } from '../../components/Toasts';
import { useTitle } from '../../hooks/useTitle';
import { ProofPicker, type PreparedFile } from '../rent/ProofPicker';
import { CATEGORIES } from './complaintBits';

const PRIORITIES: { value: Complaint['priority']; label: string; hint: string }[] = [
  { value: 'LOW', label: 'Low', hint: 'Can wait a few days' },
  { value: 'MEDIUM', label: 'Medium', hint: 'Needs fixing soon' },
  { value: 'HIGH', label: 'High', hint: 'Urgent: water leak, no power, safety' },
];

export default function NewComplaintPage() {
  useTitle('Raise a complaint');
  const navigate = useNavigate();
  const toast = useToast();
  const [category, setCategory] = useState<ComplaintCategory>('PLUMBING');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Complaint['priority']>('MEDIUM');
  const [photo, setPhoto] = useState<PreparedFile | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (title.trim().length < 3) local.title = 'Give it a short title, like “Bathroom tap leaking”';
    if (!description.trim()) local.description = 'Describe the problem and where it is';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const photoFileId = photo ? (await filesApi.upload(photo.blob, photo.name)).id : undefined;
      const created = await complaintsApi.create({ category, title: title.trim(), description: description.trim(), priority, photoFileId });
      toast.show('Complaint raised. You will see updates here.', 'success');
      navigate(`/complaints/${created.id}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) setErrors(err.errors);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack-lg">
      <PageHeader title="Raise a complaint" back="/complaints" />
      <Card>
        <form className="form" onSubmit={submit} noValidate>
          <div className="form-row">
            <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value as ComplaintCategory)} error={errors.category}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as Complaint['priority'])}
              hint={PRIORITIES.find((p) => p.value === priority)?.hint}
              error={errors.priority}
            >
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </SelectField>
          </div>
          <TextField label="Title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} error={errors.title} required />
          <TextArea
            label="Description"
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is wrong, where (room, floor), and since when?"
            error={errors.description}
            required
          />
          <ProofPicker label="Photo (optional)" hint="A photo helps the manager fix it faster." value={photo} onChange={setPhoto} allowPdf={false} error={errors.photoFileId} />
          <div className="row row--end">
            <button type="button" className="btn btn--ghost" onClick={() => navigate('/complaints')} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary" disabled={busy}>
              <BusyLabel busy={busy}>Raise complaint</BusyLabel>
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}
