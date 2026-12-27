/* Where the steps fall in time, and which of them play. Pure sums, no sound. */

import type { Condition } from './messages.ts';

/** Four steps to a beat */
export const STEPS_IN_BEAT = 4;

/** The beat on which a step starts. Steps come in pairs: the first is always on the
    grid, and swing says where in the pair the second falls. Half way (0.5) is straight. */
export function stepBeat(position: number, swing: number): number {
    const pair = Math.floor(position / 2);
    return (pair * 2 + (position % 2) * 2 * swing) / STEPS_IN_BEAT;
}

/** pass counts how often the pattern has gone round, from 0 */
export function conditionMet({ every, on }: Condition, pass: number): boolean {
    if (every === 0) return (pass === 0) === (on === 1);
    return pass % every === on - 1;
}
