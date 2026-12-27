/* Puts the engine on the browser's audio thread and carries messages both ways. */

import { Engine } from './engine.ts';
import type { FromEngine, ToEngine } from './messages.ts';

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
    private readonly status: Extract<FromEngine, { type: 'status' }> = { type: 'status', time: 0, beat: 0, levels: [0, 0, 0, 0, 0, 0], load: 0, voices: 0, limiter: 1, run: 0 };
    private readonly step: Extract<FromEngine, { type: 'step' }> = { type: 'step', position: 0, played: 0, run: 0 };
    private blocks = 0;
    private busy = 0;
    private rendered = 0;

    constructor() {
        super();
        this.port.onmessage = ({ data }: MessageEvent<ToEngine>) => this.engine.handle(data);
        this.engine.onStep = (position, _clock, played) => {
            this.step.position = position;
            this.step.played = played;
            this.step.run = this.engine.run;
            this.port.postMessage(this.step);
        };
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
        const [left, right] = outputs[0], started = Date.now();
        this.engine.render(left, right);
        /* This clock only counts whole milliseconds, but over many blocks the average is right */
        this.busy += Date.now() - started;
        this.rendered += left.length;
        if (++this.blocks % REPORT_EVERY === 0) this.report(left.length);
        return true;
    }

    private report(blockLength: number): void {
        const { status, engine } = this;
        status.time = currentTime + blockLength / sampleRate;
        status.beat = engine.beat;
        status.run = engine.run;
        status.voices = 0;
        for (let i = 0; i < engine.tracks.length; i++) {
            status.levels[i] = engine.tracks[i].peak;
            engine.tracks[i].peak = 0;
            status.voices += engine.tracks[i].soundingVoices;
        }
        status.limiter = engine.limiter.gain;
        if (this.rendered > sampleRate) {
            status.load = this.busy / 1000 / (this.rendered / sampleRate);
            this.busy = this.rendered = 0;
        }
        this.port.postMessage(status);
    }
}

registerProcessor('humdrum', HumdrumProcessor);
