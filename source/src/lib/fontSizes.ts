/** Font size buttons of Obsidian Excalidraw (zsviczian fork, actionProperties.tsx): XS 12, S 16, M 20, L 28, XL 36.
 * Click: the plain size. Shift+click: a size scaled to the current zoom. Alt+click: the Fibonacci series (Shift+Alt: zoomed Fibonacci). */
export const FONT_SIZES=[12,16,20,28,36];
const FIBONACCI=[
  [110.92,68.56,42.38,26.22,16.21,10,6.17,3.81,2.37,1.48,.91,.56,.34],
  [177.38,109.63,67.75,41.9,25.91,16,9.9,6.14,3.83,2.29,1.47,.9,.57],
  [287.06,177.43,109.64,67.73,41.92,26,16.01,9.92,6.1,3.75,2.34,1.41,.87],
  [464.44,287.11,177.44,109.65,67.76,42,25.9,15.97,9.93,6.12,3.82,2.3,1.46],
  [751.52,464.45,287.08,177.42,109.67,68,41.89,25.93,15.99,9.88,6.07,3.77,2.35],
];
const NORMAL=[
  [136.67,91.13,60.74,40.51,26.98,18.01,12,8.01,5.34,3.54,2.36,1.59,1.04,.72,.48],
  [182.22,121.46,80,53,35.99,23.96,16,10.68,7.1,4.74,3.16,2.11,1.45,.97,.66],
  [227.82,151.88,101.25,67.51,44.95,29.98,20,13.31,8.85,5.97,3.95,2.68,1.77,1.19,.82],
  [318.96,212.59,141.8,94.51,62.98,42.01,28,18.63,12.45,8.26,5.52,3.7,2.47,1.61,1.07],
  [410.02,273.42,182.28,121.5,81,54,36,24.01,16.05,10.69,7.13,4.78,3.12,2.07,1.38],
];
// Upper zoom bound of each column (the last one runs to 100).
const FIBONACCI_ZOOM=[.12,.19,.31,.5,.81,1.31,2.12,3.43,5.54,8.97,14.52,23.49,100];
const NORMAL_ZOOM=[.11,.16,.25,.37,.56,.83,1.25,1.88,2.81,4.22,6.33,9.49,14.24,21.36,100];
const pick=(table:number[][],limits:number[],row:number,zoom:number)=>{const i=limits.findIndex(limit=>zoom<limit);return i<0?FONT_SIZES[row]:table[row][i];};
/** Size a font size button applies (`getFontSize`). */
export function fontSizeFor(button:number,zoom:number,shift=false,alt=false):number{const row=FONT_SIZES.indexOf(button);if(row<0)return button;const z=shift?zoom:1;return alt?pick(FIBONACCI,FIBONACCI_ZOOM,row,z):pick(NORMAL,NORMAL_ZOOM,row,z);}
/** Button that shows as active for a size: its row in the normal table, then in the Fibonacci table. */
export function fontSizeButton(size:number):number|undefined{for(const table of [NORMAL,FIBONACCI]){const row=table.findIndex(values=>values.includes(size));if(row>=0)return FONT_SIZES[row];}return undefined;}
