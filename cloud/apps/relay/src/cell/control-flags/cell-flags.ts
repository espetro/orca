import { z } from 'zod'
import type { ControlFlagParse } from './relay-control-flag-channel.js'

// Every switch defaults to off. A newer writer may name flags this image lacks, so unknown
// keys are dropped; a known key with a bad value voids the object.
export type CellFlags = {
  readinessLocal: boolean
  // `enforce` admits a hello on a valid lease alone; only reserve mode reads it.
  ticketCheck: 'off' | 'shadow' | 'enforce'
  // Off restores Node's default: any unhandled rejection ends the process (#26817 reverted).
  rejectionFence: boolean
  // Past statement_timeout before a lost reply ends its connection; absent keeps the boot value.
  readTimeoutMarginMs?: number
  // Step 5: `reserve` admits booked and recently seated hosts without the database.
  admitMode: 'db' | 'reserve'
  // Bookings per second this cell accepts; absent means its region's default.
  intakePerSec?: number
  // Answers a director's dry-run booking check; off, the reserve endpoint is inert in db mode.
  reserveDryRun: boolean
  // Flip-back leases in flight at once; absent is a third of the pool. Speeds up one cell.
  reregisterInFlight?: number
  // Step 6: `memory` resumes paired phones from one device read; it acts only in reserve mode.
  phonePath: 'db' | 'memory'
  // Reserve cells the dead-man may hold in db at once, fleet-wide; absent trips with no limit.
  deadManTripSlots?: number
}

export const CELL_FLAG_DEFAULTS: CellFlags = {
  readinessLocal: false,
  ticketCheck: 'off',
  rejectionFence: true,
  admitMode: 'db',
  reserveDryRun: false,
  phonePath: 'db'
}

export const READ_TIMEOUT_MARGIN_MIN_MS = 1_000
export const READ_TIMEOUT_MARGIN_MAX_MS = 60_000

// Until E-pre measures each cell's accept rate (S3 §4.2).
export function defaultIntakePerSec(region: string | undefined): number {
  return region === 'asia-east2' ? 2 : 5
}

export const CELL_FLAGS_APPLIED_EVENT = 'orca_relay_cell_flags_applied'

const CellFlagsSchema = z.object({
  readinessLocal: z.boolean().default(CELL_FLAG_DEFAULTS.readinessLocal),
  ticketCheck: z.enum(['off', 'shadow', 'enforce']).default(CELL_FLAG_DEFAULTS.ticketCheck),
  rejectionFence: z.boolean().default(CELL_FLAG_DEFAULTS.rejectionFence),
  readTimeoutMarginMs: z
    .number()
    .int()
    .min(READ_TIMEOUT_MARGIN_MIN_MS)
    .max(READ_TIMEOUT_MARGIN_MAX_MS)
    .optional(),
  admitMode: z.enum(['db', 'reserve']).default(CELL_FLAG_DEFAULTS.admitMode),
  intakePerSec: z.number().positive().max(1_000).optional(),
  reserveDryRun: z.boolean().default(CELL_FLAG_DEFAULTS.reserveDryRun),
  reregisterInFlight: z.number().int().min(1).max(16).optional(),
  phonePath: z.enum(['db', 'memory']).default(CELL_FLAG_DEFAULTS.phonePath),
  deadManTripSlots: z.number().int().min(0).max(64).optional()
})
const KNOWN_FLAG_KEYS = new Set(Object.keys(CellFlagsSchema.shape))

export type SupportedCellFlag =
  | { type: 'boolean' }
  | { type: 'enum'; values: string[] }
  | { type: 'number'; min?: number; max?: number; integer?: boolean }

// Parsed, never offered: ticketCheck=enforce has no step that turns it on yet.
const UNOFFERED_FLAG_VALUES: Record<string, string[]> = { ticketCheck: ['enforce'] }

// The schema classes are read through their shape instead of `instanceof`: a native build keeps
// zod's class identity across the module boundary, and a kind check needs none of it.
type FlagSchemaView = z.core.$ZodType & {
  removeDefault?: () => z.core.$ZodType
  unwrap?: () => z.core.$ZodType
  options?: readonly string[]
  minValue?: number | null
  maxValue?: number | null
  isInt?: boolean
}

function flagSchemaKind(value: z.core.$ZodType): string {
  return value._zod.def.type
}

function unwrapFlagSchema(value: FlagSchemaView): FlagSchemaView {
  const unwrap = flagSchemaKind(value) === 'default' ? value.removeDefault : value.unwrap
  return unwrap === undefined ? value : (unwrap.call(value) as FlagSchemaView)
}

// Derive supported flags from schema so tooling refuses values the cell would drop or invalidate before writing.
export function supportedCellFlags(): Record<string, SupportedCellFlag> {
  const supported: Record<string, SupportedCellFlag> = {}
  for (const [key, field] of Object.entries(CellFlagsSchema.shape)) {
    let inner: FlagSchemaView = field
    while (flagSchemaKind(inner) === 'default' || flagSchemaKind(inner) === 'optional') {
      inner = unwrapFlagSchema(inner)
    }
    const kind = flagSchemaKind(inner)
    if (kind === 'boolean') {
      supported[key] = { type: 'boolean' }
    }
    else if (kind === 'enum') {
      const unoffered = UNOFFERED_FLAG_VALUES[key] ?? []
      const options = inner.options ?? []
      supported[key] = {
        type: 'enum',
        values: options.filter(
          (value): value is string => typeof value === 'string' && !unoffered.includes(value)
        )
      }
    }
    else if (kind === 'number') {
      const min = inner.minValue ?? null
      const max = inner.maxValue ?? null
      supported[key] = {
        type: 'number',
        ...(min === null ? {} : { min }),
        ...(max === null ? {} : { max }),
        ...(inner.isInt ? { integer: true } : {})
      }
    }
  }
  return supported
}

export function cellFlagObjectName(cellId: string): string {
  return `cells/${cellId}.json`
}

export function cellFlagParser(cellId: string): ControlFlagParse<CellFlags> {
  const ObjectSchema = z.object({
    v: z.literal(1),
    cellId: z.literal(cellId),
    flags: CellFlagsSchema
  })
  return (body) => {
    const parsed = ObjectSchema.safeParse(body)
    if (!parsed.success) return null
    const named = body !== null && typeof body === 'object' && 'flags' in body ? body.flags : {}
    const ignoredKeys =
      named !== null && typeof named === 'object'
        ? Object.keys(named).filter((key) => !KNOWN_FLAG_KEYS.has(key)).sort()
        : []
    return { flags: parsed.data.flags, ignoredKeys }
  }
}
