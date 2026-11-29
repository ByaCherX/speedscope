import {StyleSheet} from 'aphrodite'
import {FontFamily, FontSize, Sizes} from './style'
import {withTheme} from './themes/theme'

export const getFlamechartStyle = withTheme(theme =>
  StyleSheet.create({
    hoverCount: {
      color: theme.weightColor,
      fontWeight: 600,
    },
    fill: {
      width: '100%',
      height: '100%',
      position: 'absolute',
      left: 0,
      top: 0,
    },
    minimap: {
      height: Sizes.MINIMAP_HEIGHT,
      borderBottom: `1px solid ${theme.borderColor}`,
    },
    panZoomView: {
      flex: 1,
    },

    detailView: {
      display: 'grid',
      height: Sizes.DETAIL_VIEW_HEIGHT,
      overflow: 'hidden',
      gridTemplateColumns: '150px 150px 1fr',
      gap: 10,
      padding: 10,
      boxSizing: 'border-box',
      borderTop: `1px solid ${theme.borderColor}`,
      fontSize: FontSize.LABEL,
      fontFamily: FontFamily.SANS_SERIF,
      position: 'absolute',
      background: theme.bgSecondaryColor,
      width: '100vw',
      bottom: 0,
    },
    stackTraceViewPadding: {
      padding: '6px 10px',
    },
    stackTraceView: {
      height: Sizes.DETAIL_VIEW_HEIGHT - 22,
      lineHeight: '18px',
      background: theme.bgPrimaryColor,
      border: `1px solid ${theme.borderColor}`,
      borderRadius: 6,
      overflow: 'auto',
      fontFamily: FontFamily.MONOSPACE,
      '::-webkit-scrollbar': {
        background: theme.bgPrimaryColor,
      },
      '::-webkit-scrollbar-thumb': {
        background: theme.fgSecondaryColor,
        borderRadius: 20,
        border: `3px solid ${theme.bgPrimaryColor}`,
        ':hover': {
          background: theme.fgPrimaryColor,
        },
      },
    },
    stackLine: {
      whiteSpace: 'nowrap',
    },
    stackFileLine: {
      color: theme.fgSecondaryColor,
    },
    statsTable: {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gridTemplateRows: '26px 24px 1fr',
      gridGap: '1px 1px',
      textAlign: 'center',
      borderRadius: 6,
      overflow: 'hidden',
      border: `1px solid ${theme.borderColor}`,
      background: theme.borderColor,
    },
    statsTableHeader: {
      gridColumn: '1 / 3',
      fontWeight: 600,
      fontSize: 11,
      letterSpacing: '0.02em',
    },
    statsTableCell: {
      position: 'relative',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      fontFamily: FontFamily.MONOSPACE,
      fontSize: 11,
    },
    thisInstanceCell: {
      background: theme.bgPrimaryColor,
      color: theme.fgPrimaryColor,
      borderTop: `2px solid ${theme.selectionPrimaryColor}`,
    },
    allInstancesCell: {
      background: theme.bgPrimaryColor,
      color: theme.fgPrimaryColor,
      borderTop: `2px solid ${theme.appCodeColor}`,
    },
    barDisplay: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      background: theme.selectionSecondaryColor,
      opacity: 0.45,
      width: '100%',
    },
  }),
)
