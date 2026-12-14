import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { SpeechVoice } from '../services/obumSpeechWeb';

type Props = {
  load: (signal: AbortSignal) => Promise<SpeechVoice[]>;
  selected?: SpeechVoice;
  disabled: boolean;
  onSelect: (voice?: SpeechVoice) => void;
};

export function VoicePicker({ load, selected, disabled, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<SpeechVoice[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!open || voices) return;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(() => controller.abort(), 12000);
    setFailed(false);
    load(controller.signal).then(
      result => { if (active) setVoices(result); },
      () => { if (active) setFailed(true); },
    ).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [open, voices, load, attempt]);

  const choose = (voice?: SpeechVoice) => {
    if (disabled) return;
    setOpen(false);
    onSelect(voice);
  };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="Choose speaking voice"
        disabled={disabled} onPress={() => setOpen(true)} style={[s.trigger, disabled && s.dim]}>
        <Ionicons name="people-outline" size={18} color="#14213A" />
        <Text style={s.label}>{selected?.name ?? 'Voices'}</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={s.backdrop}>
          <View style={s.panel} accessibilityViewIsModal>
            <View style={s.row}>
              <Text accessibilityRole="header" style={s.title}>Speaking voice</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close voice picker"
                onPress={() => setOpen(false)} style={s.close}>
                <Ionicons name="close" size={22} color="#14213A" />
              </Pressable>
            </View>
            <Text style={s.hint}>Choose a voice to hear the latest reply.</Text>
            <ScrollView contentContainerStyle={s.grid}>
              {voices?.map(voice => {
                const active = selected?.id === voice.id;
                return (
                  <Pressable key={voice.id} accessibilityRole="button" accessibilityLabel={voice.name}
                    accessibilityState={{ selected: active }} disabled={disabled}
                    onPress={() => choose(voice)} style={[s.option, active && s.active]}>
                    {voice.portrait ? <Image source={{ uri: voice.portrait }} style={s.image} /> : null}
                    <Text style={s.name}>{voice.name}</Text>
                    {active ? <Ionicons name="checkmark" size={16} color="#4846BD" /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
            {!voices && (failed ? (
              <Pressable accessibilityRole="button" onPress={() => retry(n => n + 1)} style={s.auto}>
                <Text accessibilityLiveRegion="polite" style={s.name}>Voices unavailable · Retry</Text>
              </Pressable>
            ) : <ActivityIndicator accessibilityLabel="Loading voices" />)}
            <Pressable accessibilityRole="button" accessibilityState={{ selected: !selected }}
              disabled={disabled} onPress={() => choose()} style={s.auto}>
              <Text style={s.label}>Use character’s voice</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  trigger: { flexDirection: 'row', gap: 5, alignItems: 'center', paddingHorizontal: 6, minHeight: 34 },
  dim: { opacity: 0.45 },
  label: { fontSize: 13, fontWeight: '600', color: '#28375A' },
  backdrop: { flex: 1, backgroundColor: 'rgba(14,22,47,0.42)', justifyContent: 'center', alignItems: 'center', padding: 12 },
  panel: { backgroundColor: '#FAFBFF', borderRadius: 24, padding: 16, width: '100%', maxWidth: 430, maxHeight: '96%' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: '#14213A', fontSize: 20, fontWeight: '700' },
  close: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  hint: { color: '#485778', marginBottom: 14, fontSize: 13 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  option: { width: '49%', minHeight: 56, flexDirection: 'row', alignItems: 'center', padding: 7, gap: 6,
    borderRadius: 15, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E0E5F4' },
  active: { backgroundColor: '#EBEBFF', borderColor: '#6A68D9' },
  image: { height: 34, width: 34, borderRadius: 17 },
  name: { color: '#14213A', fontSize: 14, fontWeight: '600', flexShrink: 1 },
  auto: { alignItems: 'center', justifyContent: 'center', minHeight: 44, marginTop: 6 },
});
