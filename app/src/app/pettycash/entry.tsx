import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { Button, Card, Chips, ErrorBox, Field, Loading, Muted, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { parseNumber, parseUserDate, todayIso, toUserDate } from '../../lib/format';
import { notify } from '../../lib/notify';
import { billUrl, createEntry, getEntry, listHeads, listPeople, pickPhoto, updateEntry, uploadBill } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors } from '../../theme';

/** Add or edit an expense. ?id= edits; the Director/CEO may also add for someone else (?holder=). */
export default function EntryForm() {
  const { id, holder } = useLocalSearchParams<{ id?: string; holder?: string }>();
  const { perms, session } = useAuth();
  const me = session?.user.id ?? '';
  const { data, error } = useQuery(async () => {
    const [heads, entry, people] = await Promise.all([
      listHeads(), id ? getEntry(id) : Promise.resolve(null),
      perms.pcOwner && !id ? listPeople() : Promise.resolve([]),
    ]);
    return { heads, entry, people };
  }, [id]);

  const [who, setWho] = useState<string>(holder || me);
  const [on, setOn] = useState(toUserDate(todayIso()));
  const [amount, setAmount] = useState('');
  const [paidTo, setPaidTo] = useState('');
  const [head, setHead] = useState<string>('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [billPath, setBillPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!data || loaded) return;
    const e = data.entry;
    if (e) {
      setWho(e.holder_id); setOn(toUserDate(e.spent_on)); setAmount(String(e.amount)); setPaidTo(e.paid_to);
      setHead(e.head_id ?? ''); setNote(e.note ?? ''); setBillPath(e.bill_path);
      if (e.bill_path) billUrl(e.bill_path).then(setPreview);
    }
    setLoaded(true);
  }, [data, loaded]);

  async function choosePhoto() {
    const b = await pickPhoto();
    if (!b) return;
    setPhoto(b);
    if (Platform.OS === 'web') setPreview(URL.createObjectURL(b));
  }

  async function save() {
    const a = parseNumber(amount);
    const d = parseUserDate(on);
    if (a == null || a <= 0) return notify('Enter the amount');
    if (!d) return notify('Check the date', 'Use the format 31.12.2026');
    if (!paidTo.trim()) return notify('Enter who you paid', 'For example the shop name or the person');
    if (!head) return notify('Pick an expense head');
    setBusy(true);
    try {
      let path = billPath;
      if (photo) path = await uploadBill(who, photo);
      const fields = { spent_on: d, amount: a, paid_to: paidTo.trim(), head_id: head, note: note.trim() || null, bill_path: path };
      if (id) await updateEntry(id, fields);
      else await createEntry({ ...fields, holder_id: who });
      if (!id && !perms.pcOwner) notify('Saved', 'Sent to the Director for approval.');
      router.back();
    } catch (e: any) { notify('Could not save', e.message); } finally { setBusy(false); }
  }

  if (error) return <Screen><ErrorBox message={error} /></Screen>;
  if (!data) return <Loading />;
  const e = data.entry;
  if (id && !e) return <Screen><ErrorBox message="Entry not found." /></Screen>;
  const locked = !!e && (e.posted || (e.status === 'approved' && !perms.pcOwner));

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit expense' : 'Add expense' }} />
      {locked && <ErrorBox message={e!.posted ? 'Posted in Tally: this entry is locked.' : 'Approved entries can only be changed by the Director.'} />}
      {e?.status === 'rejected' && <Card style={{ backgroundColor: colors.warnBg }}><Text style={{ color: colors.warn }}>Rejected{e.reject_reason ? `: ${e.reject_reason}` : ''}. Fix it and save to send it again.</Text></Card>}
      <Card>
        {perms.pcOwner && !id && data.people.length > 0 && (
          <>
            <Muted>Spent by</Muted>
            <Chips options={data.people.filter((p) => p.id === me || p.petty_cash || p.role === 'petty_cash').map((p) => ({ value: p.id, label: p.id === me ? 'Me' : p.name }))} value={who} onChange={setWho} />
          </>
        )}
        <Field label="Date" value={on} onChangeText={setOn} placeholder="31.12.2026" editable={!locked} />
        <Field label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="e.g. 1250" editable={!locked} />
        <Field label="Paid to" value={paidTo} onChangeText={setPaidTo} placeholder="Shop or person name" editable={!locked} />
        <Muted>Expense head</Muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {data.heads.map((h) => (
            <Text key={h.id} onPress={locked ? undefined : () => setHead(h.id)}
              style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, overflow: 'hidden',
                borderColor: head === h.id ? colors.primary : colors.border, backgroundColor: head === h.id ? colors.primary : colors.surface,
                color: head === h.id ? '#fff' : colors.text, fontSize: 14 }}>{h.name}</Text>
          ))}
        </View>
        <Field label="Note (what was bought / why)" value={note} onChangeText={setNote} multiline editable={!locked} />
        <Muted>Bill photo (optional)</Muted>
        {preview && <Image source={{ uri: preview }} style={{ width: '100%', height: 240, borderRadius: 8, backgroundColor: colors.chip }} resizeMode="contain" />}
        {!locked && <Button title={preview ? 'Change photo' : 'Take / choose photo'} kind="secondary" icon="camera-outline" onPress={choosePhoto} />}
        {!locked && <Button title={id ? 'Save changes' : 'Save expense'} onPress={save} busy={busy} />}
      </Card>
    </Screen>
  );
}
