import { info } from '#lib/server/legal.ts';

export const load = () => ({ doc: info('privacy-audit', 'Privacy audit') });
