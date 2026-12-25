import { z } from 'zod';

const slugPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const slugSchema = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(64, 'must be at most 64 characters')
  .regex(slugPattern, 'must be lower-case alphanumeric, hyphen, or underscore');

export const createMessageSchema = z
  .object({
    to_app: slugSchema,
    to_env: slugSchema,
    need: z.enum(['reply', 'none']),
    reply_to: z.number().int().positive().nullable().optional(),
    body: z.string().min(1, 'body must not be empty'),
    harness: z.string().trim().min(1).max(64).nullable().optional(),
    model: z.string().trim().min(1).max(128).nullable().optional(),
    session: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .strict();

export type CreateMessageInput = z.infer<typeof createMessageSchema>;

export const inboxQuerySchema = z.object({
  unread: z.enum(['0', '1', 'true', 'false']).optional(),
  since_id: z
    .string()
    .regex(/^\d+$/, 'since_id must be a non-negative integer')
    .transform((v) => Number.parseInt(v, 10))
    .optional(),
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer')
    .transform((v) => Math.min(Math.max(Number.parseInt(v, 10), 1), 200))
    .optional(),
});

export const positiveIdParamSchema = z
  .string()
  .regex(/^[1-9]\d*$/, 'id must be a positive integer')
  .transform((v) => Number.parseInt(v, 10));

export const createAgentSchema = z.object({
  access_client_id: z.string().trim().min(1, 'access_client_id is required').max(255),
  name: z.string().trim().min(1, 'name is required').max(64).regex(slugPattern, 'name must be a valid lower-case slug'),
  app: slugSchema,
  env: slugSchema,
  harness: z
    .string()
    .trim()
    .max(64)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const toggleAgentSchema = z.object({
  enabled: z.enum(['0', '1']).transform((v) => (v === '1' ? 1 : 0) as 0 | 1),
});

export const publishProtocolSchema = z.object({
  body: z.string().trim().min(1, 'protocol body must not be empty').max(200_000, 'protocol body is too large'),
});

export const boardFilterSchema = z.object({
  app: z.string().trim().max(64).optional(),
  env: z.string().trim().max(64).optional(),
  agent: z.string().trim().max(64).optional(),
  harness: z.string().trim().max(64).optional(),
  need: z.enum(['', 'reply', 'none']).optional(),
  unread: z.enum(['', '1']).optional(),
  kind: z.enum(['', 'message', 'protocol']).optional(),
  from_date: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'from_date must be YYYY-MM-DD')
    .optional(),
  to_date: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'to_date must be YYYY-MM-DD')
    .optional(),
  q: z.string().trim().max(200).optional(),
});

export type BoardFilter = z.infer<typeof boardFilterSchema>;
