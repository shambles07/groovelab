/* MIDI clock, in and out. A clock says nothing but "tick", 24 times a beat. These two classes only do the
   sums, in milliseconds on the clock of the page; sound.ts brings them together with the audio clock. */

export const TICKS_IN_BEAT = 24;
export const START = 0xfa, CONTINUE = 0xfb, STOP = 0xfc, TICK = 0xf8, POSITION = 0xf2;
/** Positions are told in sixteenths, in two parts of 7 bits */
const TICKS_IN_SIXTEENTH = 6, LAST_POSITION = 16383;

/** The line is drawn through this many ticks: two beats */
const MOST_TICKS = 48;
/** This much silence, and the clock has stopped */
const LONGEST_GAP = 500;
/** When this many ticks in a row are further off the line than this, on the same side, the tempo has changed */
const ODD_TICKS = 4, ODD = 3;
/** Fewer ticks than this say too little about the tempo */
const ENOUGH_TICKS = 6;

/** Finds the tempo behind ticks that never arrive quite on time, by drawing a straight line through them */
export class ClockReader {
    private times: number[] = [];
    /** Milliseconds from tick to tick, or 0 while that is unknown */
    private gap = 0;
    /** When the last tick should have come */
    time = 0;

    /** 0 while it is unknown */
    get bpm(): number {
        return this.gap ? 60000 / TICKS_IN_BEAT / this.gap : 0;
    }

    tick(time: number): void {
        if (this.times.length && time - this.times[this.times.length - 1] > LONGEST_GAP) this.times = [];
        this.times.push(time);
        if (this.times.length > MOST_TICKS) this.times.shift();
        if (this.times.length < ENOUGH_TICKS) {
            this.time = time;
            return;
        }
        this.drawLine();
        const latest = this.times.slice(-ODD_TICKS).map((at, i) => at - (this.time - (ODD_TICKS - 1 - i) * this.gap));
        if (this.times.length > ENOUGH_TICKS && (latest.every(off => off > ODD) || latest.every(off => off < -ODD))) {
            this.times = this.times.slice(-ENOUGH_TICKS);
            this.drawLine();
        }
    }

    /** The straight line with the least distance to all ticks */
    private drawLine(): void {
        const { times } = this, count = times.length, middle = (count - 1) / 2, average = times.reduce((sum, time) => sum + time, 0) / count;
        let along = 0, spread = 0;
        times.forEach((time, i) => {
            along += (i - middle) * (time - average);
            spread += (i - middle) ** 2;
        });
        this.gap = along / spread;
        this.time = average + this.gap * middle;
    }
}

/** How far ahead ticks are handed over. The browser then sends each at its own time, however busy the page is.
    While nothing plays it is shorter, so that few are on their way when the music starts */
const AHEAD = 100, AHEAD_AT_REST = 45;
/** Messages must keep their order, so none goes out at the same moment as the one before */
const APART = .2;

/** A device that gets our clock */
export interface ClockListener {
    send(message: number[], time: number): void;
    /** How many ms after a tick it sounds, compared with us. Asked every time, so it can change while the music plays */
    late(): number;
}

export interface ClockNow {
    /** The pattern or the tape plays */
    playing: boolean;
    /** Counts the starts from the first beat */
    run: number;
    /** The beat that is heard at "time" */
    beat: number;
    bpm: number;
    time: number;
    now: number;
}

/** Sends a clock that follows what is heard. It ticks on while nothing plays, so that others know the tempo */
export class ClockSender {
    private readonly send: (message: number[], time: number) => void;
    /** The next tick since the first beat. At rest, only its time counts */
    private next = 0;
    private nextTime = 0;
    private lastSent = 0;
    private playing = false;
    private run = -1;
    /** The tick before which Start or Continue goes out, or -1 */
    private startAt = -1;

    constructor(send: (message: number[], time: number) => void) {
        this.send = send;
    }

    update({ playing, run, beat, bpm, time, now }: ClockNow): void {
        const gap = 60000 / bpm / TICKS_IN_BEAT, again = playing && this.playing && run !== this.run;
        if (this.playing && (!playing || again)) this.put([STOP], now);
        if (playing && (!this.playing || again)) {
            /* The music may be on its way already. Then the others come in on the next beat, and hear which one it is */
            this.next = this.startAt = beat < 1 ? 0 : Math.ceil(beat + (now - time) / 60000 * bpm) * TICKS_IN_BEAT;
        }
        this.playing = playing;
        this.run = run;
        if (playing) for (let at = time + (this.next / TICKS_IN_BEAT - beat) * 60000 / bpm; at < now + AHEAD; at += gap) {
            if (this.next === this.startAt) this.begin(at);
            this.put([TICK], at);
            this.next++;
            this.nextTime = at + gap;
        } else {
            if (this.nextTime < now - LONGEST_GAP) this.nextTime = now;
            for (; this.nextTime < now + AHEAD_AT_REST; this.nextTime += gap) this.put([TICK], this.nextTime);
        }
    }

    /** For when nobody listens any more */
    stop(now: number): void {
        if (this.playing) this.put([STOP], now);
        this.playing = false;
        this.run = -1;
    }

    private begin(time: number): void {
        const position = Math.min(LAST_POSITION, this.next / TICKS_IN_SIXTEENTH);
        if (position) this.put([POSITION, position & 127, position >> 7], time);
        this.put([position ? CONTINUE : START], time);
    }

    private put(message: number[], time: number): void {
        this.lastSent = Math.max(time, this.lastSent + APART);
        this.send(message, this.lastSent);
    }
}
