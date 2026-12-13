import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Empty, ErrorBox, Field, Loading, Muted, Screen, Section, Toggle } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { money, parseNumber } from '../../lib/format';
import { notify } from '../../lib/notify';
import { getSettings, listHeads, saveHead, saveSettings, type PcHead } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';
import { colors } from '../../theme';

/** Director/CEO/Admin: expense heads with their Tally ledger names, and the low-cash limit. */
export default function Heads() {
  const { perms } = useAuth();
  const { data, error, reload } = useQuery(async () => ({ heads: await listHeads(true), settings: await getSettings() }));
  const [adding, setAdding] = useState(false);
  if (!perms.pcEditHeads) return <Empty text="Only the Director, CEO or Admin can change expense heads." />;
  if (error) return <Screen><ErrorBox message={error} /></Screen>;
  if (!data) return <Loading />;
  return (
    <Screen>
      <Card>
        <Muted>Each expense head goes to one Tally ledger. Ask Accounts for the exact ledger names used in Tally and type them here.</Muted>
      </Card>
      <Section title="Expense heads">
        {data.heads.map((h) => <HeadCard key={h.id} h={h} onSaved={reload} />)}
        {adding ? <HeadCard onSaved={() => { setAdding(false); reload(); }} /> : <Button title="Add a head" kind="secondary" icon="add" onPress={() => setAdding(true)} />}
      </Section>
      {perms.pcOwner && <SettingsCard low={data.settings.low_cash_limit} cash={data.settings.cash_ledger} onSaved={reload} />}
    </Screen>
  );
}

function HeadCard({ h, onSaved }: { h?: PcHead; onSaved: () => void }) {
  const [open, setOpen] = useState(!h);
  const [name, setName] = useState(h?.name ?? '');
  const [ledger, setLedger] = useState(h?.tally_ledger ?? '');
  const [busy, setBusy] = useState(false);
  async function save(active = h?.active ?? true) {
    if (!name.trim() || !ledger.trim()) return notify('Enter the head name and the Tally ledger');
    setBusy(true);
    try { await saveHead({ id: h?.id, name: name.trim(), tally_ledger: ledger.trim(), active, sort: h?.sort }); setOpen(false); onSaved(); }
    catch (e: any) { notify('Could not save', e.message); } finally { setBusy(false); }
  }
  if (!open && h) return (
    <Card onPress={() => setOpen(true)} style={!h.active ? { opacity: 0.5 } : undefined}>
      <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{h.name}{h.active ? '' : ' (hidden)'}</Text>
      <Muted>Tally ledger: {h.tally_ledger}</Muted>
    </Card>
  );
  return (
    <Card>
      <Field label="Expense head (what staff pick)" value={name} onChangeText={setName} placeholder="e.g. Hardware / stores" />
      <Field label="Tally ledger name" value={ledger} onChangeText={setLedger} placeholder="exactly as in Tally" />
      {h && <Toggle label="Show to staff" value={h.active} onChange={(v) => save(v)} />}
      <Button title="Save" onPress={() => save()} busy={busy} />
    </Card>
  );
}

function SettingsCard({ low, cash, onSaved }: { low: number; cash: string; onSaved: () => void }) {
  const [limit, setLimit] = useState(String(low));
  const [ledger, setLedger] = useState(cash);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setLimit(String(low)); setLedger(cash); }, [low, cash]);
  return (
    <Section title="Settings">
      <Card>
        <Field label="Low cash warning below (₹)" value={limit} onChangeText={setLimit} keyboardType="decimal-pad" hint={`Now ${money(low)}. The Petty cash tab turns red when total cash in hand falls below this.`} />
        <Field label="Cash ledger in Tally" value={ledger} onChangeText={setLedger} hint='Credit side of every voucher, usually "Cash"' />
        <View>
          <Button title="Save settings" busy={busy} onPress={async () => {
            const n = parseNumber(limit);
            if (n == null || n < 0) return notify('Enter an amount');
            setBusy(true);
            try { await saveSettings({ low_cash_limit: n, cash_ledger: ledger.trim() || 'Cash' }); onSaved(); notify('Saved'); }
            catch (e: any) { notify('Could not save', e.message); } finally { setBusy(false); }
          }} />
        </View>
      </Card>
    </Section>
  );
}
