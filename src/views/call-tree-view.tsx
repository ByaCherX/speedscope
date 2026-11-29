import {h, Fragment, JSX, ComponentChild} from 'preact'
import {memo} from 'preact/compat'
import {useCallback, useContext, useEffect, useMemo, useRef, useState} from 'preact/hooks'
import {StyleSheet, css} from 'aphrodite'
import {ActiveProfileState} from '../app-state/active-profile-state'
import {useAtom} from '../lib/atom'
import {
  hideLibraryFramesAtom,
  localSourceAvailableAtom,
  minProportionAtom,
  profileGroupAtom,
  sourcePanelOpenAtom,
  timeFormatAtom,
  viewModeAtom,
} from '../app-state'
import {
  HeatLevel,
  ProcessedCallTreeNode,
  VisibleCallTreeRow,
  buildCallTree,
  computeInitialExpandedIds,
  flattenVisibleRows,
} from '../lib/call-tree-processor'
import {probeLocalSourceServer} from '../lib/local-source-client'
import {formatPercent} from '../lib/utils'
import {ViewMode} from '../lib/view-mode'
import {ProfileSearchContext, SearchView} from './search-view'
import {ListItem, ScrollableListView} from './scrollable-list-view'
import {SourceCodePanel} from './source-code-panel'
import {Theme, useTheme, withTheme} from './themes/theme'
import {Duration, FontFamily, FontSize, Sizes, commonStyle} from './style'
import {ChevronDownIcon, ChevronRightIcon, CloseIcon, CodeIcon} from './icons'

interface CallTreeViewProps {
  activeProfileState: ActiveProfileState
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

function formatShortFileLocation(file?: string, line?: number): string | null {
  if (!file) return null
  const normalized = file.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  const shortPath = parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : file
  return line != null ? `${shortPath}:${line}` : shortPath
}

function formatFullFileLocation(file?: string, line?: number, col?: number): string | null {
  if (!file) return null
  let loc = file
  if (line != null) {
    loc += `:${line}`
    if (col != null) {
      loc += `:${col}`
    }
  }
  return loc
}

function highlightRanges(
  text: string,
  ranges: [number, number][],
  highlightedClassName: string,
): JSX.Element {
  const spans: ComponentChild[] = []
  let last = 0
  for (const [start, end] of ranges) {
    if (start > last) {
      spans.push(text.slice(last, start))
    }
    spans.push(<span className={highlightedClassName}>{text.slice(start, end)}</span>)
    last = end
  }
  if (last < text.length) {
    spans.push(text.slice(last))
  }
  return <Fragment>{spans}</Fragment>
}

export const CallTreeView = memo(({activeProfileState}: CallTreeViewProps) => {
  const theme = useTheme()
  const style = getStyle(theme)
  const {profile} = activeProfileState

  const timeFormat = useAtom(timeFormatAtom)
  const minProportion = useAtom(minProportionAtom)
  const hideLibraryFrames = useAtom(hideLibraryFramesAtom)
  const localSourceAvailable = useAtom(localSourceAvailableAtom)
  const sourcePanelOpen = useAtom(sourcePanelOpenAtom)
  const searchResults = useContext(ProfileSearchContext)

  const tree = useMemo(
    () =>
      buildCallTree(profile, {
        minProportion,
        hideLibraryFrames,
        searchResults,
      }),
    [profile, minProportion, hideLibraryFrames, searchResults],
  )

  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    computeInitialExpandedIds(tree.roots),
  )
  const [expandedHiddenGroupIds, setExpandedHiddenGroupIds] = useState<Set<string>>(() => new Set())
  const [selectedNode, setSelectedNode] = useState<ProcessedCallTreeNode | null>(null)
  const [navHistory, setNavHistory] = useState<ProcessedCallTreeNode[]>([])
  const [pendingScrollNodeId, setPendingScrollNodeId] = useState<string | null>(null)
  const [scrollTarget, setScrollTarget] = useState<{index: number; seq: number} | null>(null)
  const [searchResultIndex, setSearchResultIndex] = useState<number | null>(null)

  const splitContainerRef = useRef<HTMLDivElement | null>(null)
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem('speedscope.sourceSplitRatio')
      const num = saved ? Number(saved) : NaN
      if (Number.isFinite(num) && num >= 0.28 && num <= 0.75) {
        return num
      }
    } catch {
      // Ignore storage errors
    }
    return 0.52
  })

  useEffect(() => {
    probeLocalSourceServer()
  }, [])

  useEffect(() => {
    setExpandedIds(computeInitialExpandedIds(tree.roots))
    setExpandedHiddenGroupIds(new Set())
    setSelectedNode(null)
    setNavHistory([])
    setPendingScrollNodeId(null)
    setSearchResultIndex(null)
  }, [profile]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSelectedNode(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const denominator = profile.getTotalNonIdleWeight() || profile.getTotalWeight() || 1

  const visibleRows: VisibleCallTreeRow[] = useMemo(
    () =>
      flattenVisibleRows(tree, {
        expandedIds,
        expandedHiddenGroupIds,
        hideLibraryFrames,
        minProportion,
        searchResults,
        denominator,
      }),
    [
      tree,
      expandedIds,
      expandedHiddenGroupIds,
      hideLibraryFrames,
      minProportion,
      searchResults,
      denominator,
    ],
  )

  const matchedRowIndices = useMemo(() => {
    if (!searchResults) return []
    const indices: number[] = []
    visibleRows.forEach((row, idx) => {
      if (row.kind === 'frame' && row.item.hasSearchMatch) {
        indices.push(idx)
      }
    })
    return indices
  }, [visibleRows, searchResults])

  useEffect(() => {
    if (matchedRowIndices.length > 0) {
      setSearchResultIndex(0)
    } else {
      setSearchResultIndex(null)
    }
  }, [matchedRowIndices])

  const selectNextSearch = useCallback(() => {
    if (matchedRowIndices.length === 0) return
    setSearchResultIndex(prev => (prev == null ? 0 : (prev + 1) % matchedRowIndices.length))
  }, [matchedRowIndices.length])

  const selectPrevSearch = useCallback(() => {
    if (matchedRowIndices.length === 0) return
    setSearchResultIndex(prev =>
      prev == null
        ? matchedRowIndices.length - 1
        : (prev - 1 + matchedRowIndices.length) % matchedRowIndices.length,
    )
  }, [matchedRowIndices.length])

  const activeSearchRowIndex =
    searchResultIndex != null && matchedRowIndices[searchResultIndex] != null
      ? matchedRowIndices[searchResultIndex]
      : null

  const toggleNodeExpanded = useCallback((item: ProcessedCallTreeNode, recursive: boolean) => {
    setExpandedIds(prev => {
      const next = new Set(prev)
      const shouldExpand = !next.has(item.id)

      const setSubtree = (node: ProcessedCallTreeNode, expand: boolean) => {
        if (expand) {
          next.add(node.id)
        } else {
          next.delete(node.id)
        }
        if (recursive) {
          for (const child of node.visibleChildren) {
            setSubtree(child, expand)
          }
        }
      }

      setSubtree(item, shouldExpand)
      return next
    })
  }, [])

  const toggleHiddenGroup = useCallback((groupId: string) => {
    setExpandedHiddenGroupIds(prev => {
      const next = new Set(prev)
      if (next.has(groupId)) {
        next.delete(groupId)
      } else {
        next.add(groupId)
      }
      return next
    })
  }, [])

  const handleHotPath = useCallback(() => {
    setExpandedIds(computeInitialExpandedIds(tree.roots))
    setExpandedHiddenGroupIds(new Set())
  }, [tree.roots])

  const handleExpandAll = useCallback(() => {
    const next = new Set<string>()
    const MAX_EXPAND = 2000
    const visit = (item: ProcessedCallTreeNode) => {
      if (next.size >= MAX_EXPAND) return
      if (item.visibleChildren.length > 0 || item.hiddenSmallChildren.length > 0) {
        next.add(item.id)
        for (const child of item.visibleChildren) {
          visit(child)
        }
      }
    }
    for (const root of tree.roots) {
      visit(root)
    }
    setExpandedIds(next)
  }, [tree.roots])

  const handleCollapseAll = useCallback(() => {
    setExpandedIds(new Set())
    setExpandedHiddenGroupIds(new Set())
  }, [])

  const inspectInSandwich = useCallback(() => {
    if (!selectedNode) return
    profileGroupAtom.setSelectedFrame(selectedNode.node.frame)
    viewModeAtom.set(ViewMode.SANDWICH_VIEW)
  }, [selectedNode])

  const jumpToLeftHeavy = useCallback(() => {
    viewModeAtom.set(ViewMode.LEFT_HEAVY_FLAME_GRAPH)
  }, [])

  const closeInspector = useCallback(() => {
    setSelectedNode(null)
  }, [])

  const selectNodeFromTree = useCallback((item: ProcessedCallTreeNode) => {
    setSelectedNode(item)
  }, [])

  const handleJumpToChildNode = useCallback(
    (childNode: ProcessedCallTreeNode) => {
      if (selectedNode) {
        setNavHistory(prev => [...prev, selectedNode])
      }
      // Expand all ancestor IDs along childNode.id (e.g. "0/2/1")
      const segments = childNode.id.split('/')
      setExpandedIds(prev => {
        const next = new Set(prev)
        for (let i = 1; i < segments.length; i++) {
          next.add(segments.slice(0, i).join('/'))
        }
        return next
      })
      // If childNode was hidden inside selectedNode's small-frames group, expand that group too
      if (selectedNode && selectedNode.hiddenSmallChildren.some(c => c.id === childNode.id)) {
        setExpandedHiddenGroupIds(prev => {
          const next = new Set(prev)
          next.add(`small:${selectedNode.id}`)
          return next
        })
      }
      setSelectedNode(childNode)
      setPendingScrollNodeId(childNode.id)
    },
    [selectedNode],
  )

  const handleGoBack = useCallback(() => {
    setNavHistory(prev => {
      if (prev.length === 0) return prev
      const previous = prev[prev.length - 1]
      setSelectedNode(previous)
      setPendingScrollNodeId(previous.id)
      return prev.slice(0, -1)
    })
  }, [])

  useEffect(() => {
    if (!pendingScrollNodeId) return
    const idx = visibleRows.findIndex(
      row => row.kind === 'frame' && row.item.id === pendingScrollNodeId,
    )
    if (idx !== -1) {
      setScrollTarget(prev => ({index: idx, seq: (prev?.seq ?? 0) + 1}))
      setPendingScrollNodeId(null)
    }
  }, [pendingScrollNodeId, visibleRows])

  const startResizing = useCallback((ev: MouseEvent) => {
    ev.preventDefault()
    const container = splitContainerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0) return

    const onMouseMove = (moveEv: MouseEvent) => {
      const nextRatio = Math.min(0.75, Math.max(0.28, (moveEv.clientX - rect.left) / rect.width))
      setSplitRatio(nextRatio)
      try {
        window.localStorage.setItem('speedscope.sourceSplitRatio', String(nextRatio))
      } catch {
        // Ignore storage errors
      }
    }

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }, [])

  const toggleSourcePanel = useCallback(() => {
    sourcePanelOpenAtom.set(!sourcePanelOpenAtom.get())
  }, [])

  const listItems: ListItem[] = useMemo(
    () => visibleRows.map(() => ({size: Sizes.CALL_TREE_ROW_HEIGHT})),
    [visibleRows],
  )

  const renderIndentGuides = useCallback(
    (depth: number) => {
      if (depth <= 0) return null
      const guides: JSX.Element[] = []
      for (let i = 0; i < depth; i++) {
        guides.push(<span key={i} className={css(style.indentGuide)} />)
      }
      return guides
    },
    [style.indentGuide],
  )

  const renderItems = useCallback(
    (firstIndex: number, lastIndex: number) => {
      const elements: JSX.Element[] = []

      for (let i = firstIndex; i <= lastIndex; i++) {
        const row = visibleRows[i]
        if (!row) continue

        if (row.kind === 'frame') {
          const {item, isExpanded, hasExpandableContent, isDimmed} = row
          const {frame} = item.node
          const heatColor = getHeatColor(theme, item.heatLevel)
          const isSelected = selectedNode?.id === item.id
          const isActiveSearchRow = activeSearchRowIndex === i
          const matchRanges = searchResults?.getMatchForFrame(frame) || null
          const durationText =
            timeFormat === 'proportion'
              ? formatPercent(item.proportion * 100)
              : profile.formatValue(item.totalWeight)
          const shortLoc = formatShortFileLocation(frame.file, frame.line)
          const fullLoc = formatFullFileLocation(frame.file, frame.line, frame.col)
          const hasMeaningfulSelf =
            item.selfWeight > 0 && item.selfProportion >= 0.01 && item.visibleChildren.length > 0

          elements.push(
            <div
              key={row.key}
              onClick={() => selectNodeFromTree(item)}
              className={css(
                style.row,
                isSelected && style.rowSelected,
                isActiveSearchRow && style.rowSearchCurrent,
              )}
            >
              <div
                className={css(style.durationCol)}
                title={`Total: ${profile.formatValue(item.totalWeight)} (${formatPercent(
                  item.proportion * 100,
                )})\nSelf: ${profile.formatValue(item.selfWeight)} (${formatPercent(
                  item.selfProportion * 100,
                )})`}
              >
                <span
                  className={css(
                    style.durationText,
                    (item.heatLevel === 'high' || item.heatLevel === 'medium') &&
                      style.durationTextBold,
                  )}
                  style={{color: heatColor}}
                >
                  {durationText}
                </span>
                <div className={css(style.proportionTrack)}>
                  <div
                    className={css(style.proportionFill)}
                    style={{
                      width: `${Math.min(100, item.proportion * 100)}%`,
                      backgroundColor: heatColor,
                    }}
                  />
                </div>
              </div>

              <div className={css(style.treeCol)}>
                {renderIndentGuides(row.depth)}
                {hasExpandableContent ? (
                  <button
                    type="button"
                    className={css(style.disclosureButton)}
                    onClick={ev => {
                      ev.stopPropagation()
                      toggleNodeExpanded(item, ev.altKey)
                    }}
                    title="Expand / collapse (Alt+Click for entire subtree)"
                  >
                    {isExpanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                  </button>
                ) : (
                  <span className={css(style.leafSpacer)}>
                    <span className={css(style.leafDot)} />
                  </span>
                )}

                {!isDimmed && <span className={css(style.appDot)} title="Application code" />}

                <span
                  className={css(
                    style.frameName,
                    isDimmed ? style.frameNameLibrary : style.frameNameApp,
                  )}
                  title={frame.name}
                >
                  {matchRanges
                    ? highlightRanges(frame.name, matchRanges, css(style.searchHighlight))
                    : frame.name}
                </span>

                {isDimmed && <span className={css(style.libBadge)}>lib</span>}

                {hasMeaningfulSelf && (
                  <span className={css(style.selfBadge)}>
                    self:{' '}
                    {timeFormat === 'proportion'
                      ? formatPercent(item.selfProportion * 100)
                      : profile.formatValue(item.selfWeight)}
                  </span>
                )}
              </div>

              {shortLoc && (
                <div className={css(style.locationCol)} title={fullLoc || undefined}>
                  {shortLoc}
                </div>
              )}
            </div>,
          )
        } else if (row.kind === 'self') {
          const heatColor = getHeatColor(theme, row.heatLevel)
          const selfText =
            timeFormat === 'proportion'
              ? formatPercent(row.proportion * 100)
              : profile.formatValue(row.weight)

          elements.push(
            <div key={row.key} className={css(style.row, style.selfRow)}>
              <div className={css(style.durationCol)}>
                <span className={css(style.durationText)} style={{color: heatColor}}>
                  {selfText}
                </span>
                <div className={css(style.proportionTrack)}>
                  <div
                    className={css(style.proportionFill)}
                    style={{
                      width: `${Math.min(100, row.proportion * 100)}%`,
                      backgroundColor: heatColor,
                    }}
                  />
                </div>
              </div>
              <div className={css(style.treeCol)}>
                {renderIndentGuides(row.depth)}
                <span className={css(style.leafSpacer)} />
                <span className={css(style.selfLabel)}>[self]</span>
              </div>
            </div>,
          )
        } else {
          const isSmall = row.kind === 'hidden-small'
          const durationText =
            timeFormat === 'proportion'
              ? formatPercent(row.proportion * 100)
              : profile.formatValue(row.totalWeight)
          const label = isSmall
            ? row.isExpanded
              ? `Hide ${row.count} small ${row.count === 1 ? 'frame' : 'frames'}`
              : `${row.count} ${row.count === 1 ? 'frame' : 'frames'} hidden (< ${formatPercent(
                  row.minProportion * 100,
                )} · ${durationText})`
            : row.isExpanded
              ? `Collapse ${row.count} library ${row.count === 1 ? 'frame' : 'frames'}`
              : `${row.count} library ${
                  row.count === 1 ? 'frame' : 'frames'
                } hidden (${durationText})`

          elements.push(
            <div key={row.key} className={css(style.row)}>
              <div className={css(style.durationCol)}>
                <span className={css(style.durationText)} style={{color: theme.fgSecondaryColor}}>
                  {durationText}
                </span>
              </div>
              <div className={css(style.treeCol)}>
                {renderIndentGuides(row.depth)}
                <button
                  type="button"
                  className={css(style.hiddenGroupPill)}
                  onClick={() => toggleHiddenGroup(row.groupId)}
                >
                  {row.isExpanded ? <ChevronDownIcon size={11} /> : <ChevronRightIcon size={11} />}
                  <span>{label}</span>
                </button>
              </div>
            </div>,
          )
        }
      }

      if (elements.length === 0) {
        elements.push(
          <div key="empty" className={css(style.emptyMessage)}>
            No frames match the current filter settings.
          </div>,
        )
      }

      return <Fragment>{elements}</Fragment>
    },
    [
      visibleRows,
      theme,
      selectedNode,
      activeSearchRowIndex,
      searchResults,
      timeFormat,
      profile,
      style,
      renderIndentGuides,
      toggleNodeExpanded,
      toggleHiddenGroup,
      selectNodeFromTree,
    ],
  )

  const selectedFrame = selectedNode?.node.frame || null
  const selectedFullLoc = selectedFrame
    ? formatFullFileLocation(selectedFrame.file, selectedFrame.line, selectedFrame.col)
    : null
  const showSourcePanel = localSourceAvailable && sourcePanelOpen

  return (
    <div className={css(style.container, commonStyle.vbox)}>
      <div className={css(style.subToolbar)}>
        <div className={css(style.subToolbarLeft)}>
          <button type="button" className={css(style.subButton)} onClick={handleHotPath}>
            Hot Path
          </button>
          <button type="button" className={css(style.subButton)} onClick={handleExpandAll}>
            Expand All
          </button>
          <button type="button" className={css(style.subButton)} onClick={handleCollapseAll}>
            Collapse All
          </button>
          {localSourceAvailable && (
            <button
              type="button"
              className={css(style.subButton, sourcePanelOpen && style.subButtonActive)}
              onClick={toggleSourcePanel}
              title="Toggle local source code performance panel"
            >
              <span className={css(style.subButtonIcon)}>
                <CodeIcon size={12} />
                <span>Source</span>
              </span>
            </button>
          )}
        </div>

        <div className={css(style.subToolbarInfo)}>
          {tree.hasAnyAppCode && (
            <span className={css(style.legendItem)}>
              <span className={css(style.appDot)} /> App code
            </span>
          )}
          <span className={css(style.legendSeparator)}>·</span>
          <span>
            {visibleRows.length.toLocaleString()} visible{' '}
            {visibleRows.length === 1 ? 'row' : 'rows'}
          </span>
        </div>

        <SearchView
          numResults={searchResults ? matchedRowIndices.length : null}
          resultIndex={searchResultIndex}
          selectNext={selectNextSearch}
          selectPrev={selectPrevSearch}
        />
      </div>

      <div ref={splitContainerRef} className={css(style.splitContainer)}>
        <div
          className={css(style.treePane)}
          style={showSourcePanel ? {flex: `0 0 ${splitRatio * 100}%`} : {flex: '1 1 auto'}}
        >
          <ScrollableListView
            axis="y"
            items={listItems}
            className={css(style.scrollArea)}
            renderItems={renderItems}
            initialIndexInView={activeSearchRowIndex}
            scrollToIndex={scrollTarget?.index ?? null}
            scrollTrigger={scrollTarget?.seq}
          />
        </div>

        {showSourcePanel && (
          <div
            className={css(style.splitResizer)}
            onMouseDown={startResizing}
            title="Drag to resize source panel"
          />
        )}

        {showSourcePanel && (
          <div className={css(style.sourcePane)}>
            <SourceCodePanel
              profile={profile}
              denominator={denominator}
              selectedNode={selectedNode}
              timeFormat={timeFormat}
              canGoBack={navHistory.length > 0}
              onGoBack={handleGoBack}
              onSelectCallSiteNode={handleJumpToChildNode}
              onInspectInSandwich={inspectInSandwich}
              onJumpToLeftHeavy={jumpToLeftHeavy}
              onClosePanel={toggleSourcePanel}
            />
          </div>
        )}
      </div>

      {!showSourcePanel && selectedNode && selectedFrame && (
        <div className={css(style.inspector)}>
          <div className={css(style.inspectorMain)}>
            <div className={css(style.inspectorHeader)}>
              <span className={css(style.inspectorTitle)}>{selectedFrame.name}</span>
              {selectedFullLoc && (
                <span className={css(style.inspectorPath)}>{selectedFullLoc}</span>
              )}
            </div>
            <div className={css(style.inspectorStats)}>
              <div className={css(style.statBox)}>
                <span className={css(style.statLabel)}>This Call Total</span>
                <span className={css(style.statValue)}>
                  {profile.formatValue(selectedNode.totalWeight)} (
                  {formatPercent(selectedNode.proportion * 100)})
                </span>
              </div>
              <div className={css(style.statBox)}>
                <span className={css(style.statLabel)}>This Call Self</span>
                <span className={css(style.statValue)}>
                  {profile.formatValue(selectedNode.selfWeight)} (
                  {formatPercent(selectedNode.selfProportion * 100)})
                </span>
              </div>
              <div className={css(style.statBox)}>
                <span className={css(style.statLabel)}>All Calls Total</span>
                <span className={css(style.statValue)}>
                  {profile.formatValue(selectedFrame.getTotalWeight())} (
                  {formatPercent((100 * selectedFrame.getTotalWeight()) / denominator)})
                </span>
              </div>
              <div className={css(style.statBox)}>
                <span className={css(style.statLabel)}>All Calls Self</span>
                <span className={css(style.statValue)}>
                  {profile.formatValue(selectedFrame.getSelfWeight())} (
                  {formatPercent((100 * selectedFrame.getSelfWeight()) / denominator)})
                </span>
              </div>
            </div>
          </div>
          <div className={css(style.inspectorActions)}>
            <button
              type="button"
              className={css(style.inspectorButton)}
              onClick={inspectInSandwich}
            >
              Inspect in Sandwich
            </button>
            <button type="button" className={css(style.inspectorButton)} onClick={jumpToLeftHeavy}>
              Left Heavy
            </button>
            <button
              type="button"
              className={css(style.inspectorClose)}
              onClick={closeInspector}
              title="Close details (Esc)"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
})

const getStyle = withTheme(theme =>
  StyleSheet.create({
    container: {
      flex: 1,
      height: '100%',
      background: theme.bgPrimaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      position: 'relative',
    },
    subToolbar: {
      height: 36,
      flexShrink: 0,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 16px',
      background: theme.bgSecondaryColor,
      borderBottom: `1px solid ${theme.borderColor}`,
      position: 'relative',
    },
    subToolbarLeft: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
    },
    subButton: {
      height: 24,
      padding: '0 9px',
      borderRadius: 5,
      border: `1px solid ${theme.borderColor}`,
      background: theme.altBgPrimaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 11,
      fontWeight: 500,
      cursor: 'pointer',
      transition: `background ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        background: theme.bgHoverColor,
      },
    },
    subButtonActive: {
      background: theme.selectionSecondaryColor,
      borderColor: theme.appCodeColor,
      color: theme.appCodeColor,
    },
    subButtonIcon: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
    },
    splitContainer: {
      flex: 1,
      minHeight: 0,
      display: 'flex',
      flexDirection: 'row',
      overflow: 'hidden',
    },
    treePane: {
      minWidth: 0,
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
    },
    splitResizer: {
      width: 5,
      flexShrink: 0,
      cursor: 'col-resize',
      background: 'transparent',
      transition: `background ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        background: theme.appCodeColor,
      },
    },
    sourcePane: {
      flex: 1,
      minWidth: 0,
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
    },
    subToolbarInfo: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      fontSize: 11,
      color: theme.fgSecondaryColor,
    },
    legendItem: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
    },
    legendSeparator: {
      opacity: 0.4,
    },
    scrollArea: {
      flex: 1,
      overflowY: 'auto',
      overflowX: 'hidden',
      padding: '4px 0',
      '::-webkit-scrollbar': {
        width: 10,
        background: theme.bgPrimaryColor,
      },
      '::-webkit-scrollbar-thumb': {
        background: theme.fgSecondaryColor,
        borderRadius: 10,
        border: `2px solid ${theme.bgPrimaryColor}`,
      },
    },
    row: {
      height: Sizes.CALL_TREE_ROW_HEIGHT,
      display: 'flex',
      alignItems: 'center',
      padding: '0 16px',
      cursor: 'pointer',
      transition: `background ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        background: theme.bgHoverColor,
      },
    },
    rowSelected: {
      background: theme.selectionSecondaryColor,
      ':hover': {
        background: theme.selectionSecondaryColor,
      },
    },
    rowSearchCurrent: {
      boxShadow: `inset 2px 0 0 ${theme.searchMatchPrimaryColor}`,
    },
    selfRow: {
      opacity: 0.85,
      cursor: 'default',
    },
    durationCol: {
      width: 86,
      flexShrink: 0,
      paddingRight: 14,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
    durationText: {
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 12,
      lineHeight: '15px',
      fontWeight: 500,
    },
    durationTextBold: {
      fontWeight: 700,
    },
    proportionTrack: {
      width: 58,
      height: 2,
      borderRadius: 1,
      background: theme.borderColor,
      marginTop: 2,
      overflow: 'hidden',
      display: 'flex',
      justifyContent: 'flex-end',
    },
    proportionFill: {
      height: '100%',
      borderRadius: 1,
    },
    treeCol: {
      flex: 1,
      minWidth: 0,
      height: '100%',
      display: 'flex',
      alignItems: 'center',
    },
    indentGuide: {
      width: 18,
      height: '100%',
      flexShrink: 0,
      borderLeft: `1px solid ${theme.guideLineColor}`,
      marginLeft: 5,
    },
    disclosureButton: {
      width: 18,
      height: 18,
      flexShrink: 0,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      border: 'none',
      background: 'transparent',
      color: theme.fgSecondaryColor,
      borderRadius: 4,
      cursor: 'pointer',
      padding: 0,
      marginRight: 4,
      ':hover': {
        color: theme.fgPrimaryColor,
        background: theme.borderColor,
      },
    },
    leafSpacer: {
      width: 18,
      height: 18,
      flexShrink: 0,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 4,
    },
    leafDot: {
      width: 3,
      height: 3,
      borderRadius: '50%',
      background: theme.fgSecondaryColor,
      opacity: 0.45,
    },
    appDot: {
      width: 6,
      height: 6,
      borderRadius: '50%',
      background: theme.appCodeColor,
      flexShrink: 0,
      marginRight: 7,
    },
    frameName: {
      fontSize: 13,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      lineHeight: '20px',
    },
    frameNameApp: {
      color: theme.fgPrimaryColor,
      fontWeight: 500,
    },
    frameNameLibrary: {
      color: theme.libraryCodeColor,
      fontWeight: 400,
    },
    libBadge: {
      marginLeft: 7,
      fontSize: 10,
      fontWeight: 600,
      textTransform: 'uppercase',
      letterSpacing: '0.03em',
      color: theme.fgSecondaryColor,
      border: `1px solid ${theme.borderColor}`,
      borderRadius: 4,
      padding: '0 4px',
      lineHeight: '14px',
      flexShrink: 0,
    },
    selfBadge: {
      marginLeft: 8,
      fontSize: 11,
      fontFamily: FontFamily.MONOSPACE,
      color: theme.fgSecondaryColor,
      background: theme.bgSecondaryColor,
      border: `1px solid ${theme.borderColor}`,
      borderRadius: 4,
      padding: '0 5px',
      lineHeight: '16px',
      flexShrink: 0,
    },
    selfLabel: {
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 12,
      fontStyle: 'italic',
      color: theme.fgSecondaryColor,
    },
    locationCol: {
      flexShrink: 0,
      maxWidth: 320,
      marginLeft: 16,
      fontFamily: FontFamily.MONOSPACE,
      fontSize: FontSize.LABEL,
      color: theme.fgSecondaryColor,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      textAlign: 'right',
    },
    hiddenGroupPill: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      height: 20,
      padding: '0 8px',
      borderRadius: 4,
      border: `1px solid ${theme.borderColor}`,
      background: theme.bgSecondaryColor,
      color: theme.fgSecondaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 11,
      cursor: 'pointer',
      transition: `all ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        color: theme.fgPrimaryColor,
        background: theme.bgHoverColor,
      },
    },
    searchHighlight: {
      background: theme.searchMatchPrimaryColor,
      color: theme.searchMatchTextColor,
      borderRadius: 2,
      padding: '0 1px',
    },
    emptyMessage: {
      padding: '32px 16px',
      textAlign: 'center',
      color: theme.fgSecondaryColor,
      fontSize: 13,
    },
    inspector: {
      flexShrink: 0,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 16,
      padding: '10px 16px',
      background: theme.bgSecondaryColor,
      borderTop: `1px solid ${theme.borderColor}`,
    },
    inspectorMain: {
      minWidth: 0,
      flex: 1,
    },
    inspectorHeader: {
      display: 'flex',
      alignItems: 'baseline',
      gap: 10,
      marginBottom: 6,
      minWidth: 0,
    },
    inspectorTitle: {
      fontSize: 13,
      fontWeight: 600,
      color: theme.appCodeColor,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    inspectorPath: {
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 11,
      color: theme.fgSecondaryColor,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    inspectorStats: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 16,
    },
    statBox: {
      display: 'flex',
      alignItems: 'baseline',
      gap: 6,
    },
    statLabel: {
      fontSize: 11,
      color: theme.fgSecondaryColor,
    },
    statValue: {
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 12,
      fontWeight: 600,
      color: theme.fgPrimaryColor,
    },
    inspectorActions: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexShrink: 0,
    },
    inspectorButton: {
      height: 28,
      padding: '0 10px',
      borderRadius: 6,
      border: `1px solid ${theme.borderColor}`,
      background: theme.altBgPrimaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 12,
      fontWeight: 500,
      cursor: 'pointer',
      ':hover': {
        background: theme.bgHoverColor,
        borderColor: theme.selectionPrimaryColor,
      },
    },
    inspectorClose: {
      width: 28,
      height: 28,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 6,
      border: 'none',
      background: 'transparent',
      color: theme.fgSecondaryColor,
      cursor: 'pointer',
      ':hover': {
        color: theme.fgPrimaryColor,
        background: theme.bgHoverColor,
      },
    },
  }),
)
