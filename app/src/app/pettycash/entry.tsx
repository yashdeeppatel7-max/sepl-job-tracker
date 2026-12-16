import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { Button, Card, DateField, Chips, ErrorBox, Field, Loading, Muted, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { parseNumber, parseUserDate, todayIso, toUserDate } from '../../lib/format';
import { notify } from '../../lib/notify';
import { type PcMode, billUrl, createEntry, getEntry, listPayees, listPeople, pickPhoto, updateEntry, uploadBill } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors } from '../../theme';

/** Add or edit an expense. ?id= edits; the Director/CEO may also add for someone else (?holder=). */
export default function EntryForm() {
  const { id, holder, mode: m } = useLocalSearchParams<{ id?: string; holder?: string; mode?: PcMode }>();
  const { perms, session } = useAuth();
  const me = session?.user.id ?? '';
  const { data, error } = useQuery(async () => {
    const [entry, people] = await Promise.all([
      id ? getEntry(id) : Promise.resolve(null),
      perms.pcOwner && !id ? Promise.all([listPeople(), listPayees()]) : Promise.resolve(null),
    ]);
    const list = people ? [
      ...people[0].filter((p) => p.id === me || p.petty_cash || p.role === 'petty_cash').map((p) => ({ value: p.id, label: p.id === me ? 'Me' : p.name })),
      ...people[1].map((p) => ({ value: p.id, label: p.name })),
    ] : [];
    return { entry, people: list };
  }, [id]);

  const [who, setWho] = useState<string>(holder || me);
  const [mode, setMode] = useState<PcMode>(m === 'online' ? 'online' : 'cash');
  const [on, setOn] = useState(toUserDate(todayIso()));
  const [amount, setAmount] = useState('');
  const [paidTo, setPaidTo] = useState('');
  const [billNo, setBillNo] = useState('');
  const [desc, setDesc] = useState('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [billPath, setBillPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!data || loaded) return;
    const e = data.entry;
    if (e) {
      setWho(e.holder_id); setMode(e.mode ?? 'cash'); setOn(toUserDate(e.spent_on)); setAmount(String(e.amount)); setPaidTo(e.paid_to);
      setBillNo(e.bill_no ?? ''); setDesc(e.description ?? ''); setBillPath(e.bill_path);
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
    if (!paidTo.trim()) return notify('Enter who you paid', 'The company / shop name, or the person');
    if (!desc.trim()) return notify('Enter a description', 'What was bought or paid for');
    setBusy(true);
    try {
      let path = billPath;
      if (photo) path = await uploadBill(who, photo);
      const fields = { mode, spent_on: d, amount: a, paid_to: paidTo.trim(), bill_no: billNo.trim() || null, description: desc.trim(), bill_path: path };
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
            <Muted>Paid by</Muted>
            <Chips options={data.people} value={who} onChange={setWho} />
          </>
        )}
        <Muted>Paid from</Muted>
        <Chips<PcMode> options={[{ value: 'cash', label: 'Petty cash' }, { value: 'online', label: 'Online advance' }]} value={mode} onChange={locked ? () => {} : setMode} />
        <Field label="Bill no. (leave blank if no bill)" value={billNo} onChangeText={setBillNo} placeholder="e.g. 4471" autoCapitalize="characters" editable={!locked} />
        <DateField label="Bill date" value={on} onChange={setOn} editable={!locked} />
        <Field label="Paid to (company / person)" value={paidTo} onChangeText={setPaidTo} placeholder="e.g. Shree Hardware" editable={!locked} />
        <Field label="Description (what for)" value={desc} onChangeText={setDesc} placeholder="e.g. Bolts, nuts, cutting wheel" multiline editable={!locked} />
        <Field label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="e.g. 1250" editable={!locked} />
        <Muted>Bill photo (optional)</Muted>
        {preview && <Image source={{ uri: preview }} style={{ width: '100%', height: 240, borderRadius: 8, backgroundColor: colors.chip }} resizeMode="contain" />}
        {!locked && <Button title={preview ? 'Change photo' : 'Take / choose photo'} kind="secondary" icon="camera-outline" onPress={choosePhoto} />}
        {!locked && <Button title={id ? 'Save changes' : 'Save expense'} onPress={save} busy={busy} />}
      </Card>
    </Screen>
  );
}
