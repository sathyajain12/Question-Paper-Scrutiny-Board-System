import { useState } from 'react';
import { MessageSquarePlus, X } from 'lucide-react';
import { MAX_SUPPORT_MESSAGE_LENGTH } from '@shared/constants/support';
import { useAccessList } from '@/lib/hooks';
import { Button } from '../ui/Button';

/**
 * Admin: start a conversation with a HoD — the desk otherwise only lets the
 * office reply to threads a HoD opened. The new thread belongs to that HoD,
 * and they see it in their help chat with an unread badge.
 */
export function NewMessageToHod({
  disabled,
  onSend,
}: {
  disabled: boolean;
  onSend: (text: string, hod: { email: string; name: string; departments: string[] }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [text, setText] = useState('');
  const access = useAccessList();

  const hods = (access.data?.users ?? [])
    .filter((u) => u.role === 'hod')
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  const hod = hods.find((h) => h.email === email);

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
        New message to a HoD
      </Button>
    );
  }

  function submit() {
    if (!hod || !text.trim()) return;
    onSend(text.trim(), {
      email: hod.email,
      name: hod.name || hod.email,
      departments: hod.departments,
    });
    setText('');
    setEmail('');
    setOpen(false);
  }

  return (
    <div className="w-full space-y-3 rounded-lg bg-white p-4 ring-1 ring-slate-200">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-slate-800">New message to a HoD</p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Cancel"
          className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <label className="block text-xs font-semibold text-slate-600">
        To
        <select
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
        >
          <option value="">— Choose a HoD —</option>
          {hods.map((h) => (
            <option key={h.email} value={h.email}>
              {h.name || h.email} — {h.departments.join(', ')}
            </option>
          ))}
        </select>
      </label>

      <label className="block text-xs font-semibold text-slate-600">
        Message
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_SUPPORT_MESSAGE_LENGTH}
          rows={3}
          placeholder="Type your message…"
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800 focus:border-brand-500 focus:ring-1 focus:ring-brand-500 focus:outline-none"
        />
      </label>

      <div className="flex items-center gap-2">
        <Button onClick={submit} disabled={disabled || !hod || !text.trim()}>
          Send
        </Button>
        <span className="text-xs text-slate-500">
          It appears in the HoD’s help chat with an unread badge. No email is sent.
        </span>
      </div>
    </div>
  );
}
