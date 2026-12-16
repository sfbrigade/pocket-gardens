import { readFile } from 'node:fs/promises';
import YAML from 'yaml';

const { services } = YAML.parse(await readFile(new URL('../../compose.yml', import.meta.url), 'utf8'));

export const postgresImage = services.db.image;
export const storageImage = services.storage.image;
