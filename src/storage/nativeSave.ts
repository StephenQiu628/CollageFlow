type Invoke = <T>(command: string, payload: Record<string, unknown> | ArrayBuffer) => Promise<T>

export function desktopInvoke(): Invoke | undefined {
  return (window as Window & { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__?.core?.invoke
}

// Stream originals in bounded binary chunks. The destination path is only known
// to the native dialog. False means the user dismissed the dialog.
export async function nativeSave(invoke: Invoke, file: Blob, name: string, signal?: AbortSignal) {
  let active = false
  try {
    signal?.throwIfAborted()
    active = await invoke<boolean>('begin_save', { name, size: file.size })
    if (!active) return false
    const chunk = 1024 * 1024
    for (let start = 0; start < file.size; start += chunk) {
      signal?.throwIfAborted()
      await invoke('save_part', await file.slice(start, start + chunk).arrayBuffer())
    }
    signal?.throwIfAborted()
    await invoke('end_save', { commit: true })
    return true
  } catch (e) {
    if (active) await invoke('end_save', { commit: false }).catch(() => {})
    throw e instanceof Error ? e : new Error(String(e))
  }
}
