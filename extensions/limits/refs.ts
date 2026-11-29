/** Usage limits in the browser: the latest reading of each subscription's usage windows. Browser-safe. */
import { docRef } from '../../shared/extension-api.ts'

/** One usage window: its share used (0–100), its length (`seven_day`, `five_hour`, …) and when it resets (ms). */
export type Window = { name: string; used: number; resetsAt?: number; limited?: true }

/**
 * A subscription's latest reading (`at`, ms), with its plan when known. `error` names why the last refresh failed (a
 * fixed phrase or an HTTP status, never provider text); the windows are then those of the last good reading.
 */
export type Reading = { at: number; plan?: string; windows: Window[]; error?: string }

/** On conversation 1: the latest reading per provider (`claude-code`, `openai-codex`), and when Codex was last asked (ms). */
export type LimitsState = { readings: Record<string, Reading>; codexAskedAt?: number }

/** On conversation 1: the latest usage reading of each subscription. */
export const LimitsDoc = docRef<LimitsState>('limits.state')
