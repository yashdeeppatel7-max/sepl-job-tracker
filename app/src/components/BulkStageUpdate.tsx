import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chips, Field, Muted } from './ui';
import { addStageEvent, isCancelStage, REJECT_STAGE, type LineItem, type Stage } from '../lib/api';
import { parseUserDate, todayIso, toUserDate } from '../lib/format';
import { notify } from '../lib/notify';
import { colors } from '../theme';

type Status = 'in_progress' | 'done' | 'skipped';
type Mode = 'in_house' | 'job_work';

/** One stage update saved on several items of the same PO at once. */
export function BulkStageUpdate({ items, stages, tpiRequired, mayUpdate, onDone, onCancel }: {
  items: LineItem[];
  stages: Stage[];
  tpiRequired: boolean;
  mayUpdate: (s: Stage) => boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [stageCode, setStageCode] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('done');
  const [mode, setMode] = useState<Mode>('in_house');
  const [vendor, setVendor] = useState('');
  const [on, setOn] = useState(toUserDate(todayIso()));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Rejection and cancelling stay on the single-item screen (they need a reason per item).
  const anyRect = items.some((i) => i.needs_rectification);
  const choices = useMemo(() => stages.filter((s) =>
    !isCancelStage(s.code) && s.code !== REJECT_STAGE && mayUpdate(s) &&
    (s.optional_for == null || (s.optional_for === 'tpi' && tpiRequired) || (s.optional_for === 'rectification' && anyRect))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [stages, tpiRequired, anyRect]);
  const stage = stages.find((s) => s.code === stageCode);

  async function save() {
    if (!stageCode || items.length === 0) return;
    const d = parseUserDate(on);
    if (!d) return notify('Check the date', 'Use the format 31.12.2026');
    if (mode === 'job_work' && !vendor.trim()) return notify('Vendor needed', 'Enter the job-work vendor name.');
    setBusy(true);
    const failed: string[] = [];
    for (const it of items) {
      try {
        await addStageEvent({ line_item_id: it.id, stage_code: stageCode, status, mode: stage?.owner === 'production' ? mode : 'in_house', vendor_name: vendor, note, happened_on: d });
      } catch (e: any) {
        failed.push(`Item ${it.line_no}: ${e.message}`);
      }
    }
    setBusy(false);
    if (failed.length) notify(`${items.length - failed.length} of ${items.length} items updated`, failed.join('\n'));
    onDone();
  }

  return (
    <Card style={{ borderColor: colors.primary, borderWidth: 2 }}>
      <Text style={styles.head}>Update {items.length} selected item{items.length === 1 ? '' : 's'}</Text>
      <Muted>Items {items.map((i) => i.line_no).join(', ') || '–'}</Muted>
      <Muted>Stage</Muted>
      <View style={styles.stageGrid}>
        {choices.map((s) => {
          const active = s.code === stageCode;
          return (
            <Pressable key={s.code} onPress={() => setStageCode(s.code)} style={[styles.stageBtn, active && styles.stageBtnActive]}>
              <Text style={[styles.stageBtnText, active && { color: '#fff' }]}>{s.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Muted>Status</Muted>
      <Chips<Status> value={status} onChange={setStatus} options={[
        { value: 'in_progress', label: stageCode === 'despatched' ? 'Part despatched' : 'Started' },
        { value: 'done', label: stageCode === 'despatched' ? 'Fully despatched' : 'Done' },
        { value: 'skipped', label: 'Not needed' },
      ]} />
      {stage?.owner === 'production' && (
        <>
          <Muted>Where</Muted>
          <Chips<Mode> value={mode} onChange={setMode} options={[
            { value: 'in_house', label: 'In-house' }, { value: 'job_work', label: 'Job work (outside)' },
          ]} />
          {mode === 'job_work' && <Field label="Vendor" value={vendor} onChangeText={setVendor} placeholder="Job-work vendor name" />}
        </>
      )}
      <Field label="Date" value={on} onChangeText={setOn} placeholder="31.12.2026" />
      <Field label="Note (same note on every item)" value={note} onChangeText={setNote} multiline />
      <Button title={items.length ? `Save for ${items.length} item${items.length === 1 ? '' : 's'}` : 'Tick items above first'} onPress={save} busy={busy} disabled={!stageCode || items.length === 0} icon="checkmark" />
      <Button title="Cancel" kind="secondary" onPress={onCancel} />
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { fontSize: 16, fontWeight: '700', color: colors.text },
  stageGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  stageBtn: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  stageBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  stageBtnText: { fontSize: 13, color: colors.text },
});
