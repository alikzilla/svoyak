import type { Pack } from '@svoyak/shared';
import almatyAstana from '../../../data/packs/pack-almaty-astana.json';

/** Паки, с которыми сайт открывается впервые: чтобы было во что сыграть сразу. */
export const SEED_PACKS: Pack[] = [almatyAstana as unknown as Pack];
