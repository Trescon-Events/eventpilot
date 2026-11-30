import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickSuggestions } from './identify'

const sp = [{ id: 's1', name: 'Farah Elbahrawy' }, { id: 's2', name: 'Jason Moo' }]
test('pickSuggestions: exact names only, unknown and bad confidence become low', () => {
  const r = pickSuggestions(['Voice A', 'Voice B', 'Voice C'], sp, [
    { voice: 'Voice A', speaker: 'farah elbahrawy', confidence: 'high', reason: 'moderator' },
    { voice: 'voice b', speaker: 'Jason Moo', confidence: 'sure' },
    { voice: 'Voice C', speaker: 'Someone Else', confidence: 'high' },
  ])
  assert.deepEqual(r.map(s => [s.voice_id, s.suggested_speaker_id, s.confidence]), [['Voice A', 's1', 'high'], ['Voice B', 's2', 'low'], ['Voice C', null, 'low']])
})
test('pickSuggestions: one speaker claimed by two voices — the more confident keeps it, a tie clears both', () => {
  const a = pickSuggestions(['Voice A', 'Voice B'], sp, [{ voice: 'Voice A', speaker: 'Jason Moo', confidence: 'high' }, { voice: 'Voice B', speaker: 'Jason Moo', confidence: 'medium' }])
  assert.deepEqual(a.map(s => s.suggested_speaker_id), ['s2', null])
  const t = pickSuggestions(['Voice A', 'Voice B'], sp, [{ voice: 'Voice A', speaker: 'Jason Moo', confidence: 'medium' }, { voice: 'Voice B', speaker: 'Jason Moo', confidence: 'medium' }])
  assert.deepEqual(t.map(s => s.suggested_speaker_id), [null, null])
})
