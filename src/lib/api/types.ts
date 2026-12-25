/**
 * The API's response shapes, generated from openapi/openapi.json by
 * `pnpm api:generate`. Name them from here rather than writing them out, so a
 * field the API renames fails the typecheck where it is read.
 */
import type { components } from './schema'

export type ApiSchemas = components['schemas']
