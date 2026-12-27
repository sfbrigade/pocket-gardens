import { z } from 'zod';

import { observations } from '#lib/maintenance-policy.js';

export const distinctOptions = (schema) => z.array(schema).refine(
  (values) => new Set(values).size === values.length,
  'Choose each option once'
);

export const ObservationsSchema = distinctOptions(z.enum(observations)).refine(
  (values) => !values.includes('Nothing stood out') || values.length === 1,
  'Nothing stood out cannot be combined with other observations'
);
