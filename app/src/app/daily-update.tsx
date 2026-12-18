import { useMemo, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { Button, Card, ErrorBox, Loading, Muted, Screen } from '../components/ui';
import { dailyUpdateText, getDailyUpdate, whatsappLink } from '../lib/dailyUpdate';
import { useQuery } from '../lib/useQuery';
import { colors } from '../theme';

/** Today's update for the team's WhatsApp group: work moved, despatches, RFD and ongoing POs. No money. */
export default function DailyUpdateScreen() {
  const q = useQuery(getDailyUpdate, []);
  const text = useMemo(() => (q.data ? dailyUpdateText(q.data) : ''), [q.data]);
  const [copied, setCopied] = useState(false);

  if (q.loading && !q.data) return <Loading />;
  if (q.error) return <Screen><ErrorBox message={q.error} /></Screen>;

  const share = () => {
    const url = whatsappLink(text);
    if (Platform.OS === 'web') globalThis.location.href = url; // same tab: works best from the home-screen app on iPhone
    else Linking.openURL(url);
  };
  const copy = async () => {
    try { await globalThis.navigator?.clipboard?.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
  };

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload}>
      <Card>
        <Muted>Tap the green button, pick your team group in WhatsApp and press send. There are no rupee values in this message.</Muted>
        <View style={{ marginTop: 12, gap: 8 }}>
          <Button title="Share to WhatsApp" icon="logo-whatsapp" color="#1DA851" onPress={share} />
          {Platform.OS === 'web' && <Button title={copied ? 'Copied' : 'Copy text'} icon={copied ? 'checkmark' : 'copy-outline'} kind="secondary" onPress={copy} />}
        </View>
      </Card>
      <Card style={{ backgroundColor: '#E7FFDB' }}>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: 6 }}>Message preview</Text>
        <Text selectable style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>{text}</Text>
      </Card>
    </Screen>
  );
}
