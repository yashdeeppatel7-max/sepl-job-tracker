import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Linking, Pressable, Text } from 'react-native';
import { Button, Card, ErrorBox, Field, Loading, Muted, Pill, Row, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { date, dateTime, money } from '../../lib/format';
import { notify } from '../../lib/notify';
import { billUrl, deleteEntry, getEntry, listHeads, pcStatusText, pcStatusTone, updateEntry } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors } from '../../theme';

export default function EntryDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { perms, session } = useAuth();
  const { data, error, reload } = useQuery(async () => {
    const [entry, heads] = await Promise.all([getEntry(id), listHeads(true)]);
    return { entry, heads };
  }, [id]);
  const [photo, setPhoto] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { if (data?.entry?.bill_path) billUrl(data.entry.bill_path).then(setPhoto); }, [data?.entry?.bill_path]);

  if (error) return <Screen><ErrorBox message={error} /></Screen>;
  if (!data) return <Loading />;
  const e = data.entry;
  if (!e) return <Screen><ErrorBox message="Entry not found (or you can't see it)." /></Screen>;
  const head = data.heads.find((h) => h.id === e.head_id);
  const mine = e.holder_id === session?.user.id;
  const canEdit = !e.posted && (perms.pcOwner || (mine && e.status !== 'approved'));
  const canDelete = canEdit;

  async function run(key: string, fn: () => Promise<unknown>, back = false) {
    setBusy(key);
    try { await fn(); if (back) router.back(); else reload(); } catch (err: any) { notify('Could not save', err.message); } finally { setBusy(null); }
  }

  return (
    <Screen>
      <Card>
        <Text style={{ fontSize: 26, fontWeight: '700', color: colors.text }}>{money(e.amount)}</Text>
        <Pill label={pcStatusText(e)} tone={pcStatusTone(e)} />
        <Row label="Date" value={date(e.spent_on)} />
        <Row label="Paid to" value={e.paid_to || '–'} />
        <Row label="Expense head" value={head?.name ?? '–'} />
        {perms.pcBooks && <Row label="Tally ledger" value={head?.tally_ledger ?? '–'} />}
        <Row label="Spent by" value={e.holder_name ?? '–'} />
        {e.note ? <Row label="Note" value={e.note} /> : null}
        <Row label="Entered" value={dateTime(e.created_at)} />
        {e.decided_at && <Row label={e.status === 'rejected' ? 'Rejected by' : 'Approved by'} value={`${e.decided_by_name ?? ''}, ${dateTime(e.decided_at)}`} />}
        {e.status === 'rejected' && e.reject_reason ? <Row label="Reason" value={e.reject_reason} /> : null}
        {e.posted && <Row label="Posted in Tally" value={`${e.posted_by_name ?? ''}, ${dateTime(e.posted_at)}`} />}
      </Card>

      {e.bill_path && (
        <Card>
          <Muted>Bill photo (tap to open full size)</Muted>
          {photo ? <Pressable onPress={() => Linking.openURL(photo)}><Image source={{ uri: photo }} style={{ width: '100%', height: 360, borderRadius: 8 }} resizeMode="contain" /></Pressable> : <Loading />}
        </Card>
      )}

      {perms.pcOwner && !e.posted && e.status !== 'approved' && (
        <Card>
          <Button title="Approve" icon="checkmark" onPress={() => run('a', () => updateEntry(e.id, { status: 'approved' }))} busy={busy === 'a'} />
          {e.status === 'pending' && (
            <>
              <Field label="Reason for rejecting (optional)" value={reason} onChangeText={setReason} />
              <Button title="Reject" kind="secondary" icon="close" onPress={() => run('r', () => updateEntry(e.id, { status: 'rejected', reject_reason: reason.trim() || null }))} busy={busy === 'r'} />
            </>
          )}
        </Card>
      )}
      {perms.pcOwner && !e.posted && e.status === 'approved' && (
        <Button title="Undo approval" kind="secondary" onPress={() => run('u', () => updateEntry(e.id, { status: 'pending' }))} busy={busy === 'u'} />
      )}
      {perms.pcBooks && e.status === 'approved' && (
        <Button title={e.posted ? 'Mark as NOT posted in Tally' : 'Mark as posted in Tally'} kind="secondary"
          onPress={() => run('p', () => updateEntry(e.id, { posted: !e.posted }))} busy={busy === 'p'} />
      )}
      {canEdit && <Button title="Edit" kind="secondary" icon="create-outline" onPress={() => router.push(`/pettycash/entry?id=${e.id}`)} />}
      {canDelete && (
        <Button title="Delete" kind="danger" icon="trash-outline" busy={busy === 'd'}
          onPress={() => { if (typeof window === 'undefined' || window.confirm('Delete this expense?')) run('d', () => deleteEntry(e.id), true); }} />
      )}
    </Screen>
  );
}
