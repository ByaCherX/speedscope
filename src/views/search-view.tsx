import {StyleSheet, css} from 'aphrodite'
import {h, createContext, ComponentChildren, Fragment} from 'preact'
import {useCallback, useRef, useEffect, useMemo} from 'preact/hooks'
import {memo} from 'preact/compat'
import {FontSize} from './style'
import {ProfileSearchResults} from '../lib/profile-search'
import {Profile} from '../lib/profile'
import {useActiveProfileState} from '../app-state/active-profile-state'
import {useTheme, withTheme} from './themes/theme'
import {searchIsActiveAtom, searchQueryAtom} from '../app-state'
import {useAtom} from '../lib/atom'
import {ArrowDownIcon, ArrowUpIcon, CloseIcon, SearchIcon} from './icons'

function stopPropagation(ev: Event) {
  ev.stopPropagation()
}

export const ProfileSearchContext = createContext<ProfileSearchResults | null>(null)

export const ProfileSearchContextProvider = ({children}: {children: ComponentChildren}) => {
  const activeProfileState = useActiveProfileState()
  const profile: Profile | null = activeProfileState ? activeProfileState.profile : null
  const searchIsActive = useAtom(searchIsActiveAtom)
  const searchQuery = useAtom(searchQueryAtom)

  const searchResults = useMemo(() => {
    if (!profile || !searchIsActive || searchQuery.length === 0) {
      return null
    }
    return new ProfileSearchResults(profile, searchQuery)
  }, [searchIsActive, searchQuery, profile])

  return (
    <ProfileSearchContext.Provider value={searchResults}>{children}</ProfileSearchContext.Provider>
  )
}

interface SearchViewProps {
  resultIndex: number | null
  numResults: number | null
  selectNext: () => void
  selectPrev: () => void
}

export const SearchView = memo(
  ({numResults, resultIndex, selectNext, selectPrev}: SearchViewProps) => {
    const theme = useTheme()
    const style = getStyle(theme)
    const searchIsActive = useAtom(searchIsActiveAtom)
    const searchQuery = useAtom(searchQueryAtom)
    const setSearchQuery = searchQueryAtom.set
    const setSearchIsActive = searchIsActiveAtom.set

    const onInput = useCallback(
      (ev: Event) => {
        const value = (ev.target as HTMLInputElement).value
        setSearchQuery(value)
      },
      [setSearchQuery],
    )

    const inputRef = useRef<HTMLInputElement | null>(null)

    const close = useCallback(() => setSearchIsActive(false), [setSearchIsActive])

    const selectPrevOrNextResult = useCallback(
      (ev: KeyboardEvent) => {
        if (ev.shiftKey) {
          selectPrev()
        } else {
          selectNext()
        }
      },
      [selectPrev, selectNext],
    )

    const onKeyDown = useCallback(
      (ev: KeyboardEvent) => {
        ev.stopPropagation()

        // Hitting Esc should close the search box
        if (ev.key === 'Escape') {
          setSearchIsActive(false)
        }

        if (ev.key === 'Enter') {
          selectPrevOrNextResult(ev)
        }

        if (ev.key == 'f' && (ev.metaKey || ev.ctrlKey)) {
          if (inputRef.current) {
            // If the input is already focused, select all
            inputRef.current.select()
          }

          // It seems like when an input is focused, the browser find menu pops
          // up without this line. It seems like it's not sufficient to only
          // preventDefault in the window keydown handler.
          ev.preventDefault()
        }
      },
      [setSearchIsActive, selectPrevOrNextResult],
    )

    useEffect(() => {
      const onWindowKeyDown = (ev: KeyboardEvent) => {
        // Cmd+F or Ctrl+F open the search box
        if (ev.key == 'f' && (ev.metaKey || ev.ctrlKey)) {
          // Prevent the browser's search menu from appearing
          ev.preventDefault()

          if (inputRef.current) {
            // If the search box is already open, then re-select it immediately.
            inputRef.current.select()
          } else {
            // Otherwise, focus the search, then focus the input on the next
            // frame, when the search box should have mounted.
            setSearchIsActive(true)
            requestAnimationFrame(() => {
              if (inputRef.current) {
                inputRef.current.select()
              }
            })
          }
        }
      }

      window.addEventListener('keydown', onWindowKeyDown)
      return () => {
        window.removeEventListener('keydown', onWindowKeyDown)
      }
    }, [setSearchIsActive])

    if (!searchIsActive) return null

    return (
      <div className={css(style.searchView)}>
        <span className={css(style.icon)}>
          <SearchIcon size={13} />
        </span>
        <span className={css(style.inputContainer)}>
          <input
            className={css(style.input)}
            placeholder="Filter frames..."
            value={searchQuery}
            onInput={onInput}
            onKeyDown={onKeyDown}
            onKeyUp={stopPropagation}
            onKeyPress={stopPropagation}
            ref={inputRef}
          />
        </span>
        {numResults != null && (
          <Fragment>
            <span className={css(style.resultCount)}>
              {resultIndex == null ? '?' : resultIndex + 1}/{numResults}
            </span>
            <button
              type="button"
              className={css(style.icon, style.button)}
              onClick={selectPrev}
              title="Previous match (Shift+Enter)"
            >
              <ArrowUpIcon size={13} />
            </button>
            <button
              type="button"
              className={css(style.icon, style.button)}
              onClick={selectNext}
              title="Next match (Enter)"
            >
              <ArrowDownIcon size={13} />
            </button>
          </Fragment>
        )}
        <button
          type="button"
          className={css(style.icon, style.button)}
          onClick={close}
          title="Close search (Esc)"
        >
          <CloseIcon size={13} />
        </button>
      </div>
    )
  },
)

const getStyle = withTheme(theme =>
  StyleSheet.create({
    searchView: {
      position: 'absolute',
      top: 8,
      right: 12,
      height: 30,
      width: 260,
      borderWidth: 1,
      borderColor: theme.selectionPrimaryColor,
      borderStyle: 'solid',
      borderRadius: 6,
      boxShadow: '0 6px 20px rgba(0, 0, 0, 0.3)',
      fontSize: FontSize.LABEL,
      boxSizing: 'border-box',
      background: theme.bgElevatedColor,
      color: theme.fgPrimaryColor,
      display: 'flex',
      alignItems: 'center',
      padding: '0 6px',
      zIndex: 5,
    },
    inputContainer: {
      flexShrink: 1,
      flexGrow: 1,
      display: 'flex',
      minWidth: 0,
    },
    input: {
      width: '100%',
      border: 'none',
      background: 'none',
      fontSize: 12,
      lineHeight: '26px',
      color: theme.fgPrimaryColor,
      ':focus': {
        border: 'none',
        outline: 'none',
      },
      '::selection': {
        color: theme.altFgPrimaryColor,
        background: theme.selectionSecondaryColor,
      },
    },
    resultCount: {
      fontSize: 11,
      color: theme.fgSecondaryColor,
      marginRight: 4,
      whiteSpace: 'nowrap',
    },
    icon: {
      flexShrink: 0,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: theme.fgSecondaryColor,
      margin: '0 2px',
    },
    button: {
      background: 'none',
      border: 'none',
      padding: 2,
      borderRadius: 4,
      cursor: 'pointer',
      ':hover': {
        color: theme.fgPrimaryColor,
        background: theme.bgHoverColor,
      },
      ':focus': {
        outline: 'none',
      },
    },
  }),
)
