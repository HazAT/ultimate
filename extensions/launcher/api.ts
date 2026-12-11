/** Launcher lets another extension supply the process manager for Ultimate instances. */
import { defineApi } from '../../shared/extension-api.ts'

/** The project rail can show launcher controls when Projects is enabled. */
export const wants = ['projects']

/** Paths and optional overrides for starting an instance. */
export type InstanceStartOptions = {
  /** Canonical project directory. */
  projectRoot: string
  /** The project's Ultimate state directory. */
  home: string
  /** The installation containing `bin/ultimate.ts`. */
  ultimateRoot: string
  /** Requested loopback port, or the supervisor's default if omitted. */
  port?: number
  /** Additional environment variables for the child process. */
  env?: Record<string, string>
}

/** Identifies the running instance to shut down. */
export type InstanceStopOptions = {
  /** Canonical project directory. */
  projectRoot: string
  /** The project's Ultimate state directory. */
  home: string
  /** Supervisor PID from project discovery, if known. Verify it before signalling. */
  pid?: number
  /** Discovered URL of the running instance, if known. */
  url?: string
}

/** Start options plus the discovered PID and URL of the instance to replace. */
export type InstanceRestartOptions = InstanceStartOptions & Pick<InstanceStopOptions, 'pid' | 'url'>

/** Manages Ultimate supervisors; Launcher verifies HTTP readiness independently. */
export interface InstanceDriverService {
  /** Short process-manager name shown in Launcher. */
  name?: string
  /** Start a supervisor for the project. */
  start(options: InstanceStartOptions): Promise<void>
  /** Shut down the project's supervisor and wait for it to leave. */
  stop(options: InstanceStopOptions): Promise<void>
  /** Replace the supervisor without depending on the old instance surviving the shutdown. */
  restart?(options: InstanceRestartOptions): Promise<void>
}

/** Implement in a custom extension to replace Launcher's built-in detached supervisor driver. */
export const InstanceDriver = defineApi<InstanceDriverService>()('launcher.driver')
