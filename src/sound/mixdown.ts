/* Makes files by playing the song again with a second engine, as fast as it can.
   It is the same engine you hear, so the file sounds the same. */

import { Engine } from '../engine/engine.ts';
import type { Clip, PageReply, TapeSettings, ToEngine } from '../engine/messages.ts';
import { P, TRACKS } from '../engine/parameters.ts';
import { PAGE_CELLS } from '../engine/tape.ts';
import { encode, wavHeader, zip } from './wav.ts';

export interface MixdownJob {
    rate: number;
    depth: 16 | 24;
    /** "track" is -1 for the mix. A single track goes through its own effects too */
    files: { name: string; track: number }[];
    /** Everything the playing engine has been told */
    messages: ToEngine[];
    /** The stretch of tape to write */
    from: number;
    to: number;
    /** The file will be played round and round, so its end must run into its start */
    loop: boolean;
    bpm: number;
    tapeBpm: number;
    speed: number;
    library: MessagePort;
}
export type MixdownNews = { progress: number; file?: undefined } | { file: Blob };
/** Asks for copies of recorded pages */
export type Library = (take: number, pages: number[]) => Promise<PageReply>;

/** Rendered in pieces of this many samples, a quarter of a second or so */
const PIECE = 12288;
/** The limiter hears a little ahead, so everything comes out this much late */
const LIMITER_DELAY = 32;
/** After the end the echoes ring on until this quiet, but never longer than this many seconds */
const SILENCE = 1e-4, LONGEST_TAIL = 12;
const NEAR = 512;

/** Keeps only the pages near the head in memory */
class Shelf {
    private readonly engine: Engine;
    private readonly library: Library;
    private readonly job: MixdownJob;
    private readonly held = new Map<string, [take: number, page: number]>();

    constructor(engine: Engine, library: Library, job: MixdownJob) {
        this.engine = engine;
        this.library = library;
        this.job = job;
    }

    async fetchFor(samples: number, rate: number): Promise<void> {
        const { head } = this.engine.tape, { from, to, loop } = this.job, reach = rate * samples, wanted = new Map<string, [number, number]>();
        const want = (clips: Clip[], a: number, b: number): void => {
            for (const clip of clips) {
                const shift = clip.shift ?? 0, first = Math.max(0, Math.max(clip.from, Math.min(a, b) - NEAR) - shift), last = Math.min(clip.to, Math.max(a, b) + NEAR) - shift;
                for (let page = Math.floor(first / PAGE_CELLS); page * PAGE_CELLS <= last; page++) wanted.set(`${clip.take} ${page}`, [clip.take, page]);
            }
        };
        const turns = loop && (head + reach >= to || head + reach <= from);
        for (const message of this.job.messages) if (message.type === 'clips') {
            const track = this.engine.tape.reader(message.track), { place, direction, lane } = track, end = place + reach * direction;
            want(message.clips, place, end);
            if (track.hasLoop) {
                if (Math.max(place, end) >= lane.loopTo || Math.min(place, end) <= lane.loopFrom) want(message.clips, lane.loopFrom, lane.loopTo);
            } else if (turns) want(message.clips, from, to);
        }
        for (const [key, [take, page]] of this.held) if (!wanted.has(key)) {
            this.engine.tape.setPage(take, page, undefined);
            this.held.delete(key);
        }
        const missing = new Map<number, number[]>();
        for (const [key, [take, page]] of wanted) if (!this.held.has(key)) {
            missing.set(take, [...missing.get(take) ?? [], page]);
            this.held.set(key, [take, page]);
        }
        for (const reply of await Promise.all([...missing].map(([take, pages]) => this.library(take, pages)))) for (const { page, data } of reply.pages) this.engine.tape.setPage(reply.take, page, data);
    }
}

/** Renders one file, and hands it over in pieces */
export async function renderFile(job: MixdownJob, track: number, library: Library, write: (left: Float32Array, right: Float32Array) => void, progress: (share: number) => void): Promise<void> {
    const engine = new Engine(job.rate), { from, to, loop } = job, rate = job.speed * job.bpm / job.tapeBpm;
    for (const message of job.messages) engine.handle(message.type === 'tempo' ? { ...message, click: false } : message);
    if (track >= 0) for (let i = 0; i < TRACKS; i++) engine.handle({ type: 'settings', track: i, changes: [[P.audible, i === track ? 1 : 0]] });
    const left = new Float32Array(PIECE), right = new Float32Array(PIECE), shelf = new Shelf(engine, library, job);
    /* Faders and filters glide to their places first */
    engine.render(left, right);
    const tape: TapeSettings = { playing: true, recording: 0, speed: job.speed, bpm: job.tapeBpm, loopFrom: loop ? from : 0, loopTo: loop ? to : 0, end: to, bar: 0, seek: 1, head: rate > 0 ? from : to, skipped: 0 };
    engine.handle({ type: 'transport', clock: true, pattern: true, recording: false, restart: true, run: 1, tape });

    /** Renders "count" samples and passes on all but the first "skip" */
    const render = async (count: number, skip: number, done: (samples: number) => void): Promise<number> => {
        let loud = 0;
        for (let at = 0; at < count;) {
            /* Pieces end where the skipped part ends, so that only whole pieces are passed on */
            const n = Math.min(PIECE, (at < skip ? skip : count) - at), l = left.subarray(0, n), r = right.subarray(0, n);
            if (engine.tape.playing) await shelf.fetchFor(n, rate);
            engine.render(l, r);
            if (at >= skip) write(l, r);
            for (let i = 0; i < n; i++) loud = Math.max(loud, Math.abs(l[i]), Math.abs(r[i]));
            at += n;
            done(at);
        }
        return loud;
    };
    const length = Math.round((to - from) / Math.abs(rate));
    if (loop) {
        /* The first round only fills the echoes. The second starts with them, as every later one would */
        const all = length * 2 + LIMITER_DELAY;
        await render(all, length + LIMITER_DELAY, at => progress(at / all));
        return;
    }
    await render(length + LIMITER_DELAY, LIMITER_DELAY, at => progress(at / length * .95));
    engine.handle({ type: 'transport', clock: false, pattern: false, recording: false, restart: false, run: 1, tape: { ...tape, playing: false } });
    for (let seconds = 0; seconds < LONGEST_TAIL; seconds += .5) if (await render(Math.round(job.rate / 2), 0, () => {}) < SILENCE) return;
}

export async function mixdown(job: MixdownJob, library: Library, progress: (share: number) => void): Promise<Blob> {
    const done: { name: string; data: Blob }[] = [];
    for (const [i, { name, track }] of job.files.entries()) {
        const pieces: Blob[] = [];
        let frames = 0;
        /* A Blob may live on the disk, so a long song does not have to fit in memory */
        await renderFile(job, track, library, (left, right) => {
            pieces.push(new Blob([encode(left, right, job.depth)]));
            frames += left.length;
        }, share => progress((i + share) / job.files.length));
        done.push({ name, data: new Blob([wavHeader(job.rate, job.depth, frames), ...pieces], { type: 'audio/wav' }) });
    }
    return done.length === 1 ? done[0].data : zip(done);
}
