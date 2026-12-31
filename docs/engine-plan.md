# How the sound engine works

## In short

- The whole engine, sequencer included, runs in one **AudioWorklet**: a program on the browser's sound thread. The page only sends it settings and notes. If the page is busy, or frozen, the music keeps perfect time.
- Time is **counted in samples**, 48,000 of them a second. No timer is involved, so steps cannot drift or arrive early or late.
- It is written in plain **TypeScript**. WebAssembly was measured and is about 10% faster for our kind of work, which is not worth a second language and compiler yet.

## What was measured

In Chromium, on the build machine. A block is 128 samples, and at 48 kHz it must be ready within 2.67 ms.

| What | Result |
| --- | --- |
| Benchmark, 48 simple stereo voices, TypeScript | 0.054 ms per block |
| The same in WebAssembly, with and without SIMD | 0.048 to 0.053 ms |
| Message from page to engine and back | 0.1 to 0.2 ms, 99% under 0.7 ms |
| The real engine: 6 tracks, 48 voices, filters, drives, 2 effects | about 18% of one processor core |
| Page frozen for half a second while a pattern plays | no missing block, every step on time |

An iPad has to be measured by hand. `?debug=true` shows the load and the delay to the speaker.

## What decides how snappy it feels

1. A key press goes to the engine at once and starts in the next block, under 3 ms later.
2. The browser and the sound hardware add their own delay, which a page can ask to be small (`latencyHint: 'interactive'`) but cannot set. Bluetooth headphones add 100 ms or more; nothing in a page can fix that.
3. The lights are delayed on purpose by the same amount, so that you see a step when you hear it.

## Architecture

```
page (src/ui)            settings, notes, start and stop
  |
bridge (src/sound)       sends only what changed; reports what is heard now
  |  messages
engine (src/engine)      runs on the sound thread
  sequencer > 6 tracks of 8 voices > mixer > limiter > speakers
                 |  send 1, send 2     ^
                 +--> FX 1, FX 2 ------+
```

One voice is: synth or drum > drive > filter > loudness. Drive can also sit after the filter, where the whole track shares it. Everything is stereo from the first oscillator on.

The page owns all settings. The engine keeps a flat list of numbers per track (`parameters.ts`), so a knob, a step's parameter lock and later an LFO all move the same thing in the same way.

## Milestone 1, in three slices

1. **Playable engine (this one).** Three synths, 16 synthesized drums, filters, drives, envelopes, delay, reverb, and the sequencer with swing, repeats, chance, conditions and parameter locks.
2. **Tape.** Done. Recording on all six tracks, playback with varispeed, WAV download, and MIDI in. See below.
3. **Running it anywhere.** Docker and Compose with HTTPS, `changie`, and the rest of the README.

## Risks

| Risk | What we do about it |
| --- | --- |
| iPad may be too slow for 48 voices | Measure on the real device first. Then fewer voices, or move the busiest parts to WebAssembly |
| Safari has a history of crackles and of silent AudioWorklets | Use the device's own sample rate, start sound on the first tap, and check on the iPad |
| The silent switch of an iPhone or iPad mutes web pages | Ask for a "playback" audio session (iOS 16.4 and later) |
| Six long stereo tapes do not fit in memory | 16-bit pages, silent pages cost nothing, at most 6 minutes and 400 MB. Saving to disk comes with projects |
| JavaScript cleans up memory when it wants | The engine creates no objects while playing. What the browser itself leaves behind is cleaned up in about 0.07 ms, roughly once a second. A test watches this |

## Later engines

Mutable Instruments' Plaits is open source. All 111 files of its sound code carry the MIT licence, so we may use them if we keep the notices. One test program in the same folder is GPL and must stay out. Its helper library, `stmlib`, lives elsewhere and still has to be checked. That code is C++, so it would come in as WebAssembly, next to the engines here.

## Sources

- [Audio Worklet design patterns, Chrome](https://developer.chrome.com/blog/audio-worklet-design-pattern)
- [A tale of two clocks: why page timers are not good enough](https://web.dev/articles/audio-scheduling)
- [Web Audio 1.1, W3C](https://www.w3.org/TR/webaudio-1.1/)
- [Audio session type, MDN](https://developer.mozilla.org/docs/Web/API/AudioSession/type)
- [Silent AudioWorklet on iOS, Apple forum](https://developer.apple.com/forums/thread/768347)
- [Crackles in Safari, WebKit bug 221334](https://bugs.webkit.org/show_bug.cgi?id=221334)
- [Plaits source and licence](https://pichenette.readthedocs.io/en/latest/modules/plaits/open_source/)

## How the tape works

- **What is recorded:** the track's own sound, after its filter and drive but before its fader, pan and
  sends. You can still mix it afterwards.
- **Layers, not overwriting.** Each pass over the loop is a new take that plays along with the earlier ones.
  Nothing writes into an old recording, so undo only has to leave a take out. A pass in which nothing
  sounded is thrown away.
- **Tape and pattern on one track.** Where a track has tape under the head, its pattern rests. Otherwise
  a recorded pattern would play twice from the second round on. Notes you play by hand always sound.
- **Speed:** the head moves faster or slower through the samples, so pitch follows, as on a real tape. The
  song's tempo counts too. Slow playback draws a curve through four samples; fast playback averages the
  samples it passes, or high notes would come back as false low ones.
- **No clicks:** when the head jumps, the old sound fades out within 1.5 ms *under* the new one, which starts at full
  strength. The first drum of a loop keeps its punch.
- **Memory:** 16-bit stereo, 0.19 MB a second for each track at 48 kHz. The page makes empty tape ahead of time and
  hands it to the audio thread. The limit is 6 minutes, and 400 MB with all layers.
- **Files:** a second engine in a worker plays the song again as fast as it can, so the file sounds like what you
  hear. For a loop it keeps the second round, whose start already holds the echoes of its end.

Recordings are lost when the page closes; the page asks first. Projects (later) will save them.
- **Pieces:** Lift, Copy and Drop never touch the sound. A clip says which part of which take plays where, and
  "shift" says how far it was moved. So a piece costs nothing, and can be dropped as often as you like.
- **Tracks that go their own way** have their own place on the tape. With a loop of its own, a track sets out in
  step with the head and then runs on by itself, also when the loop of the tape goes round. Backwards without a
  loop, it is the mirror image of the tape's loop. In a file of one loop such a track may not end where it began.
- **Jumps while playing** are sent as a distance, not as a place. The page knows the head only roughly; the engine
  adds the distance to the sample.

## Sends

A synth track sends what comes out of its filter and drive. On a drum track each of the 16 sounds has two sends of
its own, taken after its filter (and its drive, unless that is set to come after the filter). All sends follow the fader, pan and mute. What a drum track has on
tape is one recording of all drums together, so it goes by the sends of the track.

## Saving

Sounds and the open pattern go to `localStorage` at once, also while the page closes. The other patterns go to
IndexedDB, one record each, because 128 full patterns are several MB. Until such a record has arrived, the pattern
stays in `localStorage` too, so closing the page at a bad moment loses nothing.

## Patterns

- **The engine changes patterns, not the page.** The page sends the next pattern ahead of time. The engine
  swaps the steps when the longest track reaches its end, on the exact sample, however busy the page is.
- **Every change has a number.** Steps the page sent for the old pattern, just before the change, arrive too
  late and are left out.
- **A new pattern starts at its own first step**, and its rounds (1:2 and the like) count from there.

## Drums

- **Kicks and toms** share one machine with different settings: a tone that falls in pitch, plus a short stick sound. The whole drum fades first and is squashed afterwards, so it starts thick and ends clean. Kicks start almost four times above their pitch and drop within 40 ms, which is the punch. Toms start 1.6 times above it, glide a little slower, and have a second skin tone and more stick noise.
- **The cowbell** is two square waves at 540 and 800 Hz through a band-pass filter, the well-known recipe of the classic drum machine cowbell. Its brightness and fade were set by estimate. "Clang" is the first version, kept as a second sound on the same pad.
- **Metal drums** (hats, cymbal, ride, cowbell, clang) are square waves whose heights do not fit together. Inharmonicity moves them: down to heights that do fit (roots, fifths and octaves; one note for the cowbell), up to 2.6 times as far apart in pitch. The hiss steps back away from the middle, or it would cover the change. At 50% every drum sounds as before. These drums have no Punch: it did nothing on them, except on the cowbell, where the first knock now stays at its middle setting.
- **Hats choke each other**: a new hit on either hat fades out whatever the pair was playing in 8 ms.
