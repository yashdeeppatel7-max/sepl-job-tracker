import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Chips, Empty, ErrorBox, Loading, Muted, Row, Screen, Section } from '../../components/ui';
import { EntryCard } from '../../components/PcEntryCard';
import { useAuth } from '../../lib/auth';
import { date, money } from '../../lib/format';
import { getSettings, listBalances, listEntries, listTransfers, listWithdrawals, PC_MODE_LABEL, type PcBalance, type PcEntry, type PcMode, type PcTransfer, type PcWithdrawal } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors, space } from '../../theme';

type View_ = 'mine' | 'approve' | 'people' | 'all';

export default function PettyCash() {
  const { perms, session, role } = useAuth();
  const me = session?.user.id ?? '';
  const [tab, setTab] = useState<View_>(perms.pcOwner ? 'approve' : 'mine');
  const [mode, setModeState] = useState<PcMode>(() => { try { return globalThis.localStorage?.getItem('pcMode') === 'online' ? 'online' : 'cash'; } catch { return 'cash'; } });
  const setMode = (m: PcMode) => { setModeState(m); try { globalThis.localStorage?.setItem('pcMode', m); } catch { /* ignore */ } };
  const online = mode === 'online';
  const { data, error, loading, reload } = useQuery(async () => {
    const [balances, settings, mine, allPending, recent, transfers, withdrawals] = await Promise.all([
      listBalances(mode), getSettings(),
      listEntries({ mode, holder: me, limit: 200 }),
      perms.pcSeeAll ? listEntries({ status: 'pending' }) : Promise.resolve([] as PcEntry[]),
      perms.pcSeeAll ? listEntries({ mode, limit: 150 }) : Promise.resolve([] as PcEntry[]),
      perms.pcOwner ? listTransfers(undefined, mode) : Promise.resolve([] as PcTransfer[]),
      perms.pcOwner && mode === 'cash' ? listWithdrawals('cash') : Promise.resolve([] as PcWithdrawal[]),
    ]);
    const pendingIn = (m: PcMode) => allPending.filter((e) => (e.mode ?? 'cash') === m).length;
    return { balances, settings, mine, pending: allPending.filter((e) => (e.mode ?? 'cash') === mode), pendingCash: pendingIn('cash'), pendingOnline: pendingIn('online'), recent, transfers, withdrawals };
  }, [role, me, mode]);

  if (!perms.pettyCash) return <Empty text="You don't have petty cash access. Ask the Director." />;
  if (!data) return <Screen>{error ? <ErrorBox message={error} /> : <Loading />}</Screen>;

  const myBal = data.balances.find((b) => b.holder_id === me);
  const total = data.balances.reduce((s, b) => s + b.balance, 0);
  const low = !online && total < data.settings.low_cash_limit;
  const givenOut = data.balances.filter((b) => !b.is_pool).reduce((s, b) => s + b.given - b.returned, 0);

  const tabs: { value: View_; label: string }[] = [
    ...(perms.pcSeeAll ? [{ value: 'approve' as const, label: `To approve (${data.pending.length})` }] : []),
    ...(perms.pcSeeAll ? [{ value: 'people' as const, label: 'Balances' }] : []),
    { value: 'mine', label: 'My entries' },
    ...(perms.pcSeeAll ? [{ value: 'all' as const, label: 'All entries' }] : []),
  ];

  return (
    <Screen refreshing={loading} onRefresh={reload}>
      {error && <ErrorBox message={error} />}

      {/* two separate ledgers, never added together */}
      <Chips<PcMode> options={[
        { value: 'cash', label: `${PC_MODE_LABEL.cash}${data.pendingCash ? ` (${data.pendingCash} to approve)` : ''}` },
        { value: 'online', label: `${PC_MODE_LABEL.online}${data.pendingOnline ? ` (${data.pendingOnline} to approve)` : ''}` },
      ]} value={mode} onChange={setMode} />

      {perms.pcSeeAll && online ? (
        <Card>
          <Muted>Online advances with staff (not yet spent)</Muted>
          <Text style={{ fontSize: 28, fontWeight: '700', color: total < 0 ? colors.bad : colors.text }}>{money(total)}</Text>
          <Muted>Advances sent {money(givenOut)} − approved expenses {money(data.balances.reduce((s, b) => s + b.spent, 0))}</Muted>
        </Card>
      ) : perms.pcSeeAll ? (
        <Card style={low ? { backgroundColor: colors.badBg, borderColor: colors.bad } : undefined}>
          {myBal ? (
            <>
              <Muted>{myBal.is_pool ? 'Cash with you (main cash)' : 'Cash with you'}</Muted>
              <Text style={{ fontSize: 28, fontWeight: '700', color: myBal.balance < 0 ? colors.bad : colors.text }}>{money(myBal.balance)}</Text>
              {myBal.is_pool && <Muted>Withdrawn {money(myBal.withdrawn)} − given to staff {money(givenOut)} − your expenses {money(myBal.spent)}</Muted>}
            </>
          ) : null}
          <Row label="Cash with staff" value={money(total - (myBal?.balance ?? 0))} />
          <Row label="Total petty cash in hand (you + staff)" value={money(total)} />
          {low && <Text style={{ color: colors.bad, fontWeight: '600' }}>Low cash: total is below {money(data.settings.low_cash_limit)}. Time to withdraw again.</Text>}
          {myBal?.pending ? <Muted>{money(myBal.pending)} of your expenses waiting for approval</Muted> : null}
        </Card>
      ) : !myBal && perms.pcBooks ? null : (
        <Card>
          <Muted>{online ? 'Online advance with you' : 'Cash with you'}</Muted>
          <Text style={{ fontSize: 28, fontWeight: '700', color: (myBal?.balance ?? 0) < 0 ? colors.bad : colors.text }}>{money(myBal?.balance ?? 0)}</Text>
          {!!myBal?.pending && <Muted>{money(myBal.pending)} waiting for approval (after approval: {money(myBal.balance - myBal.pending)})</Muted>}
          <Muted>Received {money((myBal?.given ?? 0) - (myBal?.returned ?? 0))} · Approved spends {money(myBal?.spent ?? 0)}</Muted>
        </Card>
      )}

      <Button title={online ? 'Add online expense' : 'Add expense'} icon="add-circle-outline" onPress={() => router.push(`/pettycash/entry?mode=${mode}`)} />
      {perms.pcOwner && (online ? (
        <Button title="Give online advance" kind="secondary" icon="phone-portrait-outline" onPress={() => router.push('/pettycash/cash?kind=given&mode=online')} />
      ) : (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Button title="Give cash" kind="secondary" icon="cash-outline" onPress={() => router.push('/pettycash/cash?kind=given&mode=cash')} /></View>
          <View style={{ flex: 1 }}><Button title="Withdrawal" kind="secondary" icon="business-outline" onPress={() => router.push('/pettycash/cash?kind=withdraw&mode=cash')} /></View>
        </View>
      ))}
      {perms.pcBooks && <Button title="For Accounts: bills & Excel" kind="secondary" icon="document-text-outline" onPress={() => router.push('/pettycash/books')} />}

      {tabs.length > 1 && <Chips<View_> options={tabs} value={tab} onChange={setTab} />}

      {tab === 'approve' && perms.pcSeeAll && (
        <Section title="Waiting for approval">
          {data.pending.length === 0 ? <Empty text="Nothing to approve." /> :
            data.pending.map((e) => <EntryCard key={e.id} e={e} showName approve={perms.pcOwner} onDone={reload} />)}
        </Section>
      )}

      {tab === 'people' && perms.pcSeeAll && (
        <Section title="Cash with each person">
          {data.balances.map((b) => <BalanceCard key={b.holder_id} b={b} mode={mode} />)}
          <Muted>Only approved expenses reduce a balance. Tap a person to see their cash and expenses.</Muted>
        </Section>
      )}

      {tab === 'mine' && perms.pcOwner && <OwnerLedger d={data} me={me} online={online} />}

      {tab === 'mine' && !perms.pcOwner && (
        <Section title="My entries">
          {data.mine.length === 0 ? <Empty text="No expenses yet. Tap Add expense." /> :
            data.mine.map((e) => <EntryCard key={e.id} e={e} />)}
        </Section>
      )}

      {tab === 'all' && perms.pcSeeAll && (
        <Section title="Latest entries">
          {data.recent.length === 0 ? <Empty text="No entries yet." /> :
            data.recent.map((e) => <EntryCard key={e.id} e={e} showName />)}
        </Section>
      )}

      {perms.pcOwner && <Button title="Low cash warning" kind="secondary" icon="settings-outline" onPress={() => router.push('/pettycash/settings')} />}
    </Screen>
  );
}

function BalanceCard({ b, mode }: { b: PcBalance; mode: PcMode }) {
  return (
    <Card onPress={() => router.push(`/pettycash/person?id=${b.holder_id}&mode=${mode}`)}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text, flex: 1 }}>{b.name}{b.is_pool ? ' (main cash)' : ''}</Text>
        <Text style={{ fontSize: 16, fontWeight: '700', color: b.balance < 0 ? colors.bad : colors.text }}>{money(b.balance)}</Text>
      </View>
      <Muted>
        {b.is_pool && b.withdrawn ? `Withdrawn ${money(b.withdrawn)} · ` : ''}
        {b.given ? `Given ${money(b.given)} · ` : ''}{b.returned ? `Returned ${money(b.returned)} · ` : ''}Spent {money(b.spent)}
        {b.pending ? ` · ${money(b.pending)} to approve` : ''}
      </Muted>
      {b.last_entry && <Muted>Last expense {date(b.last_entry)}</Muted>}
    </Card>
  );
}

/** Director/CEO: own cash as one list: withdrawals in, cash given out / returned, own expenses, with the balance after each. */
function OwnerLedger({ d, me, online }: { d: { mine: PcEntry[]; transfers: PcTransfer[]; withdrawals: PcWithdrawal[] }; me: string; online: boolean }) {
  type Line = { key: string; on: string; at: string; title: string; sub: string; amt: number; entry?: PcEntry; tone?: 'in' | 'out' | 'pending' };
  const lines: Line[] = [
    ...d.withdrawals.map((w) => ({ key: 'w' + w.id, on: w.withdrawn_on, at: w.created_at, title: 'Withdrawn from company', sub: [w.reference, w.note].filter(Boolean).join(' · '), amt: w.amount, tone: 'in' as const })),
    ...d.transfers.map((t) => t.kind === 'given'
      ? { key: 't' + t.id, on: t.given_on, at: t.created_at, title: `${online ? 'Online advance to' : 'Cash given to'} ${t.holder_name ?? ''}`, sub: t.note ?? '', amt: -t.amount, tone: 'out' as const }
      : { key: 't' + t.id, on: t.given_on, at: t.created_at, title: `${online ? 'Advance returned by' : 'Cash returned by'} ${t.holder_name ?? ''}`, sub: t.note ?? '', amt: t.amount, tone: 'in' as const }),
    ...d.mine.filter((e) => e.holder_id === me && e.status !== 'rejected').map((e) => ({
      key: 'e' + e.id, on: e.spent_on, at: e.created_at, title: e.paid_to || 'Expense', sub: [e.bill_no ? `Bill ${e.bill_no}` : '', e.description].filter(Boolean).join(' · '),
      amt: e.status === 'approved' && !online ? -e.amount : 0, entry: e, tone: e.status === 'approved' ? 'out' as const : 'pending' as const })),
  ].sort((a, b) => a.on.localeCompare(b.on) || a.at.localeCompare(b.at));
  let run = 0;
  const withBal = lines.map((l) => { run += l.amt; return { ...l, bal: run }; }).reverse();
  if (!withBal.length) return <Empty text={online ? 'No online advances yet.' : 'Nothing yet. Record a withdrawal to start.'} />;
  return (
    <Section title={online ? 'Online advances sent (total so far)' : 'My cash: in and out'}>
      {withBal.map((l) => (
        <Card key={l.key} onPress={l.entry ? () => router.push(`/pettycash/${l.entry!.id}`) : undefined}>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            {/* balance after this line, on the left */}
            <View style={{ width: 118, paddingRight: 10, borderRightWidth: 1, borderRightColor: colors.border }}>
              <Text style={{ fontSize: 11, color: colors.textMuted, fontWeight: '600', textTransform: 'uppercase' }}>{online ? 'Total sent' : 'Balance'}</Text>
              <Text style={{ fontSize: 16, fontWeight: '700', color: !online && l.bal < 0 ? colors.bad : colors.primary }}>{money(online ? -l.bal : l.bal)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text, flex: 1 }} numberOfLines={2}>{l.title}</Text>
                <Text style={{ fontSize: 15, fontWeight: '700', color: l.tone === 'in' ? colors.good : l.tone === 'pending' ? colors.warn : colors.bad }}>
                  {l.tone === 'pending' ? money(l.entry!.amount) : l.entry ? '− ' + money(l.entry.amount) : (l.amt >= 0 ? '+ ' : '− ') + money(Math.abs(l.amt))}
                </Text>
              </View>
              <Muted>{date(l.on)}{l.sub ? ` · ${l.sub}` : ''}{l.tone === 'pending' ? ' · waiting for approval' : ''}</Muted>
            </View>
          </View>
        </Card>
      ))}
    </Section>
  );
}
