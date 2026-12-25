import { loadService } from '../../../libs/platform/src/index.ts';

export const keys = loadService(new URL('../proto/keys.proto', import.meta.url), 'magntre.platform.v1.KeyService');
