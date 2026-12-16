import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Muted, Pill } from './ui';
import { date, money } from '../lib/format';
import { notify } from '../lib/notify';
import { pcStatusText, pcStatusTone, updateEntry, type PcEntry } from '../lib/pettyCash';
import { colors, space } from '../theme';

export function EntryCard({ e, showName, approve, onDone }: { e: PcEntry; showName?: boolean; approve?: boolean; onDone?: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  async function decide(status: 'approved' | 'rejected') {
    let reason: string | null = null;
    if (status === 'rejected') {
      reason = typeof window !== 'undefined' ? window.prompt('Reason for rejecting (optional)') : null;
      if (reason === null && typeof window !== 'undefined') return; // cancelled
    }
    setBusy(status);
    try { await updateEntry(e.id, { status, reject_reason: reason || null }); onDone?.(); }
    catch (err: any) { notify('Could not save', err.message); } finally { setBusy(null); }
  }
  return (
    <Card onPress={() => router.push(`/pettycash/${e.id}`)}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text, flex: 1 }} numberOfLines={1}>{e.paid_to || '–'}</Text>
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{money(e.amount)}</Text>
      </View>
      <Muted>{date(e.spent_on)}{e.bill_no ? ` · Bill ${e.bill_no}` : ' · No bill no.'}{showName && e.holder_name ? ` · Paid by ${e.holder_name}` : ''}{e.bill_path ? ' · 📎' : ''}</Muted>
      {e.description ? <Muted>{e.description}</Muted> : null}
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
        <Pill label={pcStatusText(e)} tone={pcStatusTone(e)} />
        {e.mode === 'online' && <Pill label="Online" tone="info" />}
        {e.status === 'rejected' && e.reject_reason ? <Muted style={{ color: colors.bad, flex: 1 }}>{e.reject_reason}</Muted> : null}
      </View>
      {approve && e.status === 'pending' && (
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: 4 }}>
          <View style={{ flex: 1 }}><Button title="Approve" icon="checkmark" onPress={() => decide('approved')} busy={busy === 'approved'} /></View>
          <View style={{ flex: 1 }}><Button title="Reject" kind="secondary" icon="close" onPress={() => decide('rejected')} busy={busy === 'rejected'} /></View>
        </View>
      )}
    </Card>
  );
}
