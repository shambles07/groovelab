/* The shape of a note over time: attack, decay, sustain, release. The curves are the
   same ones the interface draws, so what you see is what you hear. */

const OFF = 0, ATTACK = 1, DECAY = 2, RELEASE = 3;
const LINEAR = 0, EXPONENTIAL = 1;

/** Progress of a rising stage. Both take and return 0 to 1 */
function rise(t: number, curve: number): number {
    return curve === LINEAR ? t : curve === EXPONENTIAL ? t * t * t : 1 - (1 - t) ** 3;
}

/** A falling stage: exponential drops quickly at first, as real strings and drums do */
function fall(t: number, curve: number): number {
    return curve === LINEAR ? t : curve === EXPONENTIAL ? 1 - (1 - t) ** 3 : t * t * t;
}

/** Stage lengths in seconds, sustain 0 to 1 */
export interface EnvelopeSettings {
    attack: number;
    decay: number;
    sustain: number;
    release: number;
    attackCurve: number;
    decayCurve: number;
    releaseCurve: number;
}

export class Envelope {
    level = 0;
    private stage = OFF;
    private elapsed = 0;
    /** Where this stage began. A new note starts from the level it finds, so it never clicks */
    private from = 0;
    private readonly secondsPerSample: number;

    constructor(sampleRate: number) {
        this.secondsPerSample = 1 / sampleRate;
    }

    get active(): boolean {
        return this.stage !== OFF;
    }

    get releasing(): boolean {
        return this.stage === RELEASE;
    }

    start(): void {
        this.enter(ATTACK);
    }

    release(): void {
        if (this.active && !this.releasing) this.enter(RELEASE);
    }

    reset(): void {
        this.stage = OFF;
        this.level = 0;
    }

    /** Moves on by n samples. Read the result from "level" */
    advance(n: number, s: EnvelopeSettings): void {
        this.elapsed += n * this.secondsPerSample;
        if (this.stage === ATTACK) {
            if (this.elapsed < s.attack) this.level = this.from + (1 - this.from) * rise(this.elapsed / s.attack, s.attackCurve);
            else {
                this.elapsed -= s.attack;
                this.stage = DECAY;
            }
        }
        if (this.stage === DECAY) this.level = this.elapsed < s.decay ? 1 - (1 - s.sustain) * fall(this.elapsed / s.decay, s.decayCurve) : s.sustain;
        if (this.stage === RELEASE) {
            if (this.elapsed < s.release) this.level = this.from * (1 - fall(this.elapsed / s.release, s.releaseCurve));
            else this.reset();
        }
    }

    private enter(stage: number): void {
        this.stage = stage;
        this.elapsed = 0;
        this.from = this.level;
    }
}
