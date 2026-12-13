// Petty cash: reads/writes. The server (supabase/migrations/0026_petty_cash.sql)
// decides who sees and may change what; these helpers just ask.
import * as XLSX from 'xlsx';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { must } from './useQuery';
import { date } from './format';

export type PcHead = { id: string; name: string; tally_ledger: string; sort: number; active: boolean };
export type PcStatus = 'pending' | 'approved' | 'rejected';
export type PcEntry = {
  id: string; holder_id: string; holder_name: string | null; spent_on: string; amount: number; paid_to: string;
  head_id: string | null; note: string | null; bill_path: string | null; status: PcStatus; reject_reason: string | null;
  decided_by_name: string | null; decided_at: string | null; posted: boolean; posted_at: string | null; posted_by_name: string | null;
  created_at: string; updated_at: string;
};
export type PcBalance = {
  holder_id: string; name: string; role: string | null; is_pool: boolean; withdrawn: number; given: number; returned: number;
  spent: number; pending: number; balance: number; last_entry: string | null;
};
export type PcTransfer = { id: string; holder_id: string; holder_name: string | null; kind: 'given' | 'returned'; given_on: string; amount: number; note: string | null; created_at: string };
export type PcWithdrawal = { id: string; withdrawn_on: string; amount: number; reference: string | null; note: string | null; created_at: string };
export type PcSettings = { low_cash_limit: number; cash_ledger: string };

export const PC_STATUS_LABEL: Record<PcStatus, string> = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected' };
export const pcStatusTone = (e: Pick<PcEntry, 'status' | 'posted'>) =>
  e.posted ? 'info' as const : e.status === 'approved' ? 'good' as const : e.status === 'rejected' ? 'bad' as const : 'warn' as const;
export const pcStatusText = (e: Pick<PcEntry, 'status' | 'posted'>) => (e.posted ? 'Posted in Tally' : PC_STATUS_LABEL[e.status]);

const ENTRY_COLS = '*';
const num = <T extends Record<string, any>>(r: T, keys: (keyof T)[]) => { keys.forEach((k) => { (r as any)[k] = Number(r[k] ?? 0); }); return r; };

export async function listHeads(includeInactive = false): Promise<PcHead[]> {
  let q = supabase.from('pc_heads').select('*').order('sort').order('name');
  if (!includeInactive) q = q.eq('active', true);
  return must(await q) as PcHead[];
}
export async function saveHead(h: Partial<PcHead> & { name: string; tally_ledger: string }) {
  if (h.id) must(await supabase.from('pc_heads').update({ name: h.name, tally_ledger: h.tally_ledger, active: h.active ?? true, sort: h.sort }).eq('id', h.id).select('id'));
  else must(await supabase.from('pc_heads').insert({ name: h.name, tally_ledger: h.tally_ledger, sort: h.sort ?? 100 }).select('id'));
}

export async function getSettings(): Promise<PcSettings> {
  const r = must(await supabase.from('pc_settings').select('low_cash_limit, cash_ledger').maybeSingle()) as PcSettings | null;
  return r ? { ...r, low_cash_limit: Number(r.low_cash_limit) } : { low_cash_limit: 20000, cash_ledger: 'Cash' };
}
export async function saveSettings(s: Partial<PcSettings>) {
  must(await supabase.from('pc_settings').update(s).eq('id', true).select('id'));
}

export async function listBalances(): Promise<PcBalance[]> {
  const rows = must(await supabase.rpc('pc_balances')) as PcBalance[];
  return rows.map((r) => num(r, ['withdrawn', 'given', 'returned', 'spent', 'pending', 'balance']));
}

export async function listEntries(f: { holder?: string; status?: PcStatus; posted?: boolean; from?: string; to?: string; limit?: number } = {}): Promise<PcEntry[]> {
  let q = supabase.from('pc_entries').select(ENTRY_COLS).order('spent_on', { ascending: false }).order('created_at', { ascending: false });
  if (f.holder) q = q.eq('holder_id', f.holder);
  if (f.status) q = q.eq('status', f.status);
  if (f.posted != null) q = q.eq('posted', f.posted);
  if (f.from) q = q.gte('spent_on', f.from);
  if (f.to) q = q.lte('spent_on', f.to);
  if (f.limit) q = q.limit(f.limit);
  return (must(await q) as PcEntry[]).map((e) => num(e, ['amount']));
}
export async function getEntry(id: string): Promise<PcEntry | null> {
  const e = must(await supabase.from('pc_entries').select(ENTRY_COLS).eq('id', id).maybeSingle()) as PcEntry | null;
  return e ? num(e, ['amount']) : null;
}
export type EntryInput = { holder_id?: string; spent_on: string; amount: number; paid_to: string; head_id: string | null; note: string | null; bill_path?: string | null };
export async function createEntry(e: EntryInput) {
  return must(await supabase.from('pc_entries').insert(e).select('id').single()) as { id: string };
}
export async function updateEntry(id: string, patch: Partial<EntryInput> & { status?: PcStatus; reject_reason?: string | null; posted?: boolean }) {
  const rows = must(await supabase.from('pc_entries').update(patch).eq('id', id).select('id')) as unknown[];
  if (!rows.length) throw new Error('Not allowed to change this entry');
}
export async function deleteEntry(id: string) {
  must(await supabase.from('pc_entries').delete().eq('id', id).select('id'));
}
export async function setPosted(ids: string[], posted: boolean) {
  for (let i = 0; i < ids.length; i += 100) {
    must(await supabase.from('pc_entries').update({ posted }).in('id', ids.slice(i, i + 100)).select('id'));
  }
}

export async function listTransfers(holder?: string): Promise<PcTransfer[]> {
  let q = supabase.from('pc_transfers').select('*').order('given_on', { ascending: false }).order('created_at', { ascending: false });
  if (holder) q = q.eq('holder_id', holder);
  return (must(await q) as PcTransfer[]).map((t) => num(t, ['amount']));
}
export async function addTransfer(t: { holder_id: string; kind: 'given' | 'returned'; given_on: string; amount: number; note: string | null }) {
  must(await supabase.from('pc_transfers').insert(t).select('id'));
}
export async function deleteTransfer(id: string) { must(await supabase.from('pc_transfers').delete().eq('id', id).select('id')); }

export async function listWithdrawals(): Promise<PcWithdrawal[]> {
  return (must(await supabase.from('pc_withdrawals').select('*').order('withdrawn_on', { ascending: false }).order('created_at', { ascending: false })) as PcWithdrawal[])
    .map((w) => num(w, ['amount']));
}
export async function addWithdrawal(w: { withdrawn_on: string; amount: number; reference: string | null; note: string | null }) {
  must(await supabase.from('pc_withdrawals').insert(w).select('id'));
}
export async function deleteWithdrawal(id: string) { must(await supabase.from('pc_withdrawals').delete().eq('id', id).select('id')); }

/** People the Director can give cash to: everyone active with a role. */
export async function listPeople(): Promise<{ id: string; name: string; role: string | null; petty_cash: boolean }[]> {
  const rows = must(await supabase.from('profiles').select('id, full_name, email, role, active, petty_cash').eq('active', true).not('role', 'is', null).order('full_name')) as any[];
  return rows.map((p) => ({ id: p.id, name: p.full_name || p.email || '(no name)', role: p.role, petty_cash: !!p.petty_cash }));
}

// ---------- bill photos ----------
/** Lets the user take or pick a photo (web), shrinks it to a small JPEG. */
export function pickPhoto(): Promise<Blob | null> {
  if (Platform.OS !== 'web') return Promise.resolve(null);
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try { resolve(await shrink(file)); } catch { resolve(file); }
    };
    input.click();
  });
}
async function shrink(file: File, max = 1600): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('no image'))), 'image/jpeg', 0.72));
  } finally { URL.revokeObjectURL(url); }
}
export async function uploadBill(holderId: string, blob: Blob): Promise<string> {
  const path = `${holderId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from('pc-bills').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
  return path;
}
export async function billUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('pc-bills').createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

// ---------- Tally export ----------
/** Excel with one Payment voucher line per entry + a summary by ledger. Shares the file on phones, downloads on computers. */
export async function exportForTally(entries: PcEntry[], heads: PcHead[], cashLedger: string, title: string) {
  const headById = Object.fromEntries(heads.map((h) => [h.id, h]));
  const ledgerOf = (e: PcEntry) => headById[e.head_id ?? '']?.tally_ledger ?? 'Miscellaneous Expenses';
  const sorted = [...entries].sort((a, b) => a.spent_on.localeCompare(b.spent_on) || a.created_at.localeCompare(b.created_at));
  const toDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const rows = sorted.map((e, i) => ({
    'Sr': i + 1,
    'Date': toDate(e.spent_on),
    'Voucher Type': 'Payment',
    'Debit Ledger (expense)': ledgerOf(e),
    'Credit Ledger': cashLedger,
    'Amount': e.amount,
    'Paid to': e.paid_to,
    'Narration': [e.paid_to && `Paid to ${e.paid_to}`, e.note, `by ${e.holder_name ?? ''}`].filter(Boolean).join(' - '),
    'Expense head': headById[e.head_id ?? '']?.name ?? '',
    'Spent by': e.holder_name ?? '',
    'Approved by': e.decided_by_name ?? '',
    'Bill photo': e.bill_path ? 'Yes' : 'No',
    'Posted in Tally': e.posted ? 'Yes' : 'No',
  }));
  const byLedger = new Map<string, { n: number; amt: number }>();
  for (const e of sorted) { const k = ledgerOf(e); const v = byLedger.get(k) ?? { n: 0, amt: 0 }; v.n++; v.amt += e.amount; byLedger.set(k, v); }
  const summary = [...byLedger.entries()].sort((a, b) => b[1].amt - a[1].amt).map(([ledger, v]) => ({ 'Tally ledger': ledger, 'Entries': v.n, 'Amount': v.amt }));
  summary.push({ 'Tally ledger': 'TOTAL', 'Entries': sorted.length, 'Amount': sorted.reduce((s, e) => s + e.amount, 0) });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows, { cellDates: true, dateNF: 'dd-mm-yyyy' });
  ws['!cols'] = [6, 12, 12, 24, 12, 12, 24, 50, 22, 16, 16, 10, 12].map((w) => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, ws, 'Vouchers');
  const ws2 = XLSX.utils.json_to_sheet(summary);
  ws2['!cols'] = [{ wch: 28 }, { wch: 10 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'By ledger');

  const fileName = `Petty cash ${title}.xlsx`.replace(/[\\/:*?"<>|]/g, '-');
  if (Platform.OS === 'web') {
    const data = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const file = new File([data], fileName, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const nav = navigator as any;
    if (nav.canShare?.({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
      try { await nav.share({ files: [file], title: fileName }); return; } catch (e: any) { if (e?.name === 'AbortError') return; }
    }
    XLSX.writeFile(wb, fileName);
  }
}

export const periodLabel = (from: string, to?: string | null) => (to ? `${date(from)} to ${date(to)}` : `since ${date(from)}`);
