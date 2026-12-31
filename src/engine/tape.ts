/* The six-track tape.

   Every pass of a recording makes a new take, and nothing ever writes into an old one. A
   track plays all its clips that lie under the head, added together. So an overdub is
   just another layer, and undoing it means leaving it out.

   Sound is kept as 16-bit stereo in pages of about two thirds of a second. Silent pages
   are not kept. New pages come from the interface's thread, ahead of time, because the
   audio thread should not ask for memory while it plays.

   Positions count samples along the tape ("cells"). At normal speed the head moves one
   cell per sample. At any other speed it moves by more or less, which bends the pitch as
   on a real tape. */

import { TRACKS } from './parameters.ts';
import { CHUNK, clamp, TAU } from './maths.ts';
import type { Clip, Lane, TapeSettings } from './messages.ts';

const PAGE_BITS = 15;
export const PAGE_CELLS = 1 << PAGE_BITS;
/** Left and right take turns within a page */
export const PAGE_SIZE = PAGE_CELLS * 2;
/** Tracks may peak at twice full scale before the fader. This leaves room for it */
const TO_TAPE = 32767 / 2, FROM_TAPE = 2 / 32767;
/** Clips begin and end half a cell early, so that rounding does not matter */
const HALF = .5;
/** How long a jump in the sound takes to fade out, in seconds */
const TAIL = .0015;
/** A step this many samples before a loop's end already belongs to the next round */
const LOOK_AHEAD = 32;

/** For fast tape: how much a cell counts, by its distance (a windowed sinc). It keeps what
    can still be heard after speeding up and drops what cannot */
const REACH = 3, TOP_RATE = 32, FINENESS = 128, KEEP = .88;
const sinc = (x: number): number => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const WEIGHTS = Float64Array.from({ length: REACH * FINENESS + 2 }, (_, i) => sinc(i / FINENESS * KEEP) * sinc(Math.min(1, i / FINENESS / REACH)));

/** Clips of one take, moved by as much, are one sound: where they meet there is no jump to hide */
const markOf = (clip: Clip): number => clip.take + 1 + (clip.shift ?? 0) * Math.SQRT1_2;
const modulo = (value: number, length: number): number => value - Math.floor(value / length) * length;

/** One recording. Pages are found by their place on the tape; missing ones are silent */
type Take = (Int16Array | undefined)[];
const count = (take: Take): number => take.reduce(n => n + 1, 0);

/** How the samples of one chunk lie on the tape. There is one of these, used again and
    again: numbers with decimals that are passed on by themselves would leave rubbish */
interface Path {
    from: number;
    rate: number;
    /** Whether the tape moves, and whether the head is not where it left off */
    moving: boolean;
    jumped: boolean;
    /** The stretch being read: its first sample, and the one after its last */
    start: number;
    stop: number;
}

/** A pass that is being recorded now, on one track */
class Recorder {
    take: Take = [];
    loud = false;
    /** Pages with sound in this pass so far */
    pages = 0;
    private page: Int16Array | undefined;
    private pageNumber = -1;
    private pageIsLoud = false;
    private lastLeft = 0;
    private lastRight = 0;
    /** Slow recording packs samples closer together. This smooths them first */
    private smoothLeft = 0;
    private smoothRight = 0;
    /** Left and right of the cell to write next */
    private readonly cell = new Float64Array(2);
    private readonly spare: Int16Array[];

    constructor(spare: Int16Array[]) {
        this.spare = spare;
    }

    start(): void {
        this.take = [];
        this.pages = 0;
        this.loud = this.pageIsLoud = false;
        this.page = undefined;
        this.pageNumber = -1;
        this.lastLeft = this.lastRight = this.smoothLeft = this.smoothRight = 0;
    }

    /** Ends the last page. Returns the take */
    finish(): Take {
        this.leavePage();
        this.pageNumber = -1;
        return this.take;
    }

    /** Writes n samples along the path. False when memory has run out */
    write(left: Float32Array, right: Float32Array, n: number, path: Path): boolean {
        const { from, rate } = path;
        if (rate === 1) {
            const start = Math.round(from);
            for (let i = 0; i < n; i++) {
                this.cell[0] = left[i];
                this.cell[1] = right[i];
                if (!this.put(start + i)) return false;
            }
            this.lastLeft = left[n - 1];
            this.lastRight = right[n - 1];
            return true;
        }
        const smooth = Math.abs(rate) < 1 ? 1 - Math.exp(-TAU * .4 * Math.abs(rate)) : 1;
        for (let i = 0; i < n; i++) {
            this.smoothLeft += (left[i] - this.smoothLeft) * smooth;
            this.smoothRight += (right[i] - this.smoothRight) * smooth;
            /* Fill every cell the head passed since the last sample, on a line between the two */
            const to = from + rate * i, before = to - rate, first = rate > 0 ? Math.floor(before) + 1 : Math.ceil(to), last = rate > 0 ? Math.floor(to) : Math.ceil(before) - 1;
            for (let cell = first; cell <= last; cell++) {
                const along = (cell - before) / rate;
                this.cell[0] = this.lastLeft + (this.smoothLeft - this.lastLeft) * along;
                this.cell[1] = this.lastRight + (this.smoothRight - this.lastRight) * along;
                if (!this.put(cell)) return false;
            }
            this.lastLeft = this.smoothLeft;
            this.lastRight = this.smoothRight;
        }
        return true;
    }

    /** Writes this.cell to its place */
    private put(cell: number): boolean {
        if (cell < 0) return true;
        const number = cell >> PAGE_BITS;
        if (number !== this.pageNumber) {
            this.leavePage();
            this.page = this.spare.pop();
            if (!this.page) return false;
            this.pageNumber = number;
        }
        const at = (cell & (PAGE_CELLS - 1)) * 2, l = Math.round(Math.max(-2, Math.min(2, this.cell[0])) * TO_TAPE), r = Math.round(Math.max(-2, Math.min(2, this.cell[1])) * TO_TAPE), page = this.page as Int16Array;
        page[at] = l;
        page[at + 1] = r;
        if (l !== 0 || r !== 0) this.pageIsLoud = true;
        return true;
    }

    /** A silent page is still empty, so it can be used again */
    private leavePage(): void {
        if (!this.page) return;
        if (this.pageIsLoud) {
            this.take[this.pageNumber] = this.page;
            this.loud = true;
            this.pages++;
        } else this.spare.push(this.page);
        this.page = undefined;
        this.pageIsLoud = false;
    }

    /** What has been recorded so far is worth keeping */
    get heard(): boolean {
        return this.loud || this.pageIsLoud;
    }
}

/** One track of tape: what it plays, where it is, and how it hides jumps in the sound */
export class Player {
    clips: Clip[] = [];
    lane: Lane = { reversed: false, loopFrom: 0, loopTo: 0 };
    /** Where this track is on the tape. Most tracks are simply at the head */
    place = 0;
    /** This track is not where it left off */
    jumped = false;
    /** A track that plays backwards without a loop of its own is the mirror image of this stretch */
    private from = 0;
    private to = 0;
    private lastLeft = 0;
    private lastRight = 0;
    private tailLeft = 0;
    private tailRight = 0;
    private lastMark = 0;
    private readonly left = new Float64Array(CHUNK);
    private readonly right = new Float64Array(CHUNK);
    /** Which clips sound at each sample, as one number. When it changes, the sound may jump */
    private readonly marks = new Float64Array(CHUNK);
    /** The cells one chunk needs, with all layers added up, left and right in turn */
    private readonly cells = new Float64Array((CHUNK * TOP_RATE + 2 * REACH * TOP_RATE + 8) * 2);
    private readonly fade: number;

    constructor(sampleRate: number) {
        this.fade = Math.exp(-1 / (sampleRate * TAIL));
    }

    get hasLoop(): boolean {
        return this.lane.loopTo > this.lane.loopFrom;
    }

    /** False if it goes its own way */
    get follows(): boolean {
        return !this.lane.reversed && !this.hasLoop;
    }

    get direction(): number {
        return this.lane.reversed ? -1 : 1;
    }

    /** What it mirrors: the loop of the tape, or else all that is on this track */
    setMirror(loopFrom: number, loopTo: number): void {
        this.from = loopFrom;
        this.to = loopTo;
        if (loopTo > loopFrom || !this.clips.length) return;
        this.from = Infinity;
        for (const clip of this.clips) {
            this.from = Math.min(this.from, clip.from);
            this.to = Math.max(this.to, clip.to);
        }
    }

    /** Where it is when the head is at "head". With a loop of its own, that is only where it sets out from */
    placeAt(head: number): number {
        const { reversed, loopFrom, loopTo } = this.lane;
        if (this.hasLoop) {
            const along = modulo(head - loopFrom, loopTo - loopFrom);
            return reversed ? loopTo - along : loopFrom + along;
        }
        return reversed ? this.from + this.to - head : head;
    }

    goTo(place: number): void {
        if (Math.abs(place - this.place) > 1e-3) this.jumped = true;
        this.place = place;
    }

    /** Moves on inside its own loop, and round it */
    move(by: number): void {
        const { loopFrom, loopTo } = this.lane, length = loopTo - loopFrom;
        this.place += by * this.direction;
        if (by * this.direction > 0 ? this.place < loopTo - 1e-6 : this.place > loopFrom + 1e-6) return;
        const along = modulo(this.place - loopFrom, length);
        /* A backwards loop sets out from its end */
        this.place = this.lane.reversed && along < 1e-6 ? loopTo : loopFrom + (length - along < 1e-6 ? 0 : along);
        this.jumped = true;
    }

    /** Cells until its own loop goes round, for a tape that runs at "rate" */
    untilTurn(rate: number): number {
        return ((rate * this.direction > 0 ? this.lane.loopTo : this.lane.loopFrom) - this.place) / (rate * this.direction);
    }

    /** Whether something is on the tape here */
    covers(place: number): boolean {
        for (const clip of this.clips) if (place >= clip.from && place < clip.to) return true;
        return false;
    }

    /** Adds n samples to the track */
    render(outLeft: Float32Array, outRight: Float32Array, n: number, takes: Map<number, Take>, path: Path): void {
        const { left, right, marks, clips, fade } = this;
        if (!clips.length && Math.abs(this.tailLeft) + Math.abs(this.tailRight) + Math.abs(this.lastLeft) + Math.abs(this.lastRight) < 1e-6) return;
        left.fill(0);
        right.fill(0);
        marks.fill(0);
        if (path.moving) this.readClips(n, takes, path);
        let { lastLeft, lastRight, tailLeft, tailRight, lastMark } = this;
        for (let i = 0; i < n; i++) {
            /* The old sound fades out under the new one, which starts at full strength:
               no click, and the first drum of a loop keeps its punch */
            if (marks[i] !== lastMark || (i === 0 && path.jumped)) {
                tailLeft = lastLeft - left[i];
                tailRight = lastRight - right[i];
                lastMark = marks[i];
            }
            lastLeft = left[i] + tailLeft;
            lastRight = right[i] + tailRight;
            outLeft[i] += lastLeft;
            outRight[i] += lastRight;
            tailLeft *= fade;
            tailRight *= fade;
        }
        this.lastLeft = lastLeft;
        this.lastRight = lastRight;
        this.tailLeft = tailLeft;
        this.tailRight = tailRight;
        this.lastMark = lastMark;
    }

    private readClips(n: number, takes: Map<number, Take>, path: Path): void {
        const { marks, clips } = this, { from, rate } = path;
        for (const clip of clips) {
            const first = clip.from - HALF, last = clip.to - HALF;
            for (let i = 0; i < n; i++) {
                const place = from + rate * i;
                if (place >= first && place < last) marks[i] += markOf(clip);
            }
        }
        /* Between two edges the same clips sound, so they can be added up first and bent once */
        for (path.start = 0; path.start < n; path.start = path.stop) {
            path.stop = path.start + 1;
            while (path.stop < n && marks[path.stop] === marks[path.start]) path.stop++;
            if (marks[path.start]) this.readStretch(takes, path);
        }
    }

    private readStretch(takes: Map<number, Take>, path: Path): void {
        const { cells, clips } = this, { from, rate, start, stop } = path, speed = Math.abs(rate);
        const a = from + rate * start, b = from + rate * (stop - 1), reach = speed === 1 ? 0 : speed < 1 ? 2 : Math.ceil(speed * REACH);
        const first = Math.floor(Math.min(a, b) + (speed === 1 ? .5 : 0)) - reach, count = Math.ceil(Math.max(a, b)) + reach - first + 1;
        cells.fill(0, 0, count * 2);
        for (const clip of clips) {
            const take = takes.get(clip.take);
            if (take && a >= clip.from - HALF && a < clip.to - HALF) addCells(cells, take, first - (clip.shift ?? 0), count);
        }
        if (speed === 1) this.copy(first, path);
        else if (speed < 1) this.bendSlow(first, path);
        else this.bendFast(first, path);
    }

    private copy(first: number, path: Path): void {
        const { left, right, cells } = this, { from, rate, start, stop } = path;
        for (let i = start; i < stop; i++) {
            const at = (Math.round(from + rate * i) - first) * 2;
            left[i] = cells[at];
            right[i] = cells[at + 1];
        }
    }

    /** Slower than normal: a smooth curve through the four nearest cells */
    private bendSlow(first: number, path: Path): void {
        const { left, right, cells } = this, { from, rate, start, stop } = path;
        for (let i = start; i < stop; i++) {
            const place = from + rate * i, cell = Math.floor(place), t = place - cell, at = (cell - 1 - first) * 2;
            const a = -.5 * t + t * t - .5 * t * t * t, b = 1 - 2.5 * t * t + 1.5 * t * t * t, c = .5 * t + 2 * t * t - 1.5 * t * t * t, d = -.5 * t * t + .5 * t * t * t;
            left[i] = cells[at] * a + cells[at + 2] * b + cells[at + 4] * c + cells[at + 6] * d;
            right[i] = cells[at + 1] * a + cells[at + 3] * b + cells[at + 5] * c + cells[at + 7] * d;
        }
    }

    /** Faster than normal: a weighted average over the cells passed, or high notes would
        come back as false low ones */
    private bendFast(first: number, path: Path): void {
        const { left, right, cells } = this, { from, rate, start, stop } = path, speed = Math.abs(rate), reach = speed * REACH, scale = FINENESS / speed;
        for (let i = start; i < stop; i++) {
            const place = from + rate * i, last = Math.floor(place + reach);
            let total = 0, l = 0, r = 0;
            for (let cell = Math.ceil(place - reach); cell <= last; cell++) {
                const weight = WEIGHTS[Math.round(Math.abs(cell - place) * scale)], at = (cell - first) * 2;
                total += weight;
                l += cells[at] * weight;
                r += cells[at + 1] * weight;
            }
            left[i] = l / total;
            right[i] = r / total;
        }
    }
}

/** Adds "count" cells of a take, from "first" on */
function addCells(cells: Float64Array, take: Take, first: number, count: number): void {
    for (let i = first < 0 ? -first : 0; i < count;) {
        const cell = first + i, page = take[cell >> PAGE_BITS], offset = cell & (PAGE_CELLS - 1), n = Math.min(count - i, PAGE_CELLS - offset);
        if (page) for (let k = 0; k < n * 2; k++) cells[i * 2 + k] += page[offset * 2 + k] * FROM_TAPE;
        i += n;
    }
}

export class Tape {
    /** Where the head is, in cells */
    head = 0;
    playing = false;
    /** The head reached the end of the tape and stopped */
    atEnd = false;
    /** No room left to record */
    full = false;
    /** Samples played since the head last jumped, and whether that was the loop going round */
    sinceJump = 0;
    looped = false;
    /** Which of the interface's requests to move the head was last carried out */
    seek = 0;
    /** Empty pages, ready to record on */
    readonly spare: Int16Array[] = [];
    /** Called at the end of each recorded pass, with one take number for each track, or 0 */
    onTakes: (from: number, to: number, takes: number[]) => void = () => {};

    /** Pages held by finished takes */
    private stored = 0;
    private bpm = 120;
    private settings: TapeSettings = { playing: false, recording: 0, speed: 1, bpm: 120, loopFrom: 0, loopTo: 0, end: 0, bar: 0, seek: 0, head: 0, skipped: 0 };
    private readonly sampleRate: number;
    private rate = 1;
    private readonly takes = new Map<number, Take>();
    private lastTake = 0;
    private readonly players: Player[];
    private readonly recorders: Recorder[];
    private readonly path: Path = { from: 0, rate: 1, moving: false, jumped: false, start: 0, stop: 0 };
    /** Tracks being recorded, one bit each, and where this pass began */
    private armed = 0;
    private passFrom = 0;

    constructor(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.players = Array.from({ length: TRACKS }, () => new Player(sampleRate));
        this.recorders = Array.from({ length: TRACKS }, () => new Recorder(this.spare));
    }

    get recording(): boolean {
        return this.armed !== 0;
    }

    /** Cells per sample. Negative runs backwards */
    get speed(): number {
        return this.playing ? this.rate : 0;
    }

    /** How many pages hold sound, with what is being recorded now */
    get used(): number {
        let used = this.stored;
        for (let i = 0; i < TRACKS; i++) if (this.armed >> i & 1) used += this.recorders[i].pages;
        return used;
    }

    get passStart(): number {
        return this.passFrom;
    }

    /* ---------- Orders from the interface ---------- */

    /** The tempo of the song. Tape recorded at another tempo speeds up or slows down with it */
    setTempo(bpm: number): void {
        this.bpm = bpm;
        this.findRate();
    }

    /** "beat" is where the pattern is, in quarter notes, if the tape should join it. Otherwise -1 */
    change(settings: TapeSettings, beat = -1): void {
        const { armed } = this, moved = settings.seek !== this.seek, starts = settings.playing && !this.playing, skip = settings.skipped - this.settings.skipped;
        const newLoop = settings.loopFrom !== this.settings.loopFrom || settings.loopTo !== this.settings.loopTo;
        const stillArmed = settings.playing ? this.recordable(settings.recording) : 0;
        if (armed && (stillArmed !== armed || moved || skip || newLoop || settings.speed !== this.settings.speed)) this.endPass();
        this.settings = settings;
        if (moved) {
            this.seek = settings.seek;
            this.head = settings.head;
            this.atEnd = false;
        } else if (skip && this.playing) this.skip(skip);
        else if (newLoop && this.playing) this.enterLoop();
        if (starts && beat >= 0 && settings.speed > 0) this.joinPattern(beat);
        if (moved || starts || !settings.playing) this.jump(false);
        else this.placeFollowers();
        this.playing = settings.playing && !this.atEnd;
        this.findRate();
        if (stillArmed && !this.armed && this.playing) this.startPass(stillArmed);
    }

    /** Jumps while playing. Inside the loop it goes round, and near the beginning it keeps its place in the bar */
    private skip(by: number): void {
        const { loopFrom, loopTo, end } = this.settings, length = loopTo - loopFrom;
        if (length > 0 && this.head >= loopFrom && this.head < loopTo) this.head = loopFrom + modulo(this.head - loopFrom + by, length);
        else {
            let to = this.head + by;
            if (to < 0) to = modulo(to, -by);
            if (to < end) this.head = to;
        }
        for (const player of this.players) if (player.hasLoop) {
            const { loopFrom: from, loopTo: until } = player.lane, own = until - from, along = modulo(player.place - from + by * player.direction, own);
            player.goTo(player.lane.reversed && along < 1e-6 ? until : from + along);
        }
        this.sinceJump = 0;
        this.looped = false;
    }

    /** When a loop is set while the tape runs, the head may be past its end already. It goes back in, on the beat */
    private enterLoop(): void {
        const { loopFrom, loopTo } = this.settings;
        if (loopTo <= loopFrom || (this.rate > 0 ? this.head < loopTo : this.head > loopFrom)) return;
        this.head = loopFrom + modulo(this.head - loopFrom, loopTo - loopFrom);
        this.jump(false);
    }

    private joinPattern(beat: number): void {
        const { bar, bpm, loopFrom, loopTo } = this.settings, within = this.head >= loopFrom && this.head < loopTo;
        if (bar <= 0) return;
        this.head += beat * 60 / bpm * this.sampleRate % bar;
        if (within) this.head = loopFrom + (this.head - loopFrom) % (loopTo - loopFrom);
    }

    /** "heard" is the newest take the interface knows. Newer ones stay until it has caught up */
    setClips(track: number, clips: Clip[], heard: number): void {
        const player = this.players[track], fresh = player.clips.filter(clip => clip.take > heard);
        for (const clip of clips) if (!this.takes.has(clip.take)) this.takes.set(clip.take, []);
        player.clips = [...clips, ...fresh.filter(clip => !clips.some(c => c.take === clip.take))];
        this.placeFollowers();
    }

    setLane(track: number, lane: Lane): void {
        const player = this.players[track], before = player.lane, same = before.reversed === lane.reversed, inside = player.place >= lane.loopFrom && player.place <= lane.loopTo;
        /* What is recorded goes where the head is, so a track that goes its own way cannot record */
        if (this.armed >> track & 1) this.endPass();
        /* A loop that only gets longer or shorter goes on from where it is */
        const goesOn = this.playing && same && player.hasLoop && inside;
        player.lane = lane;
        if (!goesOn || !player.hasLoop) this.placeOne(player);
        if (this.settings.recording && !this.armed && this.playing) this.startPass(this.settings.recording);
    }

    /** Where a track is now, and which way it goes. For fetching pages ahead of time */
    reader(track: number): Player {
        return this.players[track];
    }

    /** Tracks without a loop of their own are always where the head says */
    private placeFollowers(): void {
        for (const player of this.players) if (!player.hasLoop) this.placeOne(player);
    }

    private placeOne(player: Player): void {
        player.setMirror(this.settings.loopFrom, this.settings.loopTo);
        player.goTo(player.placeAt(this.head));
    }

    forget(takes: number[]): void {
        for (const take of takes) {
            this.stored -= count(this.takes.get(take) ?? []);
            this.takes.delete(take);
        }
    }

    addPages(pages: Int16Array[]): void {
        for (const page of pages) this.spare.push(page);
        this.full = false;
        /* A recording that ran out goes on as soon as it can */
        if (this.settings.recording && !this.armed && this.playing) this.startPass(this.settings.recording);
    }

    /** For rendering a file: puts one page of a take in place, or takes it away */
    setPage(take: number, page: number, data: Int16Array | undefined): void {
        const pages = this.takes.get(take);
        if (pages) pages[page] = data;
    }

    getPage(take: number, page: number): Int16Array | undefined {
        return this.takes.get(take)?.[page];
    }

    /* ---------- What the sequencer asks ---------- */

    /** Whether the tape takes over from the pattern on this track, for a step that starts now.
        The step and the loop count their time apart, so a step may come a sample or two early */
    covers(track: number): boolean {
        if (!this.playing) return false;
        const { loopFrom, loopTo } = this.settings, length = loopTo - loopFrom, ahead = this.head + this.rate * LOOK_AHEAD;
        let place = ahead, around = false;
        if (length > 0 && this.rate > 0 && this.head < loopTo && ahead >= loopTo) {
            place = ahead - length;
            around = true;
        } else if (length > 0 && this.rate < 0 && this.head > loopFrom && ahead <= loopFrom) {
            place = ahead + length;
            around = true;
        }
        const player = this.players[track];
        if (player.hasLoop) {
            const { loopFrom: from, loopTo: to } = player.lane;
            return player.covers(from + modulo(player.place + this.rate * player.direction * LOOK_AHEAD - from, to - from));
        }
        if (player.covers(player.placeAt(place))) return true;
        /* The pass that is about to end counts too, or its first note would sound twice */
        return around && (this.armed >> track & 1) === 1 && this.recorders[track].heard && (this.rate > 0 ? this.passFrom <= place : this.passFrom >= place);
    }

    /* ---------- Moving and sounding ---------- */

    /** Samples until the loop or the tape ends, at most one chunk. Rendering stops exactly there */
    samplesToTurn(): number {
        /* Always a small whole number: anything else would turn every counter into a decimal */
        if (!this.playing) return CHUNK;
        const { head, rate } = this, { loopFrom, loopTo, end } = this.settings, looping = loopTo > loopFrom;
        const limit = rate > 0 ? (looping && head < loopTo ? loopTo : end) : looping && head > loopFrom ? loopFrom : 0;
        let until = (limit - head) / rate;
        for (const player of this.players) if (player.hasLoop && player.clips.length) until = Math.min(until, player.untilTurn(rate));
        return Math.max(1, Math.min(CHUNK, Math.ceil(until - 1e-6))) | 0;
    }

    /** Records what the track plays by itself, then adds the tape to it */
    render(track: number, left: Float32Array, right: Float32Array, n: number): void {
        const { path } = this, player = this.players[track];
        path.from = this.head;
        path.rate = this.rate;
        path.moving = this.playing;
        path.jumped = player.jumped;
        if (path.moving && this.armed >> track & 1 && !this.recorders[track].write(left, right, n, path)) this.full = true;
        path.from = player.place;
        path.rate = this.rate * player.direction;
        player.render(left, right, n, this.takes, path);
    }

    /** Moves on by n samples, after all tracks have been rendered */
    advance(n: number): void {
        for (const player of this.players) player.jumped = false;
        if (this.full && this.armed) this.endPass();
        if (!this.playing) return;
        const { loopFrom, loopTo, end } = this.settings, length = loopTo - loopFrom, before = this.head;
        this.head += this.rate * n;
        this.sinceJump += n;
        for (const player of this.players) if (player.hasLoop) player.move(this.rate * n);
        else player.place += this.rate * player.direction * n;
        if (length > 0 && this.rate > 0 && before < loopTo && this.head >= loopTo - 1e-6) this.goRound(-length);
        else if (length > 0 && this.rate < 0 && before > loopFrom && this.head <= loopFrom + 1e-6) this.goRound(length);
        else if ((this.rate > 0 && this.head >= end) || (this.rate < 0 && this.head <= 0)) {
            this.endPass();
            this.head = clamp(this.head, 0, end);
            this.atEnd = true;
            this.playing = false;
        }
    }

    private goRound(by: number): void {
        const tracks = this.armed;
        this.endPass();
        this.head += by;
        this.jump(true);
        if (tracks && !this.full) this.startPass(tracks);
    }

    private jump(looped: boolean): void {
        this.sinceJump = 0;
        this.looped = looped;
        /* Loops of single tracks run on when the loop of the tape goes round. So loops of different lengths drift apart */
        for (const player of this.players) if (!looped || !player.hasLoop) {
            this.placeOne(player);
            player.jumped = true;
        }
    }

    private findRate(): void {
        /* The tempo counts too, so this can go beyond what the speed knob allows */
        const rate = clamp(this.settings.speed * this.bpm / this.settings.bpm, -TOP_RATE, TOP_RATE);
        /* Rounding must not turn normal speed into almost normal speed */
        this.rate = Math.abs(Math.abs(rate) - 1) < 1e-9 ? Math.sign(rate) : rate;
    }

    /* ---------- Recording ---------- */

    /** Leaves out the tracks that are not at the head */
    private recordable(tracks: number): number {
        for (let i = 0; i < TRACKS; i++) if (!this.players[i].follows) tracks &= ~(1 << i);
        return tracks;
    }

    private startPass(tracks: number): void {
        this.armed = this.recordable(tracks);
        this.passFrom = this.head;
        for (let i = 0; i < TRACKS; i++) if (this.armed >> i & 1) this.recorders[i].start();
    }

    private endPass(): void {
        const { armed } = this;
        if (!armed) return;
        this.armed = 0;
        const from = Math.max(0, Math.round(Math.min(this.passFrom, this.head))), to = Math.round(Math.max(this.passFrom, this.head)), numbers = new Array(TRACKS).fill(0);
        for (let i = 0; i < TRACKS; i++) if (armed >> i & 1) {
            const pages = this.recorders[i].finish();
            if (!this.recorders[i].loud) continue;
            numbers[i] = ++this.lastTake;
            this.takes.set(numbers[i], pages);
            this.stored += this.recorders[i].pages;
            this.players[i].clips.push({ take: numbers[i], from, to, shift: 0 });
        }
        if (numbers.some(Boolean)) this.onTakes(from, to, numbers);
    }
}
