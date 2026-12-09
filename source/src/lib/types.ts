export type Point = [number, number];
export type Rect = [number, number, number, number];
export type Kind = 'rectangle' | 'ellipse' | 'diamond' | 'line' | 'arrow' | 'freedraw' | 'text' | 'image' | 'embeddable' | 'frame';
export type Tool = 'select' | 'lasso' | 'hand' | 'pencil' | 'eraser' | Kind;
export interface LinkTarget { kind: string; target: string; anchor?: string }
export interface Element {
  [key: string]: unknown;
  id: string; type: Kind; x: number; y: number; width: number; height: number; angle?: number;
  strokeColor: string; backgroundColor: string; fillStyle: string; strokeWidth: number;
  strokeStyle: string; roughness: number; opacity?: number; seed: number;
  roundness?: { type: number; value?: number } | null; groupIds?: string[]; frameId?: string;
  locked?: boolean; link?: string; linkTarget?: LinkTarget; customData?: Record<string, unknown>;
  points?: Point[]; startArrowhead?: string | null; endArrowhead?: string | null;
  elbowed?: boolean; polygon?: boolean;
  /** Miro-style curved connector: `points` is a cubic Bézier's control polygon, rebuilt by `routeCurve` whenever an end moves. */
  bezier?: boolean; startBinding?: string; endBinding?: string;
  pressures?: number[]; simulatePressure?: boolean; wrapText?: boolean;
  /** Excalidraw freedraw: `constant` draws a uniform-width line, `variable` (default) the pressure-shaped stroke. */
  strokeOptions?: { variability?: 'constant' | 'variable'; streamline?: number };
  text?: string; fontSize?: number; fontFamily?: number; textAlign?: string; verticalAlign?: string;
  lineHeight?: number; containerId?: string; imageId?: string;
  crop?: { x: number; y: number; width: number; height: number; naturalWidth: number; naturalHeight: number };
  scale?: Point; name?: string;
}
export interface ImageRef { [key:string]:unknown; path:string;hash:string;link?:string;width:number;height:number }
export interface Camera { x:number;y:number;zoom:number }
export interface Board {
  [key: string]: unknown;
  schemaVersion:number;name:string;
  folder?:string|null;campaign?:string;edited?:boolean;camera:Camera;theme?:'light'|'dark';background:string;
  /** Excalidraw grid, per board (`appState.gridModeEnabled`/`gridSize`/`gridStep`). */
  gridModeEnabled?:boolean;gridSize?:number;gridStep?:number;
  images:Record<string,ImageRef>;elements:Element[];
}
/** Grid look for every board: squares (Excalidraw lines) or dots, opacity 0-100 (the plugin default is 50), and whether drawing snaps to it. */
export interface GridStyle {opacity:number;style:'lines'|'dots';snap:boolean}
export const DEFAULT_GRID_STYLE:GridStyle={opacity:50,style:'lines',snap:false};
export interface Settings {
  [key:string]:unknown;
  vaultPath:string;vaultName:string;boardsDir:string;shortcuts:Record<string,string[]>;uiScale:number;pinnedBoards?:string[];openTabs?:string[];activeTab?:string;snapToObjects?:boolean;keepTool?:boolean;viewMode?:boolean;grid?:GridStyle;
  window?:{x:number;y:number;width:number;height:number;maximized:boolean};
}
export interface Entry {file:string;name:string;folder:string;edited:boolean;mtime:number;size:number;thumbnail:string}
export interface Recent {file:string;opened:number}
export interface Shortcut {id:string;label:string;defaults:string[]}
/** Image copied into the app data (`data/images`), as returned by the backend. */
export interface StoredImage {id:string;ref:ImageRef;width?:number;height?:number}
export interface Media {key:string;width:number;height:number;missing:boolean}
export interface Loaded {profile?:Record<string,number>;board:Board;fingerprint:string;media:Record<string,Media>}
export interface Bootstrap {folders:string[];settings:Settings;entries:Entry[];recents:Recent[];shortcuts:Shortcut[];args:string[]}
export interface Note {backendMs?:number;markdown:string;classes:string[];rel:string;name:string;version:string;customData?:Record<string,unknown>}
export interface ImportEntry {rel:string;campaign:string}
export const clone = <T>(v:T):T => structuredClone(v);
export const uid = () => `bp-${crypto.randomUUID()}`;
export function newElement(type:Kind,p:Point):Element {
  return {id:uid(),type,x:p[0],y:p[1],width:1,height:1,strokeColor:'#1e1e1e',backgroundColor:'transparent',fillStyle:'solid',strokeWidth:2,strokeStyle:'solid',roughness:1,seed:Math.floor(Math.random()*2147483647),groupIds:[]};
}
export const fontFamily = (id=5) => ({1:'Virgil',2:'Liberation Sans',3:'Cascadia',5:'Excalifont',6:'Nunito',7:'Lilita One',8:'Comic Shanns'}[id] ?? 'Excalifont');
