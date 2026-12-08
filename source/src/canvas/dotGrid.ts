import { Geometry, Mesh, Shader, UniformGroup, type MeshGeometry } from 'pixi.js';

/** Dot spacing (CSS px) where a finer dot level starts fading in, and where it is fully shown. */
export const DOT_FADE_FROM=10,DOT_FADE_TO=20;

/** Dot levels at `zoom`: `gap` is the finest level shown (world units), `fade` its opacity (0–1), `bold` whether it is a bold level.
 *  The next level (`gap*grow`) is always fully shown, so zooming crossfades one level into the next instead of popping. */
export function dotLevels(size:number,step:number,zoom:number):{gap:number;grow:number;fade:number;bold:boolean}{
  const grow=step>1?step:5;let gap=size,k=0;while(gap*zoom<DOT_FADE_FROM&&k<40){gap*=grow;k++;}
  const t=Math.max(0,Math.min(1,(gap*zoom-DOT_FADE_FROM)/(DOT_FADE_TO-DOT_FADE_FROM)));
  return {gap,grow,fade:t*t*(3-2*t),bold:step>1&&k>0};
}

const vertex=`in vec2 aPosition;out vec2 vPos;
uniform mat3 uProjectionMatrix;uniform mat3 uWorldTransformMatrix;uniform mat3 uTransformMatrix;
void main(){mat3 mvp=uProjectionMatrix*uWorldTransformMatrix*uTransformMatrix;gl_Position=vec4((mvp*vec3(aPosition,1.0)).xy,0.0,1.0);vPos=aPosition;}`;
// Each pixel finds its nearest grid crossing on two levels and draws an anti-aliased round dot of a fixed screen size there.
const fragment=`precision highp float;
in vec2 vPos;out vec4 finalColor;
uniform vec2 uSize;uniform vec2 uOffset;uniform float uZoom;uniform float uRes;uniform float uGap;uniform float uGrow;uniform float uFade;
uniform float uFineR;uniform float uCoarseR;uniform vec3 uFine;uniform vec3 uCoarse;uniform float uAlpha;
float dots(vec2 w,float gap,float r){vec2 d=(w/gap-floor(w/gap+0.5))*gap*uZoom*uRes;return clamp(r+0.5-length(d),0.0,1.0);}
void main(){vec2 w=uOffset+vPos*uSize/uZoom;float c=dots(w,uGap*uGrow,uCoarseR);float f=dots(w,uGap,uFineR)*uFade;
  float a=max(c,f)*uAlpha;vec3 col=c>=f?uCoarse:uFine;finalColor=vec4(col*a,a);}`;

const rgb=(out:Float32Array,hex:string)=>{const n=parseInt(hex.slice(1,7),16);out[0]=(n>>16&255)/255;out[1]=(n>>8&255)/255;out[2]=(n&255)/255;};

/** Dot grid drawn by one full-screen shader: panning and zooming only change uniforms, so it costs the same at any zoom. */
export class DotGrid {
  private uniforms=new UniformGroup({
    uSize:{value:new Float32Array(2),type:'vec2<f32>'},uOffset:{value:new Float32Array(2),type:'vec2<f32>'},uZoom:{value:1,type:'f32'},uRes:{value:1,type:'f32'},
    uGap:{value:20,type:'f32'},uGrow:{value:5,type:'f32'},uFade:{value:1,type:'f32'},uFineR:{value:1,type:'f32'},uCoarseR:{value:1.5,type:'f32'},
    uFine:{value:new Float32Array(3),type:'vec3<f32>'},uCoarse:{value:new Float32Array(3),type:'vec3<f32>'},uAlpha:{value:1,type:'f32'},
  });
  private built?:Mesh<MeshGeometry,Shader>;
  /** Built on first use: compiling the program needs a browser (renderer tests run without one). */
  get mesh():Mesh<MeshGeometry,Shader>{return this.built??=new Mesh<MeshGeometry,Shader>({geometry:new Geometry({attributes:{aPosition:[0,0,1,0,1,1,0,1]},indexBuffer:[0,1,2,0,2,3]}) as unknown as MeshGeometry,
    shader:Shader.from({gl:{vertex,fragment,name:'dot-grid'},resources:{dotUniforms:this.uniforms}})});}
  /** `x`,`y`: world point at the screen's top-left; `width`,`height` in CSS px; colors as #rrggbb. */
  update(o:{x:number;y:number;zoom:number;width:number;height:number;dpr:number;size:number;step:number;regular:string;bold:string;alpha:number}){
    const u=this.uniforms.uniforms,l=dotLevels(o.size,o.step,o.zoom),period=l.gap*l.grow;
    this.mesh.scale.set(o.width,o.height);
    u.uSize[0]=o.width;u.uSize[1]=o.height;u.uZoom=o.zoom;u.uRes=o.dpr;u.uGap=l.gap;u.uGrow=l.grow;u.uFade=l.fade;
    // The pattern repeats every coarse cell, so the offset stays small and precise however far the camera is.
    u.uOffset[0]=o.x-Math.floor(o.x/period)*period;u.uOffset[1]=o.y-Math.floor(o.y/period)*period;
    const bold=o.step>1;u.uFineR=(l.bold?1.5:1)*o.dpr;u.uCoarseR=(bold?1.5:1)*o.dpr;
    rgb(u.uFine,l.bold?o.bold:o.regular);rgb(u.uCoarse,bold?o.bold:o.regular);u.uAlpha=Math.min(1,o.alpha*1.6);
  }
}
