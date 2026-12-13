import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { EntryCard } from '../../components/PcEntryCard';
import { Button, Card, Empty, ErrorBox, Loading, Muted, Row, Screen, Section } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { date, money } from '../../lib/format';
import { notify } from '../../lib/notify';
import { deleteTransfer, listBalances, listEntries, listHeads, listTransfers } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors, space } from '../../theme';

/** One person's petty cash: cash received, expenses, balance. */
export default function Person() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { perms } = useAuth();
  const { data, error, loading, reload } = useQuery(async () => {
    const [balances, transfers, entries, heads] = await Promise.all([listBalances(), listTransfers(id), listEntries({ holder: id }), listHeads(true)]);
    return { bal: balances.find((b) => b.holder_id === id), transfers, entries, heads };
  }, [id]);
  if (error) return <Screen><ErrorBox message={error} /></Screen>;
  if (!data) return <Loading />;
  const b = data.bal;
  const headName = (h: string | null) => data.heads.find((x) => x.id === h)?.name ?? 'No head';

  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <Stack.Screen options={{ title: b?.name ?? 'Person' }} />
      {b && (
        <Card>
          <Muted>{b.is_pool ? 'Main cash (Director/CEO)' : 'Cash with this person'}</Muted>
          <Text style={{ fontSize: 28, fontWeight: '700', color: b.balance < 0 ? colors.bad : colors.text }}>{money(b.balance)}</Text>
          {b.is_pool && <Row label="Withdrawn from company" value={money(b.withdrawn)} />}
          {!b.is_pool && <Row label="Cash received" value={money(b.given)} />}
          {!b.is_pool && !!b.returned && <Row label="Returned" value={money(b.returned)} />}
          <Row label="Approved expenses" value={money(b.spent)} />
          {!!b.pending && <Row label="Waiting for approval" value={money(b.pending)} />}
        </Card>
      )}
      {perms.pcOwner && b && !b.is_pool && (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Button title="Give cash" icon="cash-outline" onPress={() => router.push(`/pettycash/cash?kind=given&holder=${id}`)} /></View>
          <View style={{ flex: 1 }}><Button title="Cash returned" kind="secondary" onPress={() => router.push(`/pettycash/cash?kind=returned&holder=${id}`)} /></View>
        </View>
      )}
      {!b?.is_pool && (
        <Section title="Cash received">
          {data.transfers.length === 0 ? <Empty text="No cash given yet." /> : data.transfers.map((t) => (
            <Card key={t.id}>
              <Row label={`${date(t.given_on)} · ${t.kind === 'given' ? 'Given' : 'Returned'}`} value={(t.kind === 'given' ? '+ ' : '− ') + money(t.amount)} />
              {t.note ? <Muted>{t.note}</Muted> : null}
              {perms.pcOwner && (
                <Text style={{ color: colors.bad, fontSize: 13 }} onPress={async () => {
                  if (typeof window !== 'undefined' && !window.confirm(`Delete this ${money(t.amount)} entry?`)) return;
                  try { await deleteTransfer(t.id); reload(); } catch (e: any) { notify('Could not delete', e.message); }
                }}>Delete</Text>
              )}
            </Card>
          ))}
        </Section>
      )}
      <Section title="Expenses">
        {data.entries.length === 0 ? <Empty text="No expenses yet." /> :
          data.entries.map((e) => <EntryCard key={e.id} e={e} head={headName(e.head_id)} approve={perms.pcOwner} onDone={reload} />)}
      </Section>
    </Screen>
  );
}
