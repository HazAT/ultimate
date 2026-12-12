/** Launcher's instance lifecycle actions, shared with the browser. */
import { actionRef } from '../../shared/extension-api.ts'

/** Use a directory that exists, initialize a new one, or clone a Git repository. */
export type StartMode = 'existing' | 'new' | 'clone'

/** An existing project directory with no running instance. */
export type StoppedProject = { name: string; root: string; home: string; openedAt?: number }

/** A launch destination from the local machine and user-configured remotes. */
export type LauncherMachine = { name: string; current: boolean }

/** Launcher settings and available destinations on the responding machine. */
export type LauncherConfig = {
  projectsDir: string
  driver: string
  allowRemote: boolean
  machines: LauncherMachine[]
}

/** Prepare and start a project on this machine or a configured remote. */
export type StartArgs = {
  mode: StartMode
  path?: string
  name?: string
  url?: string
  preTrust?: boolean
  prompt?: string
  machine?: string
  remote?: boolean
}

/** The ready instance and the outcome of optional initial prompt delivery. */
export type LaunchedInstance = {
  name: string
  root: string
  url: string
  tailnetPort?: number
  machine?: string
  alreadyRunning?: boolean
  promptSent?: boolean
  promptError?: string
}

/** Start a known project's instance by its root. */
export type WakeArgs = { root: string; machine?: string; remote?: boolean }

/** Stop a running project by root or URL; stopping the responding instance requires `self`. */
export type StopArgs = {
  root?: string
  url?: string
  self?: boolean
  machine?: string
  remote?: boolean
}

/** The targeted instance's name and whether the stop was accepted. */
export type StopResult = { stopped: boolean; name: string }

/** Swap a running project's core, or replace its supervisor with `hard`. */
export type RestartArgs = {
  root?: string
  url?: string
  hard?: boolean
  machine?: string
  remote?: boolean
}

/** The targeted instance and the level at which restart was accepted. */
export type RestartResult = { restarted: boolean; mode: 'core' | 'supervisor'; name: string }

/** No arguments → effective local launcher configuration and machine choices. */
export const ConfigAction = actionRef<null, LauncherConfig>('launcher', 'config')
/** No arguments → existing stopped projects, most recently opened first. */
export const StoppedAction = actionRef<null, StoppedProject[]>('launcher', 'stopped')
/** `StartArgs` → the ready instance after preparing and launching its directory. */
export const StartAction = actionRef<StartArgs, LaunchedInstance>('launcher', 'start')
/** `WakeArgs` → the ready instance for a known project directory. */
export const WakeAction = actionRef<WakeArgs, LaunchedInstance>('launcher', 'wake')
/** `StopArgs` → whether stop was accepted and which project it targets. */
export const StopAction = actionRef<StopArgs, StopResult>('launcher', 'stop')
/** `RestartArgs` → whether restart was accepted and at what level. */
export const RestartAction = actionRef<RestartArgs, RestartResult>('launcher', 'restart')
