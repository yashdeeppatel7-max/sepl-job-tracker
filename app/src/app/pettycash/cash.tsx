import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, DateField, Chips, Empty, ErrorBox, Field, Loading, Muted, Row, Section } from '../../components/ui';
import { Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { date, money, parseNumber, parseUserDate, todayIso, toUserDate } from '../../lib/format';
import { notify } from '../../lib/notify';
import { type PcMode, addPayee, addTransfer, addWithdrawal, deleteWithdrawal, listPayees, listPeople, listWithdrawals } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors } from '../../theme';

type Kind = 'withdraw' | 'given' | 'returned';

/** Director/CEO: record a withdrawal from the company, or cash given to / returned by a person. */
export default function CashScreen() {
  const params = useLocalSearchParams<{ kind?: Kind; holder?: string; mode?: PcMode }>();
  const mode: PcMode = params.mode === 'online' ? 'online' : 'cash';
  const online = mode === 'online';
  const { perms, session } = useAuth();
  const me = session?.user.id ?? '';
  const [kind, setKind] = useState<Kind>(online && params.kind === 'withdraw' ? 'given' : params.kind ?? 'given');
  const [who, setWho] = useState<string>(params.holder ?? '');
  const [on, setOn] = useState(toUserDate(todayIso()));
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useQuery(async () => {
    const [people, payees, withdrawals] = await Promise.all([listPeople(), listPayees(), listWithdrawals('cash')]);
    // online advances can also go to the Director/CEO themselves; cash comes from their own main cash
    const staff = people.filter((p) => online ? true : p.id !== me && !['director', 'ceo'].includes(p.role ?? ''))
      .sort((a, b) => Number(b.petty_cash || b.role === 'petty_cash') - Number(a.petty_cash || a.role === 'petty_cash'));
    return { people: [...staff.map((p) => ({ id: p.id, name: p.id === me ? 'Me' : p.name })), ...payees.map((p) => ({ id: p.id, name: `${p.name} (no login)` }))], withdrawals };
  }, [me, online]);

  if (!perms.pcOwner) return <Empty text="Only the Director or CEO can record cash given or withdrawn." />;

  async function save() {
    const a = parseNumber(amount);
    const d = parseUserDate(on);
    if (a == null || a <= 0) return notify('Enter the amount');
    if (!d) return notify('Check the date', 'Use the format 31.12.2026');
    if (kind !== 'withdraw' && !who) return notify('Pick the person');
    setBusy(true);
    try {
      if (kind === 'withdraw') await addWithdrawal({ mode, withdrawn_on: d, amount: a, reference: ref.trim() || null, note: note.trim() || null });
      else await addTransfer({ mode, holder_id: who, kind, given_on: d, amount: a, note: note.trim() || null });
      router.back();
    } catch (e: any) { notify('Could not save', e.message); } finally { setBusy(false); }
  }

  const title = online ? (kind === 'given' ? 'Give online advance' : 'Online advance returned') : kind === 'withdraw' ? 'Cash withdrawn' : kind === 'given' ? 'Give cash' : 'Cash returned';
  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      {error && <ErrorBox message={error} />}
      {online && <Card style={{ backgroundColor: colors.infoBg }}><Text style={{ color: colors.info }}>Online advances ledger: kept separate from petty cash.</Text></Card>}
      <Chips<Kind> options={online
        ? [{ value: 'given', label: 'Advance sent online' }, { value: 'returned', label: 'Advance returned' }]
        : [{ value: 'given', label: 'Give cash to someone' }, { value: 'returned', label: 'Cash returned to me' }, { value: 'withdraw', label: 'Withdrawn from company' }]}
        value={kind} onChange={setKind} />
      <Card>
        {kind !== 'withdraw' && (
          !data ? <Loading /> : (
            <>
              <Muted>{kind === 'given' ? 'Give to' : 'Returned by'}</Muted>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {data.people.map((p) => (
                  <Text key={p.id} onPress={() => setWho(p.id)}
                    style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, overflow: 'hidden', fontSize: 14,
                      borderColor: who === p.id ? colors.primary : colors.border, backgroundColor: who === p.id ? colors.primary : colors.surface,
                      color: who === p.id ? '#fff' : colors.text }}>{p.name}</Text>
                ))}
                {!adding && <Text onPress={() => setAdding(true)} style={{ paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: colors.primary, fontWeight: '600' }}>+ Add a name</Text>}
              </View>
              {adding && (
                <>
                  <Field label="Name (person without a login)" value={newName} onChangeText={setNewName} placeholder="e.g. Bhagoji Patil" hint="You will enter this person's expenses yourself." />
                  <Button title="Add name" kind="secondary" onPress={async () => {
                    if (!newName.trim()) return notify('Enter the name');
                    try { const id = await addPayee(newName.trim()); setWho(id); setNewName(''); setAdding(false); reload(); }
                    catch (e: any) { notify('Could not add', e.message); }
                  }} />
                </>
              )}
            </>
          )
        )}
        <DateField label="Date" value={on} onChange={setOn} />
        <Field label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder={kind === 'withdraw' ? 'e.g. 100000' : 'e.g. 15000'} />
        {kind === 'withdraw' && <Field label="Cheque no. / bank (optional)" value={ref} onChangeText={setRef} />}
        <Field label="Note (optional)" value={note} onChangeText={setNote} />
        <Button title="Save" onPress={save} busy={busy} />
      </Card>

      {kind === 'withdraw' && data && (
        <Section title="Past withdrawals">
          {data.withdrawals.length === 0 ? <Empty text="None yet." /> : data.withdrawals.map((w) => (
            <Card key={w.id}>
              <Row label={date(w.withdrawn_on)} value={money(w.amount)} />
              {(w.reference || w.note) && <Muted>{[w.reference, w.note].filter(Boolean).join(' · ')}</Muted>}
              <Text style={{ color: colors.bad, fontSize: 13 }} onPress={async () => {
                if (typeof window !== 'undefined' && !window.confirm(`Delete the withdrawal of ${money(w.amount)} on ${date(w.withdrawn_on)}?`)) return;
                try { await deleteWithdrawal(w.id); reload(); } catch (e: any) { notify('Could not delete', e.message); }
              }}>Delete</Text>
            </Card>
          ))}
        </Section>
      )}
    </Screen>
  );
}
