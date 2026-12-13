import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { EntryCard } from '../../components/PcEntryCard';
import { Button, Card, Chips, Empty, ErrorBox, Loading, Muted, Row, Screen, Section } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { date, money } from '../../lib/format';
import { notify } from '../../lib/notify';
import { exportForTally, getSettings, listEntries, listHeads, listWithdrawals, setPosted, type PcEntry } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors } from '../../theme';

const NOT_POSTED = 'not-posted';
const ALL = 'all';

const dayBefore = (iso: string) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

/** Accounts: approved entries, totals by Tally ledger per withdrawal, Excel export, mark posted. */
export default function Books() {
  const { perms } = useAuth();
  const [pick, setPick] = useState<string>(NOT_POSTED);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, error, loading, reload } = useQuery(async () => {
    const [entries, heads, withdrawals, settings] = await Promise.all([listEntries({ status: 'approved' }), listHeads(true), listWithdrawals(), getSettings()]);
    return { entries, heads, withdrawals, settings };
  });

  // Each withdrawal starts a period that runs until the day before the next one.
  const periods = useMemo(() => {
    const ws = [...(data?.withdrawals ?? [])].sort((a, b) => a.withdrawn_on.localeCompare(b.withdrawn_on));
    return ws.map((w, i) => ({ id: w.id, from: w.withdrawn_on, to: ws[i + 1] ? dayBefore(ws[i + 1].withdrawn_on) : null, amount: w.amount })).reverse();
  }, [data?.withdrawals]);

  if (!perms.pcBooks) return <Empty text="Only Accounts, the Director, CEO or Admin can see this." />;
  if (error) return <Screen><ErrorBox message={error} /></Screen>;
  if (!data) return <Loading />;

  const period = periods.find((p) => p.id === pick);
  const shown: PcEntry[] = data.entries.filter((e) =>
    pick === NOT_POSTED ? !e.posted : pick === ALL ? true : period ? e.spent_on >= period.from && (!period.to || e.spent_on <= period.to) : true);
  const ledgerOf = (id: string | null) => data.heads.find((h) => h.id === id)?.tally_ledger ?? 'Miscellaneous Expenses';
  const headName = (id: string | null) => data.heads.find((h) => h.id === id)?.name ?? 'No head';
  const byLedger = new Map<string, number>();
  shown.forEach((e) => byLedger.set(ledgerOf(e.head_id), (byLedger.get(ledgerOf(e.head_id)) ?? 0) + e.amount));
  const total = shown.reduce((s, e) => s + e.amount, 0);
  const unposted = shown.filter((e) => !e.posted);
  const title = pick === NOT_POSTED ? 'not posted' : pick === ALL ? 'all' : period ? `${period.from}${period.to ? ' to ' + period.to : ' onwards'}` : '';

  const options = [
    { value: NOT_POSTED, label: `Not posted yet (${data.entries.filter((e) => !e.posted).length})` },
    ...periods.map((p) => ({ value: p.id, label: `Withdrawal ${date(p.from)}` })),
    { value: ALL, label: 'All approved' },
  ];

  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <Chips options={options} value={pick} onChange={setPick} />
      {period && (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text }}>Withdrawal of {money(period.amount)} on {date(period.from)}</Text>
          <Muted>Expenses dated {date(period.from)} {period.to ? `to ${date(period.to)}` : 'onwards'}</Muted>
          <Row label="Approved expenses in this period" value={money(total)} />
          <Row label="Withdrawal minus expenses" value={money(period.amount - total)} />
        </Card>
      )}
      <Section title="Totals by Tally ledger">
        <Card>
          {byLedger.size === 0 ? <Muted>No approved entries here.</Muted> :
            [...byLedger.entries()].sort((a, b) => b[1] - a[1]).map(([l, v]) => <Row key={l} label={l} value={money(v)} />)}
          <View style={{ borderTopWidth: 1, borderTopColor: colors.border, marginTop: 4, paddingTop: 4 }}>
            <Row label={`Total (${shown.length} entries)`} value={money(total)} />
          </View>
          <Muted>Credit ledger: {data.settings.cash_ledger}</Muted>
        </Card>
      </Section>
      <Button title="Download Excel for Tally" icon="download-outline" disabled={!shown.length} busy={busy === 'x'} onPress={async () => {
        setBusy('x');
        try { await exportForTally(shown, data.heads, data.settings.cash_ledger, title); } catch (e: any) { notify('Could not export', e.message); } finally { setBusy(null); }
      }} />
      {unposted.length > 0 && (
        <Button title={`Mark these ${unposted.length} as posted in Tally`} kind="secondary" icon="checkmark-done-outline" busy={busy === 'p'} onPress={async () => {
          if (typeof window !== 'undefined' && !window.confirm(`Mark ${unposted.length} entries (${money(unposted.reduce((s, e) => s + e.amount, 0))}) as posted in Tally? They will be locked.`)) return;
          setBusy('p');
          try { await setPosted(unposted.map((e) => e.id), true); reload(); } catch (e: any) { notify('Could not save', e.message); } finally { setBusy(null); }
        }} />
      )}
      <Section title="Entries">
        {shown.length === 0 ? <Empty text="Nothing here." /> : shown.map((e) => <EntryCard key={e.id} e={e} head={headName(e.head_id)} showName />)}
      </Section>
    </Screen>
  );
}
