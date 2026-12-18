import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { REPORT_REASONS, type ReportReason } from '../lib/trust';
import { Button, FormError, Select, TextArea } from './ui';

/**
 * "Report": a disclosure that opens a small form. Reports go to the admin
 * moderation queue; the reporter only learns that it was received.
 */
export function ReportForm({
  targetType,
  targetId,
  label,
}: {
  targetType: 'LISTING' | 'USER';
  targetId: string;
  label: string;
}) {
  const { api } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>('SCAM');
  const [details, setDetails] = useState('');

  const submit = useMutation({
    mutationFn: () => api.report({ targetType, targetId, reason, details: details.trim() }),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit.mutate();
  };

  const alreadyReported =
    submit.error instanceof ApiError && submit.error.code === 'already_reported';

  if (submit.isSuccess || alreadyReported) {
    return (
      <p role="status" className="text-sm text-slate-600">
        {alreadyReported
          ? 'You have already reported this. An admin will look at it.'
          : 'Thanks. An admin will review your report.'}
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm font-medium text-slate-500 underline-offset-2 hover:text-rose-700 hover:underline"
      >
        {label}
      </button>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <Select
        label="What is wrong?"
        value={reason}
        onChange={(e) => setReason(e.target.value as ReportReason)}
      >
        {Object.entries(REPORT_REASONS).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </Select>
      <TextArea
        label="Details (optional)"
        rows={3}
        maxLength={1000}
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />
      <FormError>{submit.isError ? 'Could not send the report. Try again.' : null}</FormError>
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={submit.isPending}>
          Send report
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
