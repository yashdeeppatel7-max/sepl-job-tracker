import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { Card, Empty, Muted, Section } from './ui';
import { date, money } from '../lib/format';
import type { PcEntry, PcTransfer, PcWithdrawal } from '../lib/pettyCash';
import { colors } from '../theme';

/** One line of a cash ledger. amt is what it does to the balance (0 for pending / rejected). */
export type LedgerLine = {
  key: string; on: string; at: string; title: string; sub: string; amt: number; shown: number;
  tone: 'in' | 'out' | 'pending' | 'rejected'; entryId?: string;
};

const entryLine = (e: PcEntry): LedgerLine => ({
  key: 'e' + e.id, on: e.spent_on, at: e.created_at, title: e.paid_to || 'Expense',
  sub: [e.bill_no ? `Bill ${e.bill_no}` : '', e.description].filter(Boolean).join(' · '),
  amt: e.status === 'approved' ? -e.amount : 0, shown: e.amount, entryId: e.id,
  tone: e.status === 'approved' ? 'out' : e.status === 'pending' ? 'pending' : 'rejected',
});

/** A person's ledger: cash/advance received (+), returned (−), their expenses (−). */
export function holderLines(transfers: PcTransfer[], entries: PcEntry[], online: boolean): LedgerLine[] {
  const what = online ? 'Online advance' : 'Cash';
  return [
    ...transfers.map((t): LedgerLine => t.kind === 'given'
      ? { key: 't' + t.id, on: t.given_on, at: t.created_at, title: `${what} received`, sub: t.note ?? '', amt: t.amount, shown: t.amount, tone: 'in' }
      : { key: 't' + t.id, on: t.given_on, at: t.created_at, title: `${what} returned`, sub: t.note ?? '', amt: -t.amount, shown: t.amount, tone: 'out' }),
    ...entries.map(entryLine),
  ];
}

/** The Director's main cash: withdrawals (+), cash given to staff (−), returned (+), own expenses (−). */
export function poolLines(withdrawals: PcWithdrawal[], transfers: PcTransfer[], ownEntries: PcEntry[]): LedgerLine[] {
  return [
    ...withdrawals.map((w): LedgerLine => ({ key: 'w' + w.id, on: w.withdrawn_on, at: w.created_at, title: 'Withdrawn from company',
      sub: [w.reference, w.note].filter(Boolean).join(' · '), amt: w.amount, shown: w.amount, tone: 'in' })),
    ...transfers.map((t): LedgerLine => t.kind === 'given'
      ? { key: 't' + t.id, on: t.given_on, at: t.created_at, title: `Cash given to ${t.holder_name ?? ''}`, sub: t.note ?? '', amt: -t.amount, shown: t.amount, tone: 'out' }
      : { key: 't' + t.id, on: t.given_on, at: t.created_at, title: `Cash returned by ${t.holder_name ?? ''}`, sub: t.note ?? '', amt: t.amount, shown: t.amount, tone: 'in' }),
    ...ownEntries.map(entryLine),
  ];
}

/** Newest first, with the balance after each line in a column on the left. */
export function LedgerList({ title, lines, empty }: { title: string; lines: LedgerLine[]; empty: string }) {
  const sorted = [...lines].sort((a, b) => a.on.localeCompare(b.on) || a.at.localeCompare(b.at));
  let run = 0;
  const rows = sorted.map((l) => { run += l.amt; return { ...l, bal: run }; }).reverse();
  if (!rows.length) return <Empty text={empty} />;
  const color = { in: colors.good, out: colors.bad, pending: colors.warn, rejected: colors.textFaint };
  return (
    <Section title={title}>
      {rows.map((l) => (
        <Card key={l.key} onPress={l.entryId ? () => router.push(`/pettycash/${l.entryId}`) : undefined}>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <View style={{ width: 118, paddingRight: 10, borderRightWidth: 1, borderRightColor: colors.border }}>
              <Text style={{ fontSize: 11, color: colors.textMuted, fontWeight: '600', textTransform: 'uppercase' }}>Balance</Text>
              <Text style={{ fontSize: 16, fontWeight: '700', color: l.bal < 0 ? colors.bad : colors.primary }}>{money(l.bal)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text, flex: 1 }} numberOfLines={2}>{l.title}</Text>
                <Text style={{ fontSize: 15, fontWeight: '700', color: color[l.tone], textDecorationLine: l.tone === 'rejected' ? 'line-through' : 'none' }}>
                  {l.tone === 'in' ? '+ ' : l.tone === 'out' ? '− ' : ''}{money(l.shown)}
                </Text>
              </View>
              <Muted>{date(l.on)}{l.sub ? ` · ${l.sub}` : ''}{l.tone === 'pending' ? ' · waiting for approval (not deducted yet)' : l.tone === 'rejected' ? ' · rejected (not deducted)' : ''}</Muted>
            </View>
          </View>
        </Card>
      ))}
    </Section>
  );
}
