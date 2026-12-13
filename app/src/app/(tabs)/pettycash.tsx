import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Chips, Empty, ErrorBox, Loading, Muted, Row, Screen, Section } from '../../components/ui';
import { EntryCard } from '../../components/PcEntryCard';
import { useAuth } from '../../lib/auth';
import { date, money } from '../../lib/format';
import { getSettings, listBalances, listEntries, type PcBalance, type PcEntry } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors, space } from '../../theme';

type View_ = 'mine' | 'approve' | 'people' | 'all';

export default function PettyCash() {
  const { perms, session, role } = useAuth();
  const me = session?.user.id ?? '';
  const [tab, setTab] = useState<View_>(perms.pcOwner ? 'approve' : 'mine');
  const { data, error, loading, reload } = useQuery(async () => {
    const [balances, settings, mine, pending, recent] = await Promise.all([
      listBalances(), getSettings(),
      listEntries({ holder: me, limit: 100 }),
      perms.pcSeeAll ? listEntries({ status: 'pending' }) : Promise.resolve([] as PcEntry[]),
      perms.pcBooks ? listEntries({ limit: 150 }) : Promise.resolve([] as PcEntry[]),
    ]);
    return { balances, settings, mine, pending, recent };
  }, [role, me]);

  if (!perms.pettyCash) return <Empty text="You don't have petty cash access. Ask the Director." />;
  if (!data) return <Screen>{error ? <ErrorBox message={error} /> : <Loading />}</Screen>;

  const myBal = data.balances.find((b) => b.holder_id === me);
  const total = data.balances.reduce((s, b) => s + b.balance, 0);
  const low = total < data.settings.low_cash_limit;
  const givenOut = data.balances.filter((b) => !b.is_pool).reduce((s, b) => s + b.given - b.returned, 0);

  const tabs: { value: View_; label: string }[] = [
    ...(perms.pcSeeAll ? [{ value: 'approve' as const, label: `To approve (${data.pending.length})` }] : []),
    ...(perms.pcBooks ? [{ value: 'people' as const, label: 'Balances' }] : []),
    { value: 'mine', label: 'My entries' },
    ...(perms.pcBooks ? [{ value: 'all' as const, label: 'All entries' }] : []),
  ];

  return (
    <Screen refreshing={loading} onRefresh={reload}>
      {error && <ErrorBox message={error} />}

      {perms.pcBooks ? (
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
      ) : (
        <Card>
          <Muted>Cash with you</Muted>
          <Text style={{ fontSize: 28, fontWeight: '700', color: (myBal?.balance ?? 0) < 0 ? colors.bad : colors.text }}>{money(myBal?.balance ?? 0)}</Text>
          {!!myBal?.pending && <Muted>{money(myBal.pending)} waiting for approval (after approval: {money(myBal.balance - myBal.pending)})</Muted>}
          <Muted>Received {money((myBal?.given ?? 0) - (myBal?.returned ?? 0))} · Approved spends {money(myBal?.spent ?? 0)}</Muted>
        </Card>
      )}

      <Button title="Add expense" icon="add-circle-outline" onPress={() => router.push('/pettycash/entry')} />
      {perms.pcOwner && (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Button title="Give cash" kind="secondary" icon="cash-outline" onPress={() => router.push('/pettycash/cash?kind=given')} /></View>
          <View style={{ flex: 1 }}><Button title="Withdrawal" kind="secondary" icon="business-outline" onPress={() => router.push('/pettycash/cash?kind=withdraw')} /></View>
        </View>
      )}
      {perms.pcBooks && <Button title="For Accounts: bills & Excel" kind="secondary" icon="document-text-outline" onPress={() => router.push('/pettycash/books')} />}

      {tabs.length > 1 && <Chips<View_> options={tabs} value={tab} onChange={setTab} />}

      {tab === 'approve' && perms.pcSeeAll && (
        <Section title="Waiting for approval">
          {data.pending.length === 0 ? <Empty text="Nothing to approve." /> :
            data.pending.map((e) => <EntryCard key={e.id} e={e} showName approve={perms.pcOwner} onDone={reload} />)}
        </Section>
      )}

      {tab === 'people' && perms.pcBooks && (
        <Section title="Cash with each person">
          {data.balances.map((b) => <BalanceCard key={b.holder_id} b={b} />)}
          <Muted>Only approved expenses reduce a balance. Tap a person to see their cash and expenses.</Muted>
        </Section>
      )}

      {tab === 'mine' && (
        <Section title="My entries">
          {data.mine.length === 0 ? <Empty text="No expenses yet. Tap Add expense." /> :
            data.mine.map((e) => <EntryCard key={e.id} e={e} />)}
        </Section>
      )}

      {tab === 'all' && perms.pcBooks && (
        <Section title={perms.pcSeeAll ? 'Latest entries' : 'Latest approved entries'}>
          {data.recent.length === 0 ? <Empty text="No entries yet." /> :
            data.recent.map((e) => <EntryCard key={e.id} e={e} showName />)}
        </Section>
      )}

      {perms.pcOwner && <Button title="Low cash warning" kind="secondary" icon="settings-outline" onPress={() => router.push('/pettycash/settings')} />}
    </Screen>
  );
}

function BalanceCard({ b }: { b: PcBalance }) {
  return (
    <Card onPress={() => router.push(`/pettycash/person?id=${b.holder_id}`)}>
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
