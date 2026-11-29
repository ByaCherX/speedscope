import {h, Fragment} from 'preact'
import {memo} from 'preact/compat'
import {useCallback, useEffect, useMemo, useRef, useState} from 'preact/hooks'
import {StyleSheet, css} from 'aphrodite'
import {TimeFormat, localSourceRootAtom} from '../app-state'
import {useAtom} from '../lib/atom'
import {HeatLevel, ProcessedCallTreeNode} from '../lib/call-tree-processor'
import {
  ResolveCandidate,
  ResolvedSourceFile,
  fetchLocalSourceFile,
  refreshLocalSourceIndex,
  resolveLocalSource,
  setLocalSourceRoot,
} from '../lib/local-source-client'
import {Profile} from '../lib/profile'
import {
  LineCostAttribution,
  SyntaxTokenType,
  computeLineAttribution,
  findFunctionRange,
  tokenizeLine,
} from '../lib/source-attribution'
import {formatPercent} from '../lib/utils'
import {ArrowLeftIcon, CloseIcon, FolderIcon, RefreshIcon} from './icons'
import {Duration, FontFamily, FontSize, commonStyle} from './style'
import {Theme, useTheme, withTheme} from './themes/theme'

interface SourceCodePanelProps {
  profile: Profile
  denominator: number
  selectedNode: ProcessedCallTreeNode | null
  timeFormat: TimeFormat
  canGoBack: boolean
  onGoBack: () => void
  onSelectCallSiteNode: (childNode: ProcessedCallTreeNode) => void
  onInspectInSandwich: () => void
  onJumpToLeftHeavy: () => void
  onClosePanel: () => void
}

function getHeatColor(theme: Theme, level: HeatLevel): string {
  switch (level) {
    case 'high':
      return theme.heatHighColor
    case 'medium':
      return theme.heatMediumColor
    case 'low':
      return theme.heatLowColor
    case 'muted':
      return theme.heatMutedColor
  }
}

function collectContextFiles(node: ProcessedCallTreeNode): string[] {
  const files: string[] = []
  const seen = new Set<string>()
  const add = (f?: string) => {
    if (f && !seen.has(f)) {
      seen.add(f)
      files.push(f)
    }
  }
  add(node.node.frame.file)
  if (node.node.parent) {
    add(node.node.parent.frame.file)
  }
  for (const child of node.visibleChildren.slice(0, 6)) {
    add(child.node.frame.file)
  }
  return files
}

function getTokenColor(type: SyntaxTokenType, theme: Theme): string | undefined {
  switch (type) {
    case 'keyword':
      return '#C792EA'
    case 'string':
      return '#98C379'
    case 'comment':
      return theme.fgSecondaryColor
    case 'number':
      return '#F78C6C'
    case 'function':
      return theme.appCodeColor
    case 'decorator':
      return '#E5C07B'
    case 'plain':
      return undefined
  }
}

function buildLineTooltip(
  attr: LineCostAttribution,
  profile: Profile,
  denominator: number,
): string {
  const pct = formatPercent((100 * attr.totalWeight) / (denominator || 1))
  const totalStr = profile.formatValue(attr.totalWeight)
  const parts: string[] = []
  if (attr.kind === 'exact') {
    parts.push(`Exact sample line: ${totalStr} (${pct})`)
    if (attr.selfWeight > 0) {
      parts.push(`Self: ${profile.formatValue(attr.selfWeight)}`)
    }
  } else if (attr.kind === 'header') {
    parts.push(`Selected call: ${totalStr} (${pct})`)
    parts.push(`Self: ${profile.formatValue(attr.selfWeight)}`)
  } else {
    parts.push(`Call-site attribution: ${totalStr} (${pct})`)
  }

  if (attr.callSites.length > 0) {
    parts.push('Calls (click to jump):')
    for (const cs of attr.callSites) {
      parts.push(`  • ${cs.name}: ${profile.formatValue(cs.weight)}`)
    }
  }
  return parts.join('\n')
}

export const SourceCodePanel = memo(
  ({
    profile,
    denominator,
    selectedNode,
    timeFormat,
    canGoBack,
    onGoBack,
    onSelectCallSiteNode,
    onInspectInSandwich,
    onJumpToLeftHeavy,
    onClosePanel,
  }: SourceCodePanelProps) => {
    const theme = useTheme()
    const style = getStyle(theme)
    const sourceRoot = useAtom(localSourceRootAtom)

    const [rootInput, setRootInput] = useState(sourceRoot || '')
    const [rootError, setRootError] = useState<string | null>(null)
    const [isUpdatingRoot, setIsUpdatingRoot] = useState(false)

    const [loading, setLoading] = useState(false)
    const [resolveStatus, setResolveStatus] = useState<'idle' | 'no_root' | 'not_found' | 'found'>(
      'idle',
    )
    const [resolvedFile, setResolvedFile] = useState<ResolvedSourceFile | null>(null)
    const [candidates, setCandidates] = useState<ResolveCandidate[]>([])
    const [resolveEpoch, setResolveEpoch] = useState(0)

    const codeBodyRef = useRef<HTMLDivElement | null>(null)
    const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map())

    useEffect(() => {
      setRootInput(sourceRoot || '')
    }, [sourceRoot])

    const handleApplyRoot = useCallback(
      async (ev?: Event) => {
        if (ev) ev.preventDefault()
        setIsUpdatingRoot(true)
        setRootError(null)
        const trimmed = rootInput.trim()
        const result = await setLocalSourceRoot(trimmed || null)
        setIsUpdatingRoot(false)
        if (result.error) {
          setRootError(result.error)
        } else {
          setResolveEpoch(e => e + 1)
        }
      },
      [rootInput],
    )

    const handleRefreshIndex = useCallback(async () => {
      setIsUpdatingRoot(true)
      setRootError(null)
      await refreshLocalSourceIndex()
      setIsUpdatingRoot(false)
      setResolveEpoch(e => e + 1)
    }, [])

    useEffect(() => {
      if (!selectedNode) {
        setResolveStatus('idle')
        setResolvedFile(null)
        setCandidates([])
        return
      }
      if (!sourceRoot) {
        setResolveStatus('no_root')
        setResolvedFile(null)
        setCandidates([])
        return
      }

      let cancelled = false
      setLoading(true)
      const frame = selectedNode.node.frame
      const contextFiles = collectContextFiles(selectedNode)

      resolveLocalSource({
        file: frame.file,
        name: frame.name,
        line: frame.line,
        contextFiles,
      })
        .then(res => {
          if (cancelled) return
          setLoading(false)
          if (res.status === 'found') {
            setResolveStatus('found')
            setResolvedFile(res.match)
            setCandidates(res.candidates)
          } else if (res.status === 'no_root') {
            setResolveStatus('no_root')
            setResolvedFile(null)
            setCandidates([])
          } else {
            setResolveStatus('not_found')
            setResolvedFile(null)
            setCandidates(res.candidates)
          }
        })
        .catch(() => {
          if (cancelled) return
          setLoading(false)
          setResolveStatus('not_found')
          setResolvedFile(null)
          setCandidates([])
        })

      return () => {
        cancelled = true
      }
    }, [selectedNode, sourceRoot, resolveEpoch])

    const handleCandidateChange = useCallback(
      async (ev: Event) => {
        const target = ev.currentTarget as HTMLSelectElement
        const relPath = target.value
        if (!relPath) return
        const cand = candidates.find(c => c.relativePath === relPath)
        setLoading(true)
        const fileData = await fetchLocalSourceFile(relPath, cand?.line ?? null)
        setLoading(false)
        if (fileData) {
          setResolvedFile(fileData)
        }
      },
      [candidates],
    )

    const lines = useMemo(() => {
      if (!resolvedFile) return []
      return resolvedFile.content.split(/\r?\n/)
    }, [resolvedFile])

    const functionRange = useMemo(() => {
      if (!resolvedFile || !selectedNode) return null
      return findFunctionRange(
        lines,
        resolvedFile.resolvedLine,
        resolvedFile.language,
        selectedNode.node.frame.name,
      )
    }, [lines, resolvedFile, selectedNode])

    const lineAttribution = useMemo(() => {
      if (!resolvedFile || !selectedNode) return new Map<number, LineCostAttribution>()
      return computeLineAttribution({
        lines,
        language: resolvedFile.language,
        resolvedRelativePath: resolvedFile.relativePath,
        profile,
        selectedNode,
        denominator,
        functionRange,
      })
    }, [lines, resolvedFile, profile, selectedNode, denominator, functionRange])

    useEffect(() => {
      if (!resolvedFile) return
      const targetLine = resolvedFile.resolvedLine ?? functionRange?.startLine ?? null
      if (targetLine == null) return
      requestAnimationFrame(() => {
        const el = lineRefs.current.get(targetLine)
        if (el) {
          el.scrollIntoView({block: 'center'})
        }
      })
    }, [resolvedFile, functionRange?.startLine])

    const selectedFrame = selectedNode?.node.frame || null

    return (
      <div className={css(style.panel, commonStyle.vbox)}>
        <form className={css(style.rootBar)} onSubmit={handleApplyRoot}>
          <span className={css(style.rootIcon)} title="Target project source directory">
            <FolderIcon size={14} />
          </span>
          <input
            type="text"
            className={css(style.rootInput)}
            value={rootInput}
            placeholder="Source code directory (e.g., C:\projects\app)"
            onInput={ev => setRootInput((ev.currentTarget as HTMLInputElement).value)}
          />
          <button
            type="submit"
            className={css(style.smallButton)}
            disabled={isUpdatingRoot}
            title="Apply source root directory"
          >
            Apply
          </button>
          {sourceRoot && (
            <button
              type="button"
              className={css(style.iconButton)}
              onClick={handleRefreshIndex}
              disabled={isUpdatingRoot}
              title="Re-index files on disk"
            >
              <RefreshIcon size={13} />
            </button>
          )}
          <button
            type="button"
            className={css(style.iconButton)}
            onClick={onClosePanel}
            title="Close source panel"
          >
            <CloseIcon size={13} />
          </button>
        </form>

        {rootError && <div className={css(style.errorBanner)}>{rootError}</div>}

        {selectedNode && selectedFrame && (
          <div className={css(style.frameHeader)}>
            <div className={css(style.frameHeaderTop)}>
              <div className={css(style.frameTitleGroup)}>
                <button
                  type="button"
                  className={css(style.iconButton, !canGoBack && style.iconButtonDisabled)}
                  onClick={onGoBack}
                  disabled={!canGoBack}
                  title="Go back to previous function"
                >
                  <ArrowLeftIcon size={13} />
                </button>
                <span className={css(style.frameTitle)} title={selectedFrame.name}>
                  {selectedFrame.name}
                </span>
              </div>
              <div className={css(style.frameActions)}>
                <button
                  type="button"
                  className={css(style.smallButton)}
                  onClick={onInspectInSandwich}
                >
                  Sandwich
                </button>
                <button
                  type="button"
                  className={css(style.smallButton)}
                  onClick={onJumpToLeftHeavy}
                >
                  Left Heavy
                </button>
              </div>
            </div>

            <div className={css(style.metricsRow)}>
              <span className={css(style.metricItem)}>
                <span className={css(style.metricLabel)}>This Total:</span>
                <span className={css(style.metricValue)}>
                  {profile.formatValue(selectedNode.totalWeight)} (
                  {formatPercent(selectedNode.proportion * 100)})
                </span>
              </span>
              <span className={css(style.metricItem)}>
                <span className={css(style.metricLabel)}>This Self:</span>
                <span className={css(style.metricValue)}>
                  {profile.formatValue(selectedNode.selfWeight)} (
                  {formatPercent(selectedNode.selfProportion * 100)})
                </span>
              </span>
              <span className={css(style.metricItem)}>
                <span className={css(style.metricLabel)}>All Total:</span>
                <span className={css(style.metricValue)}>
                  {profile.formatValue(selectedFrame.getTotalWeight())} (
                  {formatPercent((100 * selectedFrame.getTotalWeight()) / (denominator || 1))})
                </span>
              </span>
              <span className={css(style.metricItem)}>
                <span className={css(style.metricLabel)}>All Self:</span>
                <span className={css(style.metricValue)}>
                  {profile.formatValue(selectedFrame.getSelfWeight())} (
                  {formatPercent((100 * selectedFrame.getSelfWeight()) / (denominator || 1))})
                </span>
              </span>
            </div>

            {resolvedFile && (
              <div className={css(style.fileMetaRow)}>
                <span className={css(style.filePath)} title={resolvedFile.absolutePath}>
                  {resolvedFile.relativePath}
                  {resolvedFile.resolvedLine != null ? `:${resolvedFile.resolvedLine}` : ''}
                </span>
                <span className={css(style.matchBadge)}>
                  {resolvedFile.matchKind === 'path' ? 'Path match' : 'Symbol match'}
                </span>
                {candidates.length > 1 && (
                  <select
                    className={css(style.candidateSelect)}
                    value={resolvedFile.relativePath}
                    onChange={handleCandidateChange}
                    title="Switch matched candidate file"
                  >
                    {candidates.map(cand => (
                      <option key={cand.relativePath} value={cand.relativePath}>
                        {cand.relativePath}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        )}

        <div ref={codeBodyRef} className={css(style.codeBody)}>
          {!selectedNode ? (
            <div className={css(style.emptyState)}>
              <div className={css(style.emptyTitle)}>Source Code Performance View</div>
              <div className={css(style.emptyHint)}>
                Select a function from the Call Tree on the left to inspect the performance cost
                of its source code lines.
              </div>
            </div>
          ) : loading ? (
            <div className={css(style.emptyState)}>
              <div className={css(style.emptyHint)}>Resolving source file…</div>
            </div>
          ) : resolveStatus === 'no_root' ? (
            <div className={css(style.emptyState)}>
              <div className={css(style.emptyTitle)}>Project Source Directory Not Selected</div>
              <div className={css(style.emptyHint)}>
                Enter the full path to the target project folder in the field above (e.g.,{' '}
                <code>C:\Users\...\project</code>) or start the server with{' '}
                <code>--source-root &lt;dir&gt;</code>.
              </div>
            </div>
          ) : resolveStatus === 'not_found' || !resolvedFile ? (
            <div className={css(style.emptyState)}>
              <div className={css(style.emptyTitle)}>Source File Not Found</div>
              <div className={css(style.emptyHint)}>
                <div>
                  Searched frame: <code>{selectedFrame?.name}</code>
                </div>
                {selectedFrame?.file && (
                  <div>
                    Profile path: <code>{selectedFrame.file}</code>
                  </div>
                )}
                <div style={{marginTop: 6}}>
                  This function may belong to system or library code outside the target directory.
                </div>
              </div>
            </div>
          ) : (
            <div className={css(style.codeLines)}>
              {lines.map((lineText, idx) => {
                const lineNum = idx + 1
                const attr = lineAttribution.get(lineNum)
                const inFunction =
                  functionRange != null &&
                  lineNum >= functionRange.startLine &&
                  lineNum <= functionRange.endLine
                const isTargetLine =
                  resolvedFile.resolvedLine === lineNum || functionRange?.startLine === lineNum
                const heatColor = attr ? getHeatColor(theme, attr.heatLevel) : undefined
                const hasCallSites = (attr?.callSites.length ?? 0) > 0
                const primaryCallSite = hasCallSites ? attr!.callSites[0] : null

                const costLabel = attr
                  ? timeFormat === 'proportion'
                    ? formatPercent(attr.proportion * 100)
                    : profile.formatValue(attr.totalWeight)
                  : null

                const tokens = tokenizeLine(lineText, resolvedFile.language)

                return (
                  <div
                    key={lineNum}
                    ref={el => {
                      if (el) lineRefs.current.set(lineNum, el)
                      else lineRefs.current.delete(lineNum)
                    }}
                    className={css(
                      style.codeLineRow,
                      inFunction && style.codeLineInFunction,
                      isTargetLine && style.codeLineTarget,
                      attr?.heatLevel === 'high' && style.codeLineHeatHigh,
                      attr?.heatLevel === 'medium' && style.codeLineHeatMedium,
                      hasCallSites && style.codeLineClickable,
                    )}
                    title={attr ? buildLineTooltip(attr, profile, denominator) : undefined}
                    onClick={() => {
                      if (primaryCallSite) {
                        onSelectCallSiteNode(primaryCallSite.node)
                      }
                    }}
                  >
                    <div className={css(style.gutterCost)}>
                      {attr && costLabel && heatColor && (
                        <Fragment>
                          <span className={css(style.gutterCostText)} style={{color: heatColor}}>
                            {costLabel}
                          </span>
                          <div className={css(style.gutterBarTrack)}>
                            <div
                              className={css(style.gutterBarFill)}
                              style={{
                                width: `${Math.min(100, attr.proportion * 100)}%`,
                                backgroundColor: heatColor,
                              }}
                            />
                          </div>
                        </Fragment>
                      )}
                    </div>

                    <div className={css(style.gutterLineNum)}>{lineNum}</div>

                    <div className={css(style.codeText)}>
                      {tokens.length === 0
                        ? '\u00A0'
                        : tokens.map((tok, tIdx) => {
                            const color = getTokenColor(tok.type, theme)
                            const tokenStyle: {[key: string]: string | number} | undefined = color
                              ? tok.type === 'comment'
                                ? {color, fontStyle: 'italic'}
                                : {color}
                              : undefined
                            return (
                              <span key={tIdx} style={tokenStyle}>
                                {tok.text}
                              </span>
                            )
                          })}
                    </div>

                    {primaryCallSite && (
                      <button
                        type="button"
                        className={css(style.callSiteJumpBadge)}
                        onClick={ev => {
                          ev.stopPropagation()
                          onSelectCallSiteNode(primaryCallSite.node)
                        }}
                        title={`Jump to ${primaryCallSite.name} in Call Tree`}
                      >
                        →{' '}
                        {timeFormat === 'proportion'
                          ? formatPercent((100 * primaryCallSite.weight) / (denominator || 1))
                          : profile.formatValue(primaryCallSite.weight)}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    )
  },
)

const getStyle = withTheme(theme =>
  StyleSheet.create({
    panel: {
      flex: 1,
      minWidth: 0,
      height: '100%',
      background: theme.bgPrimaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      borderLeft: `1px solid ${theme.borderColor}`,
    },
    rootBar: {
      height: 36,
      flexShrink: 0,
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      padding: '0 10px',
      background: theme.bgSecondaryColor,
      borderBottom: `1px solid ${theme.borderColor}`,
    },
    rootIcon: {
      color: theme.fgSecondaryColor,
      display: 'inline-flex',
      alignItems: 'center',
      flexShrink: 0,
    },
    rootInput: {
      flex: 1,
      minWidth: 0,
      height: 24,
      padding: '0 8px',
      borderRadius: 4,
      border: `1px solid ${theme.borderColor}`,
      background: theme.bgPrimaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 11,
      outline: 'none',
      ':focus': {
        borderColor: theme.appCodeColor,
      },
    },
    smallButton: {
      height: 24,
      padding: '0 8px',
      borderRadius: 4,
      border: `1px solid ${theme.borderColor}`,
      background: theme.altBgPrimaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 11,
      fontWeight: 500,
      cursor: 'pointer',
      flexShrink: 0,
      transition: `background ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        background: theme.bgHoverColor,
      },
    },
    iconButton: {
      width: 24,
      height: 24,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 4,
      border: 'none',
      background: 'transparent',
      color: theme.fgSecondaryColor,
      cursor: 'pointer',
      flexShrink: 0,
      ':hover': {
        color: theme.fgPrimaryColor,
        background: theme.bgHoverColor,
      },
    },
    iconButtonDisabled: {
      opacity: 0.35,
      cursor: 'default',
      ':hover': {
        color: theme.fgSecondaryColor,
        background: 'transparent',
      },
    },
    errorBanner: {
      padding: '5px 10px',
      fontSize: 11,
      color: theme.heatHighColor,
      background: 'rgba(255, 65, 89, 0.1)',
      borderBottom: `1px solid ${theme.borderColor}`,
      flexShrink: 0,
    },
    frameHeader: {
      padding: '8px 12px',
      background: theme.bgSecondaryColor,
      borderBottom: `1px solid ${theme.borderColor}`,
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      flexShrink: 0,
    },
    frameHeaderTop: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    frameTitleGroup: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      minWidth: 0,
      flex: 1,
    },
    frameTitle: {
      fontSize: 13,
      fontWeight: 600,
      color: theme.appCodeColor,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    frameActions: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    metricsRow: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 12,
      fontSize: 11,
    },
    metricItem: {
      display: 'inline-flex',
      alignItems: 'baseline',
      gap: 4,
    },
    metricLabel: {
      color: theme.fgSecondaryColor,
    },
    metricValue: {
      fontFamily: FontFamily.MONOSPACE,
      fontWeight: 600,
      color: theme.fgPrimaryColor,
    },
    fileMetaRow: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      minWidth: 0,
    },
    filePath: {
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 11,
      color: theme.fgSecondaryColor,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      flex: 1,
      minWidth: 0,
    },
    matchBadge: {
      fontSize: 10,
      fontWeight: 600,
      color: theme.fgSecondaryColor,
      border: `1px solid ${theme.borderColor}`,
      borderRadius: 4,
      padding: '1px 5px',
      flexShrink: 0,
    },
    candidateSelect: {
      maxWidth: 180,
      height: 22,
      fontSize: 11,
      fontFamily: FontFamily.MONOSPACE,
      background: theme.bgPrimaryColor,
      color: theme.fgPrimaryColor,
      border: `1px solid ${theme.borderColor}`,
      borderRadius: 4,
    },
    codeBody: {
      flex: 1,
      overflow: 'auto',
      position: 'relative',
      '::-webkit-scrollbar': {
        width: 10,
        height: 10,
        background: theme.bgPrimaryColor,
      },
      '::-webkit-scrollbar-thumb': {
        background: theme.fgSecondaryColor,
        borderRadius: 10,
        border: `2px solid ${theme.bgPrimaryColor}`,
      },
    },
    emptyState: {
      padding: '36px 24px',
      textAlign: 'center',
      color: theme.fgSecondaryColor,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 8,
    },
    emptyTitle: {
      fontSize: 13,
      fontWeight: 600,
      color: theme.fgPrimaryColor,
    },
    emptyHint: {
      fontSize: 12,
      lineHeight: '18px',
      maxWidth: 420,
    },
    codeLines: {
      minWidth: 'max-content',
      padding: '6px 0',
      fontFamily: FontFamily.MONOSPACE,
      fontSize: FontSize.LABEL,
      lineHeight: '20px',
    },
    codeLineRow: {
      display: 'flex',
      alignItems: 'center',
      paddingRight: 12,
      minHeight: 20,
      borderLeft: '2px solid transparent',
      ':hover': {
        background: theme.bgHoverColor,
      },
    },
    codeLineInFunction: {
      borderLeftColor: theme.appCodeColor,
      background: 'rgba(93, 179, 255, 0.04)',
    },
    codeLineTarget: {
      background: theme.selectionSecondaryColor,
    },
    codeLineHeatHigh: {
      background: 'rgba(255, 65, 89, 0.12)',
    },
    codeLineHeatMedium: {
      background: 'rgba(216, 203, 42, 0.08)',
    },
    codeLineClickable: {
      cursor: 'pointer',
    },
    gutterCost: {
      width: 82,
      flexShrink: 0,
      paddingRight: 10,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
    gutterCostText: {
      fontSize: 11,
      fontWeight: 600,
      lineHeight: '13px',
    },
    gutterBarTrack: {
      width: 54,
      height: 2,
      borderRadius: 1,
      background: theme.borderColor,
      marginTop: 1,
      overflow: 'hidden',
      display: 'flex',
      justifyContent: 'flex-end',
    },
    gutterBarFill: {
      height: '100%',
    },
    gutterLineNum: {
      width: 42,
      flexShrink: 0,
      paddingRight: 12,
      textAlign: 'right',
      color: theme.fgSecondaryColor,
      opacity: 0.65,
      userSelect: 'none',
      fontSize: 11,
    },
    codeText: {
      whiteSpace: 'pre',
      flex: 1,
      color: theme.fgPrimaryColor,
    },
    callSiteJumpBadge: {
      marginLeft: 12,
      height: 17,
      padding: '0 6px',
      borderRadius: 3,
      border: `1px solid ${theme.borderColor}`,
      background: theme.bgSecondaryColor,
      color: theme.appCodeColor,
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 10,
      cursor: 'pointer',
      flexShrink: 0,
      ':hover': {
        background: theme.bgHoverColor,
      },
    },
  }),
)
