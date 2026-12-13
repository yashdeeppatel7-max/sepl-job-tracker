import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Chips, Empty, ErrorBox, Field, Loading, Muted, Row, Section } from '../../components/ui';
import { Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { date, money, parseNumber, parseUserDate, todayIso, toUserDate } from '../../lib/format';
import { notify } from '../../lib/notify';
import { addTransfer, addWithdrawal, deleteWithdrawal, listPeople, listWithdrawals } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors } from '../../theme';

type Kind = 'withdraw' | 'given' | 'returned';

/** Director/CEO: record a withdrawal from the company, or cash given to / returned by a person. */
export default function CashScreen() {
  const params = useLocalSearchParams<{ kind?: Kind; holder?: string }>();
  const { perms, session } = useAuth();
  const me = session?.user.id ?? '';
  const [kind, setKind] = useState<Kind>(params.kind ?? 'given');
  const [who, setWho] = useState<string>(params.holder ?? '');
  const [on, setOn] = useState(toUserDate(todayIso()));
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useQuery(async () => {
    const [people, withdrawals] = await Promise.all([listPeople(), listWithdrawals()]);
    return { people: people.filter((p) => p.id !== me && !['director', 'ceo'].includes(p.role ?? '')), withdrawals };
  }, [me]);

  if (!perms.pcOwner) return <Empty text="Only the Director or CEO can record cash given or withdrawn." />;

  async function save() {
    const a = parseNumber(amount);
    const d = parseUserDate(on);
    if (a == null || a <= 0) return notify('Enter the amount');
    if (!d) return notify('Check the date', 'Use the format 31.12.2026');
    if (kind !== 'withdraw' && !who) return notify('Pick the person');
    setBusy(true);
    try {
      if (kind === 'withdraw') await addWithdrawal({ withdrawn_on: d, amount: a, reference: ref.trim() || null, note: note.trim() || null });
      else await addTransfer({ holder_id: who, kind, given_on: d, amount: a, note: note.trim() || null });
      router.back();
    } catch (e: any) { notify('Could not save', e.message); } finally { setBusy(false); }
  }

  const title = kind === 'withdraw' ? 'Cash withdrawn' : kind === 'given' ? 'Give cash' : 'Cash returned';
  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      {error && <ErrorBox message={error} />}
      <Chips<Kind> options={[{ value: 'given', label: 'Give cash to someone' }, { value: 'returned', label: 'Cash returned to me' }, { value: 'withdraw', label: 'Withdrawn from company' }]}
        value={kind} onChange={setKind} />
      <Card>
        {kind !== 'withdraw' && (
          !data ? <Loading /> : data.people.length === 0 ? <Muted>No staff yet. Add them in More → Users & roles (role "Petty cash only", or switch on "Handles petty cash").</Muted> : (
            <>
              <Muted>{kind === 'given' ? 'Give to' : 'Returned by'}</Muted>
              <Chips options={[...data.people].sort((a, b) => Number(b.petty_cash || b.role === 'petty_cash') - Number(a.petty_cash || a.role === 'petty_cash')).map((p) => ({ value: p.id, label: p.name }))} value={who} onChange={setWho} />
            </>
          )
        )}
        <Field label="Date" value={on} onChangeText={setOn} placeholder="31.12.2026" />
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
