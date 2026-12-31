# humdrum

A groovebox in the browser: six tracks, a step sequencer, synths and drums. Everything runs on your own device, and nothing is sent anywhere.

## Run

You need Node 22.18 or later and Make.

```bash
make dev
```

Then open http://localhost:4860 (`make dev PORT=5000` picks another port). Browsers allow sound after the first tap or key press. Add `?debug=true` to see processor load and delay. `make help` lists the other commands.

## On an iPad, or any other device in your home

Browsers only allow sound on a secure page. `localhost` counts as one; for other devices, Docker serves humdrum over HTTPS:

```bash
make up
```

It prints two addresses. Open the `http` one first on each new device: it hands out a certificate and explains how to trust it. After that, use the `https` one. `make down` stops it, `make logs` shows what it says.

If a device cannot find your computer by name, use its IP address: `make up HUMDRUM_HOST=192.168.1.20`. Everyone on your network can open the page; what they make stays in their own browser.

## Let others in

`make dev` only answers to this computer. To let others reach it, listen on every address:

```bash
make dev BIND=0.0.0.0
```

Over plain `http`, other devices see the page but hear nothing: browsers only allow sound on a secure page. So this is for a server that already has something in front of it that adds HTTPS. In your own network, use `make up` instead.

Without HTTPS there are two ways round it, each set up on the computer that opens the page:

- In Chrome and its relatives, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add the address, such as `http://192.168.1.20:4860`, and restart the browser.
- Make a tunnel, then open http://localhost:4860. The browser trusts `localhost`:

```bash
ssh -L 4860:localhost:4860 you@server
```

On the internet, with a name that points to your server and ports 80 and 443 open:

```bash
make public HUMDRUM_HOST=humdrum.example.com
```

This gets a real certificate for that name and renews it. There are no accounts or passwords: anyone with the address can use it, and what they make stays in their own browser. Use this and not `make dev` for a public site, as `make dev` also serves the readable source and is meant for working on humdrum. Docker listens on every address already; `BIND=127.0.0.1` limits it to this computer.

## Steps

Tap a step to switch it on or off, or hold it and turn a knob to change that knob for one step. To make a note longer, drag its right-hand end; hold Shift for in-between lengths. By touch, hold the step first, then drag the handle.

To put a chord in the steps, play it and then click an empty step. Drag on over the next steps to make it that long. While you hold the keys, a step that is already on changes to what you hold.

Click a step with the right mouse button (Ctrl and a click on a Mac) to transpose it, from a semitone to two octaves, up or down. A chord moves as a whole.

Double-click a step to type its length in 16ths: 1 is a 16th, 4 is a beat. For a chord you can choose one note and change only that. A note can last up to 128 steps, also past the end of the pattern, and other notes sound on top of it. The same note starts afresh. Knob locks last until the next step that has something on it. Recorded notes are as long as you held the key.

**Lanes** (Shift \) opens the lanes below the steps, and hides them again. Each lane holds one setting:

- **Velocity**, **Repeat** (1 to 8 hits, spread over the step or over a longer note), **Chance** (how often the step plays), **Length**, **Note**, **Plays** (only on some rounds of the loop, 1:2 is every other one), and the knob you touched last.
- Drag up or down in a lane to change a step, and on sideways to copy the value along. Tap to pick from a list or type a number.
- Scroll with a mouse wheel or touchpad over a step in the **Repeat** lane to set its number. Anywhere else, scrolling moves through the lanes, as the arrows, Page up and Page down do.
- Drag a lane's name to move it, or tap the name to swap it for another.
- Drag the edge above a lane to resize that lane. Hold Shift to resize them all: the cursor changes to show which. On a touch screen, drag the edges beside the lane names. On phones the lanes keep their size.
- Settings, **Steps show** picks what the top row shows: number, note, repeats, chance and locks.

**All drums** (Alt 4) shows every drum in its own row, for the 16 steps of this page. Click to add a hit or take it away, or drag to draw or erase many. Click a name to hear that drum. The knobs and the transport still work while it is open.

## Voices and unison

The sliders beside the track lamps (Alt 3) set how a synth track plays its notes. They belong to the track, so they stay when you load another sound.

- **Voices**: how many can sound at once, 1 to 16. After that, the oldest note makes room.
- **Unison**: how many voices each note uses. With 16 voices and 4 in unison you can play 4 notes at once.
- **Detune**: how far the outer voices are from the note. **Spread**: how far they sit to the left and right.

Voices in unison share one filter and one drive, so they distort together as one sound. Each drum has two voices, so a hit rings on under the next one. The hats still cut each other off.

## Two layouts

A window of 1400 by 740 or more gets the **large** layout: sound, filter, drive, both envelopes and both LFOs together, each with a small screen that follows its knobs. Smaller windows, tablets and phones get the **compact** one, with four knobs for one page at a time. Settings can pick either.

In the large layout, zooming out (− and +) makes the parts smaller, so more of them fit:

| Zoom | On the page |
| --- | --- |
| 90 to 100% | Sound, filter, drive, envelopes, LFOs, steps, keyboard. Tape, mixer, effects and sends take the place of the steps when you open them |
| 70 to 80% | Also voices, modulation, both effects and the mixer |
| 40 to 60% | Also the tape, and all drums beside the steps |

It starts at the smallest size that is easy to read in your window. The panel with the dark name is the one C, V, B, N and the arrows work on; touch a knob to move there. The button with four corners, or Alt Enter, fills the whole screen.

## Knobs and keys

Choose a knob with C, V, B or N, then turn it with the up and down arrows; Shift makes smaller steps. The keyboard helper (Shift ' or Settings) stands beside the panel. It shows the keys you hold down, and what each key does at that moment, such as the value an arrow would bring. Shift / shows the keys on the buttons themselves.

| Keys | What they do |
| --- | --- |
| 1 to 4 | Synth, Drum, Tape, Mixer |
| Shift 1 to Shift 6 | Track 1 to 6. With Alt as well, select several |
| Alt 1, Alt 2 | Turn this track into a synth, or into drums |
| Alt 3, Alt 4 | Voices and unison, all drums |
| Alt 5 | MIDI |
| − and = | Smaller, larger |
| Alt Enter | Full screen |
| 5 to 0 | Filter, Drive, FX 1, FX 2, Envelope, Motion |
| 0 again | The modulation grid |

On Linux, Chrome keeps Alt 1 to Alt 5 for its tabs. There, hold Shift and click Synth or Drum, and use the buttons for the others.

## How loud each drum is

Scroll over a drum pad. By touch, press the on-screen Shift button and drag up or down on a pad; Shift and a mouse drag do the same. A double-click with Shift goes back to 0 dB. The line at the bottom of each pad shows its level.

## Filter

The picture shows what the filter really lets through. It is also a pad: drag across for the cutoff, up and down for the resonance. The thin line is the furthest the filter envelope takes it. The Envelope knob does nothing in the middle, opens the filter to the right (up to +100%) and closes it to the left (down to -100%).

Windows such as the list of filters can be dragged out of the way.

## Motion

Every track has two LFOs and a grid that says what moves what. Open **Motion** (0), then **Grid** (0 again).

- **Grid**: seven sources down the side, eight targets across. Choose a crossing, then turn the last knob, or drag or scroll on the crossing itself. The amount is part of the target knob's whole travel, up or down; for Pitch, 100 is an octave. Click a target to point its column at another knob.
- **Velo + Touch** adds up how hard you hit a key and how hard you press on after that. Click the name to use only one. The wheel and pressure need a MIDI keyboard, so they do not work on an iPad, whose browsers have no MIDI.
- **Wave**: triangle, sine, square, saw, expo, ramp or random. Expo and ramp push one way only.
- **Rate**: in Hz, or with Sync in note lengths: 1/8. is dotted, 1/8T a triplet. Random takes eight new values each turn.
- **Start**: where in the wave a note begins. For random it is **Smooth**. Its button says what a note does: Free runs on, Trig starts again, Hold keeps the value it finds, One stops after a turn and Half after half of one.
- **Fade**: left of the middle fades in, right fades out.

The scope shows the waves as they play. If notes restart the LFO, the wave stands still and each restart is marked. If it runs free, the wave rolls past and notes leave a tick. **X/Y** draws LFO 1 across and LFO 2 up and down; rates that fit together, such as 3 and 2 Hz, close into a figure.

The knobs of FX 1 and FX 2 can be moved too, such as the time and repeats of a delay. All tracks share those effects, so everyone hears the change, and what two tracks do adds up. Each new note starts that movement as it starts its own LFOs, and it goes on while the effect rings.

Every note has its own LFOs and envelopes. Volume, pan and sends move for each note. Drive placed after the filter works on the whole track, so it follows the newest note.

On the hats, cymbal, ride, cowbell and clang the fourth knob is **Inharmonicity**. Low is close to a clear note, 50% is the drum as designed, high is a wild clash. Hold a step and turn it to change it for that step.

## Delay

The time goes from 0.5 ms to 1.5 s. Below about 20 ms the echoes melt together: a wide stereo sound with few repeats, a metal tube with many. At 100% repeats the echoes stay until you turn it down, and they never get louder than the loudest sound the effect can make.

## Sends

**Send FX** opens the sends: how much of everything goes to the two effects. Switch between **Tracks** and **Drums**, drag a bar or turn a knob. The first two knobs move what is chosen, the last two move everything in view and keep the differences. On a drum track every sound has its own two sends. The effects hear the drum with its filter and drive, except when Drive is set to work after the filter: then they hear it without the drive.

## Patterns

There are eight banks, A to H, of 16 patterns. Each holds the steps of all six tracks; the sounds are shared. The **Pattern** button beside the steps shows one bank at a time: dark ones have steps in them, light ones are empty.

- Tap an empty one, or **New**, to start from nothing.
- **Copy**, then tap where the copy goes. **Clear** empties the pattern you are in. Undo takes back both.
- While the music plays, the pattern you choose starts when the longest track reaches its end. Tap the current one to stay after all.
- Shift [ and Shift ] go to the previous and next pattern in the bank.

### Presets and sound locks

Press the name of the sound, then **Presets**.

- **Save this sound** keeps how the track sounds: engine, knobs, filter, drive, envelopes, LFOs, modulation grid, chords, level, pan and sends. The steps are not part of it. Type a name, or save to keep the one it suggests. A drum preset holds all 16 sounds.
- Tap a preset to load it onto the track. Undo brings the old sound back. **Edit**, then a preset, renames or deletes it.
- A step can play a preset instead of the sound of its track: hold the step and press **Sound**, or use the **Sound** lane. Synth tracks take synth presets, drum tracks take drum presets. A dot marks the step. Knobs you turn while holding it change that step only.
- Volume, pan, mute and the order of filter and drive stay with the track. A song keeps its own copy of the sounds its steps use, so it stays the same when you change or delete a preset.
- Presets stay in the browser you saved them in.

Patterns, sounds and tempo are saved in your browser as you work. Settings, **Start over** brings back the example.

## Mixer

Each track has two rows of lights, left and right, with 3 to 6 dB between them. The two needles show how loud the whole mix sounds, one for each side: 0 on the dial is -18 dBFS. Their red light means the limiter is holding back peaks.

## Record and save

Choose one or more tracks and press the red button of the tape (Shift Enter). Each round of the loop adds a layer; Undo takes the last one away. On the Tape page, the bin erases the chosen tracks and the arrow saves WAV files. Recordings are not kept when you close the page yet, so save what you like.

## MIDI

Settings, **MIDI**, **Set up** (Alt 5). Chrome asks once whether humdrum may use your devices. Safari has no MIDI, so neither does any browser on an iPad. Everything here is remembered for each device, on this computer.

**Learn** links a knob or button of your device to a control on the page: click the control, then move the knob. A number shows what is linked. Press Escape when you are done.

- You can link knobs, faders, crossings of the modulation grid, the tempo, the transport, undo, octaves, tracks, mute and solo. Buttons also take pads and keys, which then no longer play notes.
- A linked knob works on the track you are on, without leaving the page you are looking at. Hold a step and turn it to change only that step.
- Nothing jumps. If the knob on your desk stands somewhere else than the one on the page, a dot shows where it is, and it takes over once it gets there.
- Knobs that turn without end are recognised while you link them. If one jumps or runs the wrong way, click **Knob** beside its link to try the other kinds.

### Launch Control XL MK3

Plug it in and it works; nothing needs to be linked. The lights follow the page.

| On the device | In humdrum |
| --- | --- |
| Knobs, top row | Sound, Filter |
| Knobs, middle row | Drive, Voices |
| Knobs, bottom row | Volume envelope, Filter envelope |
| Faders 1 to 6 | Level of each track |
| Faders 7 and 8 | How much of the chosen track goes to FX 1 and FX 2 |
| 16 buttons | The steps. Hold one and turn a knob to change only that step |
| Track buttons | Previous and next track |
| Play, Record | The pattern |
| Shift and Page | Previous and next 16 steps |

The faders have no motors, so after a change of track they first have to reach the value. A link of your own takes the place of what is above. In the MIDI drawer, **Names on its screen** shows what you turn on the device itself; the browser asks one more permission for that. **Ready-made layout** switches it all off, for when another program uses the device.

**Follow clock**: that device sets the tempo, and starts and stops the pattern. **Send clock**: that device gets ours. One device can lead, and it gets no clock back. The clock is lined up with what comes out of your speakers.

If a device still sounds early or late, move the slider under it to what you hear, such as **12 ms late**, until both are together. It goes to 100 ms either way, and a double-click sets it back to 0. When humdrum sends the clock, that device gets it earlier. When humdrum follows, it plays later itself.

The pitch wheel bends the synth notes of the track you are on, by 2, 7 or 12 semitones. Drums do not bend, and recorded steps do not keep the bend; the tape does.

## Work on the tape

The row under the six tracks on the Tape page:

- **Back** and **Forward** jump along the tape: tap once, or hold to skim (comma and full stop on the keyboard). The button between them sets how far, from 1/16 to 4 bars. While the tape plays, a jump keeps the beat.
- **In** and **Out** set the loop at the red line (Shift with comma and full stop), on the nearest sixteenth.
- **Whole tape** or **Track** decides what In, Out, the loop knobs and Forward/Reverse work on. On **Track**, the selected tracks get a loop and a direction of their own, so loops of different lengths can run against each other. You cannot record on such a track until you turn both off.
- **Lift** cuts the loop out of the selected tracks, **Copy** leaves it there too. Both put it in one of six places. Choose a place and **Drop** puts it on the tape at the red line, as often as you like, on top of what is there. A piece from one track goes to the track you are on; a piece from several goes back to the same tracks.

Undo works on all of this. Recordings and pieces are gone when you close the page, for now.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/ui` | The page: controls, pictures, keyboard |
| `src/sound` | The bridge between the page and the engine |
| `src/engine` | The sound engine and sequencer |
| `docker` | What `make up` serves, and the first-visit page |
| `test` | Tests for timing, sound, processor load and the page |
| `docs` | [How the engine works](docs/engine-plan.md) and the [roadmap](docs/roadmap.md) |
| `design/directions` | The first design sketches |
