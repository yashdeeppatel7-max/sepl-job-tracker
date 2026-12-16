import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { EntryCard } from '../../components/PcEntryCard';
import { holderLines, LedgerList } from '../../components/PcLedger';
import { Button, Card, Empty, ErrorBox, Loading, Muted, Row, Screen, Section } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { date, money } from '../../lib/format';
import { notify } from '../../lib/notify';
import { deleteTransfer, listBalances, listEntries, listTransfers, PC_MODE_LABEL, type PcMode } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors, space } from '../../theme';

/** One person's petty cash: cash received, expenses, balance. */
export default function Person() {
  const { id, mode: m } = useLocalSearchParams<{ id: string; mode?: PcMode }>();
  const mode: PcMode = m === 'online' ? 'online' : 'cash';
  const online = mode === 'online';
  const { perms } = useAuth();
  const { data, error, loading, reload } = useQuery(async () => {
    const [balances, transfers, entries] = await Promise.all([listBalances(mode), listTransfers(id, mode), listEntries({ holder: id, mode })]);
    return { bal: balances.find((b) => b.holder_id === id), transfers, entries };
  }, [id, mode]);
  if (error) return <Screen><ErrorBox message={error} /></Screen>;
  if (!data) return <Loading />;
  const b = data.bal;

  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <Stack.Screen options={{ title: `${b?.name ?? 'Person'} · ${PC_MODE_LABEL[mode]}` }} />
      {b && (
        <Card>
          <Muted>{b.is_pool ? 'Main cash (Director/CEO)' : online ? 'Online advance with this person' : 'Cash with this person'}</Muted>
          <Text style={{ fontSize: 28, fontWeight: '700', color: b.balance < 0 ? colors.bad : colors.text }}>{money(b.balance)}</Text>
          {b.is_pool && <Row label="Withdrawn from company" value={money(b.withdrawn)} />}
          {!b.is_pool && <Row label={online ? 'Advance received' : 'Cash received'} value={money(b.given)} />}
          {!b.is_pool && !!b.returned && <Row label="Returned" value={money(b.returned)} />}
          <Row label="Approved expenses" value={money(b.spent)} />
          {!!b.pending && <Row label="Waiting for approval" value={money(b.pending)} />}
        </Card>
      )}
      {perms.pcOwner && b && !b.is_pool && (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Button title={online ? 'Give advance' : 'Give cash'} icon="cash-outline" onPress={() => router.push(`/pettycash/cash?kind=given&holder=${id}&mode=${mode}`)} /></View>
          <View style={{ flex: 1 }}><Button title="Returned" kind="secondary" onPress={() => router.push(`/pettycash/cash?kind=returned&holder=${id}&mode=${mode}`)} /></View>
        </View>
      )}
      {b?.is_pool ? (
        <Section title="Expenses">
          {data.entries.length === 0 ? <Empty text="No expenses yet." /> :
            data.entries.map((e) => <EntryCard key={e.id} e={e} approve={perms.pcOwner} onDone={reload} />)}
        </Section>
      ) : (
        <>
          <LedgerList title={online ? 'Online advance: in and out' : 'Cash: in and out'} lines={holderLines(data.transfers, data.entries, online)} empty="Nothing yet." />
          {perms.pcOwner && data.entries.some((e) => e.status === 'pending') && (
            <Section title="Waiting for your approval">
              {data.entries.filter((e) => e.status === 'pending').map((e) => <EntryCard key={e.id} e={e} approve onDone={reload} />)}
            </Section>
          )}
          {perms.pcOwner && data.transfers.length > 0 && (
            <Section title={online ? 'Advances (tap Delete to remove a wrong one)' : 'Cash given (tap Delete to remove a wrong one)'}>
              {data.transfers.map((t) => (
                <Card key={t.id}>
                  <Row label={`${date(t.given_on)} · ${t.kind === 'given' ? 'Given' : 'Returned'}`} value={money(t.amount)} />
                  <Text style={{ color: colors.bad, fontSize: 13 }} onPress={async () => {
                    if (typeof window !== 'undefined' && !window.confirm(`Delete this ${money(t.amount)} entry?`)) return;
                    try { await deleteTransfer(t.id); reload(); } catch (e: any) { notify('Could not delete', e.message); }
                  }}>Delete</Text>
                </Card>
              ))}
            </Section>
          )}
        </>
      )}
    </Screen>
  );
}
