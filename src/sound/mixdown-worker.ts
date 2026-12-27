/* Runs the mixdown away from the page, so that nothing on the screen has to wait. */

import type { PageReply, PageRequest } from '../engine/messages.ts';
import { mixdown, type Library, type MixdownJob, type MixdownNews } from './mixdown.ts';

const tell = (news: MixdownNews): void => postMessage(news);

addEventListener('message', async ({ data: job }: MessageEvent<MixdownJob>) => {
    const waiting = new Map<number, (reply: PageReply) => void>();
    job.library.onmessage = ({ data }: MessageEvent<PageReply>) => {
        waiting.get(data.take)?.(data);
        waiting.delete(data.take);
    };
    const library: Library = (take, pages) => new Promise(resolve => {
        waiting.set(take, resolve);
        job.library.postMessage({ take, pages } satisfies PageRequest);
    });
    let shown = 0;
    try {
        const file = await mixdown(job, library, share => {
            if (share < shown + .01) return;
            shown = share;
            tell({ progress: share });
        });
        tell({ file });
    } catch (error) {
        /* Thrown outside the promise, so that the page hears about it */
        setTimeout(() => { throw error; });
    }
});
