import { createContext, useContext } from 'solid-js'
import type { Accessor } from 'solid-js'

export const SurfaceActive = createContext<Accessor<boolean>>(() => true)

/** Whether the surrounding surface is currently shown on screen (always `true` outside a surface). */
export const useSurfaceActive = () => useContext(SurfaceActive)
