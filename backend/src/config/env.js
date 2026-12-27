import { z } from 'zod';
const optionalUrl = z.string().url().or(z.literal('')).optional();
export const config = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    FRONTEND_ORIGIN: z
      .string()
      .trim()
      .transform((value) => value.replace(/\/$/, ''))
      .refine((value) => {
        if (!value) return true;
        try {
          const url = new URL(value);
          return ['https:', 'http:'].includes(url.protocol) && url.origin === value;
        } catch {
          return false;
        }
      }, 'Use an HTTP(S) origin without a path')
      .optional(),
    DATABASE_URL: optionalUrl,
    LLM_BASE_URL: optionalUrl,
  })
  .parse(process.env);
