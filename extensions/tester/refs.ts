/** Tester in the browser: the result card's entry and the read-back of test runs started in bash. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineEntry } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/**
 * The result of test run `run` (`command`, run in `cwd`), admitted once to each conversation that waited for it:
 * `passed` or `failed` with the shell's `exitCode`, its `log`, the failing test lines (vitest's `FAIL`/`×`, node's
 * `✖`), the last lines of the log and how long it ran. `reused` marks a pass delivered without a run: `at` when that
 * pass ran, `since` the short commit it was reused from when no test was affected since.
 */
export type TestResult = {
  run: string
  command: string
  cwd: string
  status: 'passed' | 'failed'
  exitCode: number
  log: string
  failed: string[]
  tail: string
  ms: number
  reused?: { at: number; since?: string }
  /** Why an earlier pass was not reused, when the selector failed. */
  note?: string
}
/** The `TestResult` above, as the input the waiting conversation reads. */
export const TestResultEntry = defineEntry<TestResult>('tester.result')

/** A test command an agent ran in bash with `testReason` instead of the `test` tool. */
export type Override = {
  conversation: ConversationId
  /** The conversation's agent definition, null for one without. */
  agent: string | null
  at: number
  cwd: string
  command: string
  reason: string
}

/** No arguments → the overrides, newest first, at most 200. */
export const OverridesAction = actionRef<null, Override[]>('tester', 'overrides')
