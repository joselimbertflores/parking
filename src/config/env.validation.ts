import { z } from 'zod';

export const defaultInfractionPhotosDir = 'storage/uploads/infractions';

export const envValidationSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  SIMULATE_QR_PAYMENTS: z.enum(['true', 'false']).default('false'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.url({ protocol: /^https?$/ }),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  INFRACTION_PHOTOS_DIR: z.string().trim().min(1).default(defaultInfractionPhotosDir),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
});

export type EnvironmentVariables = z.infer<typeof envValidationSchema>;
