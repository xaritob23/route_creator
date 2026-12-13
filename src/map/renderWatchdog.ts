/** Falls back if a rendering worker silently fails to start or stops responding. */
export function createRenderWatchdog(onTimeout: () => void, timeoutMs = 8000) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    arm() {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => { timer = undefined; onTimeout() }, timeoutMs)
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    },
  }
}
