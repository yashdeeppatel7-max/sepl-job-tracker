import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Chips, Empty, ErrorBox, Loading, Muted, Row, Screen, Section } from '../../components/ui';
import { EntryCard } from '../../components/PcEntryCard';
import { holderLines, LedgerList, poolLines } from '../../components/PcLedger';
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
      // owner + cash: every cash hand-out (main cash ledger); everyone else: what they received
      perms.pcOwner && mode === 'cash' ? listTransfers(undefined, 'cash') : listTransfers(me, mode),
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

      {online ? (
        <Card>
          <Muted>Your online advance balance</Muted>
          <Text style={{ fontSize: 28, fontWeight: '700', color: (myBal?.balance ?? 0) < 0 ? colors.bad : colors.text }}>{money(myBal?.balance ?? 0)}</Text>
          <Muted>Advance received {money((myBal?.given ?? 0) - (myBal?.returned ?? 0))} − your approved expenses {money(myBal?.spent ?? 0)}</Muted>
          {!!myBal?.pending && <Muted>{money(myBal.pending)} waiting for approval</Muted>}
          {perms.pcSeeAll && <Muted>Everyone's online advances are under Balances.</Muted>}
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

      {tab === 'mine' && (perms.pcOwner && !online
        ? <LedgerList title="My cash: in and out" lines={poolLines(data.withdrawals, data.transfers, data.mine)} empty="Nothing yet. Record a withdrawal to start." />
        : <LedgerList title={online ? 'My online advance: in and out' : 'My cash: in and out'} lines={holderLines(data.transfers, data.mine, online)}
            empty={online ? 'No online advance yet.' : 'No cash or expenses yet.'} />)}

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
