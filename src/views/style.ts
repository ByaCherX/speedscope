import {StyleSheet} from 'aphrodite'

export enum FontFamily {
  MONOSPACE = 'Consolas, "Source Code Pro", Courier, monospace',
  SANS_SERIF = 'Consolas, "Source Sans Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
}

export enum FontSize {
  LABEL = 11,
  TITLE = 13,
  BIG_BUTTON = 18,
}

export enum Sizes {
  MINIMAP_HEIGHT = 100,
  DETAIL_VIEW_HEIGHT = 160,
  TOOLTIP_WIDTH_MAX = 900,
  TOOLTIP_HEIGHT_MAX = 100,
  SEPARATOR_HEIGHT = 1,
  FRAME_HEIGHT = 22,
  TOOLBAR_HEIGHT = 46,
  TOOLBAR_TAB_HEIGHT = 34,
  HEADER_TABS_HEIGHT = 38,
  CALL_TREE_ROW_HEIGHT = 28,
}

export enum Duration {
  HOVER_CHANGE = '0.07s',
}

export enum ZIndex {
  PROFILE_SELECT = 1,
  HOVERTIP = 2,
}

export const commonStyle = StyleSheet.create({
  fillY: {
    height: '100%',
  },
  fillX: {
    width: '100%',
  },
  hbox: {
    display: 'flex',
    flexDirection: 'row',
    position: 'relative',
    overflow: 'hidden',
  },
  vbox: {
    display: 'flex',
    flexDirection: 'column',
    position: 'relative',
    overflow: 'hidden',
  },
})
