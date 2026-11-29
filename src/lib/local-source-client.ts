import {canUseXHR, localSourceAvailableAtom, localSourceRootAtom} from '../app-state'
import {SourceLanguage} from './source-attribution'

export const LOCAL_SOURCE_ROOT_STORAGE_KEY = 'speedscope.localSourceRoot'

export interface LocalSourceConfig {
  available: true
  sourceRoot: string | null
  cliConfigured: boolean
  fileCount: number
}

export interface ResolveCandidate {
  relativePath: string
  line: number | null
  score: number
}

export interface ResolvedSourceFile {
  relativePath: string
  absolutePath: string
  language: SourceLanguage
  content: string
  totalLines: number
  resolvedLine: number | null
  matchKind: 'path' | 'symbol'
}

export type ResolveResponse =
  | {status: 'no_root'}
  | {status: 'not_found'; candidates: ResolveCandidate[]}
  | {status: 'found'; match: ResolvedSourceFile; candidates: ResolveCandidate[]}

let probePromise: Promise<LocalSourceConfig | null> | null = null
const resolveCache = new Map<string, ResolveResponse>()

function clearResolveCache() {
  resolveCache.clear()
}

export async function probeLocalSourceServer(): Promise<LocalSourceConfig | null> {
  if (!canUseXHR) {
    return null
  }
  if (probePromise) {
    return probePromise
  }

  probePromise = (async () => {
    try {
      const res = await fetch('/api/local-source/config', {
        method: 'GET',
        cache: 'no-store',
      })
      if (!res.ok) {
        return null
      }
      const data = await res.json()
      if (!data || data.available !== true) {
        return null
      }

      const config = data as LocalSourceConfig
      localSourceAvailableAtom.set(true)

      if (config.sourceRoot) {
        localSourceRootAtom.set(config.sourceRoot)
        return config
      }

      try {
        const savedRoot = window.localStorage.getItem(LOCAL_SOURCE_ROOT_STORAGE_KEY)
        if (savedRoot) {
          const restored = await setLocalSourceRoot(savedRoot)
          if (restored.config) {
            return restored.config
          }
        }
      } catch {
        // Ignore localStorage failures
      }

      localSourceRootAtom.set(null)
      return config
    } catch {
      return null
    }
  })()

  return probePromise
}

export async function setLocalSourceRoot(
  sourceRoot: string | null,
): Promise<{config?: LocalSourceConfig; error?: string}> {
  if (!canUseXHR) {
    return {error: 'Local source server is unavailable'}
  }
  try {
    const res = await fetch('/api/local-source/config', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({sourceRoot}),
    })
    const data = await res.json()
    if (!res.ok) {
      return {error: data?.error || 'Failed to update source root'}
    }
    const config = data as LocalSourceConfig
    clearResolveCache()
    localSourceRootAtom.set(config.sourceRoot)
    try {
      if (config.sourceRoot) {
        window.localStorage.setItem(LOCAL_SOURCE_ROOT_STORAGE_KEY, config.sourceRoot)
      } else {
        window.localStorage.removeItem(LOCAL_SOURCE_ROOT_STORAGE_KEY)
      }
    } catch {
      // Ignore storage errors
    }
    return {config}
  } catch (err) {
    return {error: err instanceof Error ? err.message : 'Network error'}
  }
}

export async function refreshLocalSourceIndex(): Promise<LocalSourceConfig | null> {
  if (!canUseXHR) return null
  try {
    const res = await fetch('/api/local-source/refresh', {
      method: 'POST',
    })
    if (!res.ok) return null
    const config = (await res.json()) as LocalSourceConfig
    clearResolveCache()
    localSourceRootAtom.set(config.sourceRoot)
    return config
  } catch {
    return null
  }
}

export async function resolveLocalSource(params: {
  file?: string
  name: string
  line?: number
  contextFiles?: string[]
}): Promise<ResolveResponse> {
  const root = localSourceRootAtom.get()
  if (!root) {
    return {status: 'no_root'}
  }
  const cacheKey = JSON.stringify([
    root,
    params.file || '',
    params.name,
    params.line ?? null,
    params.contextFiles || [],
  ])
  const cached = resolveCache.get(cacheKey)
  if (cached) {
    return cached
  }

  const res = await fetch('/api/local-source/resolve', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(params),
  })
  if (!res.ok) {
    return {status: 'not_found', candidates: []}
  }
  const data = (await res.json()) as ResolveResponse
  if (resolveCache.size > 200) {
    clearResolveCache()
  }
  resolveCache.set(cacheKey, data)
  return data
}

export async function fetchLocalSourceFile(
  relativePath: string,
  line?: number | null,
): Promise<ResolvedSourceFile | null> {
  if (!canUseXHR) return null
  const qs = new URLSearchParams({path: relativePath})
  if (line != null) {
    qs.set('line', String(line))
  }
  const res = await fetch(`/api/local-source/file?${qs.toString()}`, {
    method: 'GET',
    cache: 'no-store',
  })
  if (!res.ok) return null
  return (await res.json()) as ResolvedSourceFile
}
