import { useEffect, useState } from 'react';
import { Button, Card, Empty, ErrorBox, Field, Loading, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { money, parseNumber } from '../../lib/format';
import { notify } from '../../lib/notify';
import { getSettings, saveSettings } from '../../lib/pettyCash';
import { useQuery } from '../../lib/useQuery';

/** Director/CEO: the low-cash warning limit. */
export default function PcSettings() {
  const { perms } = useAuth();
  const { data, error, reload } = useQuery(getSettings);
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setLimit(String(data.low_cash_limit)); }, [data]);
  if (!perms.pcOwner) return <Empty text="Only the Director or CEO can change this." />;
  if (error) return <Screen><ErrorBox message={error} /></Screen>;
  if (!data) return <Loading />;
  return (
    <Screen>
      <Card>
        <Field label="Warn me when total cash in hand is below (₹)" value={limit} onChangeText={setLimit} keyboardType="decimal-pad"
          hint={`Now ${money(data.low_cash_limit)}. The Petty cash tab turns red below this.`} />
        <Button title="Save" busy={busy} onPress={async () => {
          const n = parseNumber(limit);
          if (n == null || n < 0) return notify('Enter an amount');
          setBusy(true);
          try { await saveSettings({ low_cash_limit: n }); reload(); notify('Saved'); }
          catch (e: any) { notify('Could not save', e.message); } finally { setBusy(false); }
        }} />
      </Card>
    </Screen>
  );
}
