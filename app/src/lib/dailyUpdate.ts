import { supabase } from './supabase';

type Item = { item: string; qty: number; stage?: string; status?: string; part?: boolean };
type PoItems = { job: string; cust: string; items: Item[] };
export type DailyUpdate = {
  today: string; since: string;
  moves: PoItems[]; despatches: PoItems[];
  rfd: { job: string; cust: string }[];
  ongoing_count: number;
  ongoing: { stage: string; jobs: { job: string; cust: string }[] }[];
};

/** Work moved, despatches, RFD and ongoing POs for the team's WhatsApp group. No money. */
export async function getDailyUpdate(): Promise<DailyUpdate> {
  const { data, error } = await supabase.rpc('daily_update');
  if (error) throw new Error(error.message);
  return data as DailyUpdate;
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const day = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** "PIN BUSH FOR COUPLING:PN:2 20..." -> "Pin bush for coupling" (same rule as the daily email). */
export function itemName(raw: string) {
  let s = String(raw ?? '').split(/\s*(?:\bP\s*\/?\s*N\b\s*[:.\-]?|\bDRG\b|\bPART NO\b|;|\(|\[)/i)[0];
  const comma = s.indexOf(',');
  if (comma >= 10) s = s.slice(0, comma);
  s = s.replace(/[,:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) s = String(raw ?? '').trim();
  s = s.split(' ').map((w) => (/\d/.test(w) ? w : w.toLowerCase())).join(' ').replace(/^[a-z]/, (c) => c.toUpperCase());
  return short(s, 30);
}

/** "Shaft ×2, Impeller" */
function names(items: Item[], max = 3) {
  const m = new Map<string, number>();
  for (const it of items) { const n = itemName(it.item); m.set(n, (m.get(n) ?? 0) + 1); }
  const parts = [...m].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n));
  return parts.length > max ? `${parts.slice(0, max).join(', ')} +${parts.length - max} more` : parts.join(', ');
}
const po = (p: { job: string; cust: string }) => `*${p.job}*${p.cust ? ` ${p.cust}` : ''}`;

/** Plain text for WhatsApp: *bold* headings, one PO per line, short item names. */
export function dailyUpdateText(d: DailyUpdate) {
  const L: string[] = [];
  const range = d.since === d.today ? day(d.today) : `${day(d.since)} – ${day(d.today)}`;
  L.push('*SEPL daily update*', range, '');

  L.push(`*Work moved* (${d.moves.length} PO${d.moves.length === 1 ? '' : 's'})`);
  if (!d.moves.length) L.push('No stage updates.');
  for (const m of d.moves) {
    // items sharing a stage go on one line
    const byStage = new Map<string, Item[]>();
    for (const it of m.items) {
      const key = `${it.stage}${it.status === 'in_progress' ? ' (started)' : ''}`;
      byStage.set(key, [...(byStage.get(key) ?? []), it]);
    }
    const parts = [...byStage].map(([stage, its]) => `${names(its, 2)} → ${stage}`);
    L.push(`• ${po(m)}: ${parts.join('; ')}`);
  }
  L.push('');

  L.push(`*Despatched* (${d.despatches.length} PO${d.despatches.length === 1 ? '' : 's'})`);
  if (!d.despatches.length) L.push('Nothing despatched.');
  for (const p of d.despatches) {
    const part = p.items.some((i) => i.part) ? ' (part)' : '';
    L.push(`• ${po(p)}: ${names(p.items)}${part}`);
  }
  L.push('');

  if (d.rfd.length) {
    L.push(`*Ready for despatch* (${d.rfd.length})`);
    L.push(d.rfd.map((p) => `${p.job}${p.cust ? ` ${p.cust}` : ''}`).join(', '));
    L.push('');
  }

  L.push(`*Ongoing POs* (${d.ongoing_count}), by slowest item`);
  for (const g of d.ongoing) {
    L.push(`_${g.stage}_ (${g.jobs.length}): ${g.jobs.map((j) => j.job).join(', ')}`);
  }
  return L.join('\n').trim();
}

/** WhatsApp's own share link: opens WhatsApp with the text ready, you pick the group. */
export const whatsappLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
