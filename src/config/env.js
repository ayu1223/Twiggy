import { z } from 'zod';
const optionalUrl = z.string().url().or(z.literal('')).optional();
export const config = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: optionalUrl,
    LLM_BASE_URL: optionalUrl,
  })
  .parse(process.env);
