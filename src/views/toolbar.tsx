import {ApplicationProps} from './application'
import {h, JSX, Fragment} from 'preact'
import {useCallback, useState, useEffect, useMemo} from 'preact/hooks'
import {StyleSheet, css} from 'aphrodite'
import {Sizes, FontFamily, FontSize, Duration} from './style'
import {ProfileSelect} from './profile-select'
import {Profile} from '../lib/profile'
import {formatPercent, objectsHaveShallowEquality} from '../lib/utils'
import {colorSchemeToString, useTheme, withTheme} from './themes/theme'
import {ViewMode} from '../lib/view-mode'
import {
  flattenRecursionAtom,
  hideLibraryFramesAtom,
  minProportionAtom,
  searchIsActiveAtom,
  timeFormatAtom,
  viewModeAtom,
} from '../app-state'
import {ProfileGroupState} from '../app-state/profile-group'
import {ColorScheme, colorSchemeAtom} from '../app-state/color-scheme'
import {useAtom} from '../lib/atom'
import {computeProfileSummary} from '../lib/call-tree-processor'
import {
  CallTreeIcon,
  ChevronDownIcon,
  ExportIcon,
  FilterIcon,
  FlameIcon,
  HelpIcon,
  ImportIcon,
  LibraryIcon,
  LogoIcon,
  MoonIcon,
  RecursionIcon,
  SearchIcon,
  SunIcon,
  SystemThemeIcon,
  TableIcon,
  TimelineIcon,
} from './icons'

interface ToolbarProps extends ApplicationProps {
  browseForFile(): void
  saveFile(): void
}

function useSetViewMode(setViewMode: (viewMode: ViewMode) => void, viewMode: ViewMode) {
  return useCallback(() => setViewMode(viewMode), [setViewMode, viewMode])
}

const getCachedProfileList = (() => {
  let cachedProfileList: Profile[] | null = null

  return (profileGroup: ProfileGroupState): Profile[] | null => {
    let nextProfileList = profileGroup?.profiles.map(p => p.profile) || null

    if (
      cachedProfileList === null ||
      (nextProfileList != null && !objectsHaveShallowEquality(cachedProfileList, nextProfileList))
    ) {
      cachedProfileList = nextProfileList
    }

    return cachedProfileList
  }
})()

const THRESHOLD_OPTIONS = [
  {label: 'All', value: 0},
  {label: '< 0.5%', value: 0.005},
  {label: '< 1%', value: 0.01},
  {label: '< 2%', value: 0.02},
  {label: '< 5%', value: 0.05},
]

function ProfileTitleSelector(props: ToolbarProps): JSX.Element {
  const style = getStyle(useTheme())
  const {activeProfileState, profileGroup} = props
  const profiles = getCachedProfileList(profileGroup)
  const [profileSelectShown, setProfileSelectShown] = useState(false)

  const openProfileSelect = useCallback(() => {
    setProfileSelectShown(true)
  }, [])

  const closeProfileSelect = useCallback(() => {
    setProfileSelectShown(false)
  }, [])

  useEffect(() => {
    const onWindowKeyPress = (ev: KeyboardEvent) => {
      if (
        document.activeElement &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)
      ) {
        return
      }
      if (ev.key === 't') {
        ev.preventDefault()
        setProfileSelectShown(true)
      }
    }
    window.addEventListener('keypress', onWindowKeyPress)
    return () => {
      window.removeEventListener('keypress', onWindowKeyPress)
    }
  }, [])

  if (!activeProfileState || !profileGroup || !profiles) {
    return <span className={css(style.brandSubtext)}>Interactive Performance Profiler</span>
  }

  if (profileGroup.profiles.length === 1) {
    return (
      <span className={css(style.profileTitleText)} title={activeProfileState.profile.getName()}>
        {activeProfileState.profile.getName()}
      </span>
    )
  }

  return (
    <div className={css(style.profileSelectorWrapper)} onMouseLeave={closeProfileSelect}>
      <button
        type="button"
        className={css(style.profileSelectorButton)}
        onMouseOver={openProfileSelect}
        onClick={openProfileSelect}
      >
        <span className={css(style.profileTitleText)}>{activeProfileState.profile.getName()}</span>
        <span className={css(style.profileCountBadge)}>
          {activeProfileState.index + 1}/{profileGroup.profiles.length}
        </span>
        <ChevronDownIcon size={12} />
      </button>
      <div
        className={css(style.profileSelectDropdown)}
        style={{display: profileSelectShown ? 'block' : 'none'}}
      >
        <ProfileSelect
          setProfileIndexToView={props.setProfileIndexToView}
          indexToView={profileGroup.indexToView}
          profiles={profiles}
          closeProfileSelect={closeProfileSelect}
          visible={profileSelectShown}
        />
      </div>
    </div>
  )
}

function ProfileSummaryMetrics({profile}: {profile: Profile}) {
  const style = getStyle(useTheme())
  const summary = useMemo(() => computeProfileSummary(profile), [profile])
  const activeRatio =
    summary.totalWeight > 0 ? (100 * summary.nonIdleWeight) / summary.totalWeight : 100
  const showActive =
    Math.abs(summary.totalWeight - summary.nonIdleWeight) > summary.totalWeight * 0.01

  return (
    <div className={css(style.metricsGroup)}>
      <div className={css(style.metricChip)} title="Total recorded profile duration">
        <span className={css(style.metricLabel)}>Duration</span>
        <span className={css(style.metricValue)}>{profile.formatValue(summary.totalWeight)}</span>
      </div>
      {showActive && (
        <div className={css(style.metricChip)} title="Non-idle active execution time">
          <span className={css(style.metricLabel)}>Active</span>
          <span className={css(style.metricValue)}>
            {profile.formatValue(summary.nonIdleWeight)} ({formatPercent(activeRatio)})
          </span>
        </div>
      )}
      <div className={css(style.metricChip)} title="Number of recorded stack samples">
        <span className={css(style.metricLabel)}>Samples</span>
        <span className={css(style.metricValue)}>{summary.sampleCount.toLocaleString()}</span>
      </div>
      <div className={css(style.metricChip)} title="Unique functions / frames in profile">
        <span className={css(style.metricLabel)}>Frames</span>
        <span className={css(style.metricValue)}>{summary.uniqueFrameCount.toLocaleString()}</span>
      </div>
    </div>
  )
}

function ThemeIcon({scheme}: {scheme: ColorScheme}) {
  switch (scheme) {
    case ColorScheme.DARK:
      return <MoonIcon size={14} />
    case ColorScheme.LIGHT:
      return <SunIcon size={14} />
    case ColorScheme.SYSTEM:
      return <SystemThemeIcon size={14} />
  }
}

function ToolbarTopRow(props: ToolbarProps) {
  const style = getStyle(useTheme())
  const colorScheme = useAtom(colorSchemeAtom)
  const activeProfile = props.activeProfileState?.profile || null

  return (
    <div className={css(style.topRow)}>
      <div className={css(style.topLeft)}>
        <div className={css(style.brand)}>
          <LogoIcon size={18} />
          <span className={css(style.brandName)}>speedscope</span>
        </div>
        <span className={css(style.dividerSlash)}>/</span>
        <ProfileTitleSelector {...props} />
      </div>

      <div className={css(style.topRight)}>
        {activeProfile && <ProfileSummaryMetrics profile={activeProfile} />}
        <div className={css(style.actionButtons)}>
          {props.activeProfileState && (
            <button
              type="button"
              className={css(style.actionButton)}
              onClick={props.saveFile}
              title="Export profile (Ctrl+S)"
            >
              <ExportIcon size={14} />
              <span>Export</span>
            </button>
          )}
          <button
            type="button"
            className={css(style.actionButton)}
            onClick={props.browseForFile}
            title="Import profile (Ctrl+O)"
          >
            <ImportIcon size={14} />
            <span>Import</span>
          </button>
          <button
            type="button"
            className={css(style.actionButton)}
            onClick={colorSchemeAtom.cycleToNextColorScheme}
            title="Switch color theme (Dark / Light / System)"
          >
            <ThemeIcon scheme={colorScheme} />
            <span>{colorSchemeToString(colorScheme)}</span>
          </button>
          <a
            href="https://github.com/ByaCherX/speedscope#usage"
            className={css(style.actionButton, style.noLinkStyle)}
            target="_blank"
            title="Documentation & Keyboard Shortcuts"
          >
            <HelpIcon size={14} />
          </a>
        </div>
      </div>
    </div>
  )
}

function ToolbarNavRow(props: ToolbarProps) {
  const style = getStyle(useTheme())
  const setCallTree = useSetViewMode(viewModeAtom.set, ViewMode.CALL_TREE)
  const setChronoFlameChart = useSetViewMode(viewModeAtom.set, ViewMode.CHRONO_FLAME_CHART)
  const setLeftHeavyFlameGraph = useSetViewMode(viewModeAtom.set, ViewMode.LEFT_HEAVY_FLAME_GRAPH)
  const setSandwichView = useSetViewMode(viewModeAtom.set, ViewMode.SANDWICH_VIEW)

  const timeFormat = useAtom(timeFormatAtom)
  const minProportion = useAtom(minProportionAtom)
  const hideLibraryFrames = useAtom(hideLibraryFramesAtom)
  const flattenRecursion = useAtom(flattenRecursionAtom)
  const searchIsActive = useAtom(searchIsActiveAtom)

  const cycleThreshold = useCallback(() => {
    const idx = THRESHOLD_OPTIONS.findIndex(o => Math.abs(o.value - minProportion) < 1e-6)
    const next = THRESHOLD_OPTIONS[(idx + 1) % THRESHOLD_OPTIONS.length]
    minProportionAtom.set(next.value)
  }, [minProportion])

  const currentThresholdLabel =
    THRESHOLD_OPTIONS.find(o => Math.abs(o.value - minProportion) < 1e-6)?.label ||
    `< ${(minProportion * 100).toFixed(1)}%`

  const toggleTimeFormatAbsolute = useCallback(() => timeFormatAtom.set('absolute'), [])
  const toggleTimeFormatProportion = useCallback(() => timeFormatAtom.set('proportion'), [])
  const toggleHideLibraryFrames = useCallback(
    () => hideLibraryFramesAtom.set(!hideLibraryFrames),
    [hideLibraryFrames],
  )
  const toggleFlattenRecursion = useCallback(
    () => flattenRecursionAtom.set(!flattenRecursion),
    [flattenRecursion],
  )
  const toggleSearch = useCallback(() => searchIsActiveAtom.set(!searchIsActive), [searchIsActive])

  return (
    <div className={css(style.navRow)}>
      <div className={css(style.tabsGroup)}>
        <button
          type="button"
          className={css(style.navTab, props.viewMode === ViewMode.CALL_TREE && style.navTabActive)}
          onClick={setCallTree}
          title="Call Tree view (1)"
        >
          <CallTreeIcon size={14} />
          <span>Call Tree</span>
        </button>
        <button
          type="button"
          className={css(
            style.navTab,
            props.viewMode === ViewMode.CHRONO_FLAME_CHART && style.navTabActive,
          )}
          onClick={setChronoFlameChart}
          title="Time Order timeline (2)"
        >
          <TimelineIcon size={14} />
          <span>Time Order</span>
        </button>
        <button
          type="button"
          className={css(
            style.navTab,
            props.viewMode === ViewMode.LEFT_HEAVY_FLAME_GRAPH && style.navTabActive,
          )}
          onClick={setLeftHeavyFlameGraph}
          title="Left Heavy flamegraph (3)"
        >
          <FlameIcon size={14} />
          <span>Left Heavy</span>
        </button>
        <button
          type="button"
          className={css(
            style.navTab,
            props.viewMode === ViewMode.SANDWICH_VIEW && style.navTabActive,
          )}
          onClick={setSandwichView}
          title="Sandwich callers & callees table (4)"
        >
          <TableIcon size={14} />
          <span>Sandwich</span>
        </button>
      </div>

      <div className={css(style.controlsGroup)}>
        {props.viewMode === ViewMode.CALL_TREE && (
          <Fragment>
            <div className={css(style.segmentedControl)} title="Switch between time and percentage">
              <button
                type="button"
                className={css(
                  style.segmentButton,
                  timeFormat === 'absolute' && style.segmentButtonActive,
                )}
                onClick={toggleTimeFormatAbsolute}
              >
                Time
              </button>
              <button
                type="button"
                className={css(
                  style.segmentButton,
                  timeFormat === 'proportion' && style.segmentButtonActive,
                )}
                onClick={toggleTimeFormatProportion}
              >
                %
              </button>
            </div>

            <button
              type="button"
              className={css(style.pillToggle, minProportion > 0 && style.pillToggleActive)}
              onClick={cycleThreshold}
              title="Click to cycle minimum frame duration threshold"
            >
              <FilterIcon size={13} />
              <span>Hide: {currentThresholdLabel}</span>
            </button>

            <button
              type="button"
              className={css(style.pillToggle, hideLibraryFrames && style.pillToggleActive)}
              onClick={toggleHideLibraryFrames}
              title="Collapse library / system frames to focus on application code"
            >
              <LibraryIcon size={13} />
              <span>Hide Libs</span>
            </button>
          </Fragment>
        )}

        <button
          type="button"
          className={css(style.pillToggle, flattenRecursion && style.pillToggleActive)}
          onClick={toggleFlattenRecursion}
          title="Flatten recursive calls (r)"
        >
          <RecursionIcon size={13} />
          <span>Flatten</span>
        </button>

        <button
          type="button"
          className={css(style.pillToggle, searchIsActive && style.pillToggleActive)}
          onClick={toggleSearch}
          title="Search frames (Ctrl+F / Cmd+F)"
        >
          <SearchIcon size={13} />
          <span>Search</span>
        </button>
      </div>
    </div>
  )
}

export function Toolbar(props: ToolbarProps) {
  const style = getStyle(useTheme())
  return (
    <header className={css(style.header)}>
      <ToolbarTopRow {...props} />
      {props.activeProfileState && <ToolbarNavRow {...props} />}
    </header>
  )
}

const getStyle = withTheme(theme =>
  StyleSheet.create({
    header: {
      flexShrink: 0,
      background: theme.bgSecondaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      userSelect: 'none',
      zIndex: 3,
    },
    topRow: {
      height: Sizes.TOOLBAR_HEIGHT,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 16px',
      borderBottom: `1px solid ${theme.borderColor}`,
      gap: 12,
    },
    topLeft: {
      display: 'flex',
      alignItems: 'center',
      minWidth: 0,
      gap: 10,
      flex: 1,
    },
    brand: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexShrink: 0,
      color: theme.fgPrimaryColor,
    },
    brandName: {
      fontSize: 15,
      fontWeight: 600,
      letterSpacing: '-0.01em',
    },
    brandSubtext: {
      fontSize: 12,
      color: theme.fgSecondaryColor,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    dividerSlash: {
      color: theme.fgSecondaryColor,
      opacity: 0.5,
      fontSize: 14,
      flexShrink: 0,
    },
    profileSelectorWrapper: {
      position: 'relative',
      minWidth: 0,
      display: 'flex',
      alignItems: 'center',
    },
    profileSelectorButton: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      background: 'transparent',
      border: `1px solid transparent`,
      borderRadius: 6,
      padding: '4px 8px',
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 13,
      fontWeight: 500,
      cursor: 'pointer',
      maxWidth: 340,
      transition: `background ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        background: theme.bgHoverColor,
        borderColor: theme.borderColor,
      },
    },
    profileTitleText: {
      fontSize: 13,
      fontWeight: 500,
      color: theme.fgPrimaryColor,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      maxWidth: 320,
    },
    profileCountBadge: {
      fontSize: 11,
      fontFamily: FontFamily.MONOSPACE,
      color: theme.selectionPrimaryColor,
      background: theme.selectionSecondaryColor,
      padding: '1px 6px',
      borderRadius: 10,
      flexShrink: 0,
    },
    profileSelectDropdown: {
      position: 'absolute',
      top: '100%',
      left: 0,
      paddingTop: 4,
      zIndex: 10,
      minWidth: 420,
    },
    topRight: {
      display: 'flex',
      alignItems: 'center',
      gap: 16,
      flexShrink: 0,
    },
    metricsGroup: {
      display: 'flex',
      alignItems: 'center',
      gap: 14,
      paddingRight: 12,
      borderRight: `1px solid ${theme.borderColor}`,
    },
    metricChip: {
      display: 'flex',
      alignItems: 'baseline',
      gap: 5,
    },
    metricLabel: {
      fontSize: 11,
      color: theme.fgSecondaryColor,
      textTransform: 'uppercase',
      letterSpacing: '0.04em',
      fontWeight: 600,
    },
    metricValue: {
      fontSize: 12,
      fontFamily: FontFamily.MONOSPACE,
      fontWeight: 600,
      color: theme.fgPrimaryColor,
    },
    actionButtons: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
    },
    actionButton: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      height: 28,
      padding: '0 9px',
      borderRadius: 6,
      border: `1px solid ${theme.borderColor}`,
      background: theme.altBgPrimaryColor,
      color: theme.fgPrimaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 12,
      fontWeight: 500,
      cursor: 'pointer',
      transition: `all ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        background: theme.bgHoverColor,
        borderColor: theme.fgSecondaryColor,
      },
    },
    noLinkStyle: {
      textDecoration: 'none',
    },
    navRow: {
      height: Sizes.HEADER_TABS_HEIGHT,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 16px',
      background: theme.altBgPrimaryColor,
      borderBottom: `1px solid ${theme.borderColor}`,
      gap: 12,
    },
    tabsGroup: {
      display: 'flex',
      alignItems: 'stretch',
      height: '100%',
      gap: 4,
    },
    navTab: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      padding: '0 12px',
      background: 'transparent',
      border: 'none',
      borderBottom: '2px solid transparent',
      color: theme.fgSecondaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: FontSize.TITLE,
      fontWeight: 500,
      cursor: 'pointer',
      transition: `all ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        color: theme.fgPrimaryColor,
        background: theme.bgHoverColor,
      },
    },
    navTabActive: {
      color: theme.fgPrimaryColor,
      fontWeight: 600,
      borderBottomColor: theme.selectionPrimaryColor,
    },
    controlsGroup: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
    },
    segmentedControl: {
      display: 'inline-flex',
      borderRadius: 6,
      border: `1px solid ${theme.borderColor}`,
      overflow: 'hidden',
      background: theme.bgSecondaryColor,
    },
    segmentButton: {
      border: 'none',
      background: 'transparent',
      color: theme.fgSecondaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 11,
      fontWeight: 600,
      padding: '4px 9px',
      cursor: 'pointer',
      transition: `all ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        color: theme.fgPrimaryColor,
      },
    },
    segmentButtonActive: {
      background: theme.selectionSecondaryColor,
      color: theme.selectionPrimaryColor,
    },
    pillToggle: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      height: 26,
      padding: '0 9px',
      borderRadius: 6,
      border: `1px solid ${theme.borderColor}`,
      background: theme.bgSecondaryColor,
      color: theme.fgSecondaryColor,
      fontFamily: FontFamily.SANS_SERIF,
      fontSize: 11,
      fontWeight: 500,
      cursor: 'pointer',
      transition: `all ${Duration.HOVER_CHANGE} ease`,
      ':hover': {
        color: theme.fgPrimaryColor,
        background: theme.bgHoverColor,
      },
    },
    pillToggleActive: {
      borderColor: theme.selectionPrimaryColor,
      background: theme.selectionSecondaryColor,
      color: theme.fgPrimaryColor,
      fontWeight: 600,
    },
  }),
)
