/* Puts the engine on the browser's audio thread and carries messages both ways. */

import { Engine } from './engine.ts';
import { TRACKS } from './parameters.ts';
import type { FromEngine, PageReply, PageRequest, ToEngine } from './messages.ts';

/* The parts of the audio thread's world that TypeScript does not know */
declare const sampleRate: number, currentTime: number;
declare class AudioWorkletProcessor {
    readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

/** Blocks between two reports to the interface: about 45 a second */
const REPORT_EVERY = 8;

class HumdrumProcessor extends AudioWorkletProcessor {
    private readonly engine = new Engine(sampleRate);
    /* Made once and sent again and again, so that nothing has to be cleaned up later */
    private readonly status: Extract<FromEngine, { type: 'status' }> = { type: 'status', time: 0, beat: 0, levels: new Array(TRACKS * 2).fill(0), lfos: new Array(TRACKS * 6).fill(0), loudness: [0, 0], load: 0, voices: 0, limiter: 1, run: 0, tape: { head: 0, speed: 0, passFrom: 0, recording: false, sinceJump: 0, looped: false, seek: 0, atEnd: false, full: false, spare: 0, used: 0, covered: 0, places: new Array(TRACKS).fill(-1) } };
    private readonly step: Extract<FromEngine, { type: 'step' }> = { type: 'step', position: 0, played: 0, number: 0, start: 0, run: 0 };
    private blocks = 0;
    private busy = 0;
    private rendered = 0;
    private reportedRun = 0;

    constructor() {
        super();
        this.port.onmessage = ({ data }: MessageEvent<ToEngine>) => {
            if (data.type === 'library') this.openLibrary(data.port);
            else this.engine.handle(data);
        };
        this.engine.tape.onTakes = (from, to, takes) => this.port.postMessage({ type: 'takes', from, to, takes } satisfies FromEngine);
        this.engine.onStep = (position, _clock, played) => {
            this.step.position = position;
            this.step.played = played;
            this.step.number = this.engine.patternNumber;
            this.step.start = this.engine.patternStart;
            this.step.run = this.engine.run;
            this.port.postMessage(this.step);
        };
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
        const [left, right] = outputs[0], started = Date.now();
        this.engine.startedAt = Math.round(currentTime * sampleRate) - this.engine.clock;
        this.engine.render(left, right);
        /* This clock only counts whole milliseconds, but over many blocks the average is right */
        this.busy += Date.now() - started;
        this.rendered += left.length;
        /* A new start is news that cannot wait: other devices may start with it */
        if (++this.blocks % REPORT_EVERY === 0 || this.engine.run !== this.reportedRun) this.report(left.length);
        return true;
    }

    /** Sends copies of recorded pages to whoever holds the other end */
    private openLibrary(port: MessagePort): void {
        port.onmessage = ({ data: { take, pages } }: MessageEvent<PageRequest>) => {
            const reply: PageReply = { take, pages: [] };
            for (const page of pages) {
                const data = this.engine.tape.getPage(take, page);
                if (data) reply.pages.push({ page, data });
            }
            port.postMessage(reply);
        };
    }

    private report(blockLength: number): void {
        const { status, engine } = this;
        status.time = currentTime + blockLength / sampleRate;
        status.beat = engine.beat;
        status.run = this.reportedRun = engine.run;
        status.voices = 0;
        for (let i = 0; i < engine.tracks.length; i++) {
            status.levels[i * 2] = engine.tracks[i].peakLeft;
            status.levels[i * 2 + 1] = engine.tracks[i].peakRight;
            engine.tracks[i].peakLeft = engine.tracks[i].peakRight = 0;
            engine.tracks[i].describe(status.lfos, i * 6);
            status.voices += engine.tracks[i].soundingVoices;
        }
        status.loudness[0] = engine.loudLeft / engine.loudCount;
        status.loudness[1] = engine.loudRight / engine.loudCount;
        engine.loudLeft = engine.loudRight = engine.loudCount = 0;
        status.limiter = engine.limiter.gain;
        if (this.rendered > sampleRate) {
            status.load = this.busy / 1000 / (this.rendered / sampleRate);
            this.busy = this.rendered = 0;
        }
        this.reportTape();
        this.port.postMessage(status);
    }

    private reportTape(): void {
        const { tape } = this.engine, report = this.status.tape;
        report.head = tape.head;
        report.speed = tape.speed;
        report.passFrom = tape.passStart;
        report.recording = tape.recording;
        report.sinceJump = tape.sinceJump;
        report.looped = tape.looped;
        report.seek = tape.seek;
        report.atEnd = tape.atEnd;
        report.full = tape.full;
        report.spare = tape.spare.length;
        report.used = tape.used;
        report.covered = 0;
        for (let i = 0; i < TRACKS; i++) {
            const player = tape.reader(i);
            if (tape.covers(i)) report.covered |= 1 << i;
            report.places[i] = player.follows ? -1 : player.place;
        }
    }
}

registerProcessor('humdrum', HumdrumProcessor);
