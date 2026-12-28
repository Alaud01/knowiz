#!/usr/bin/env python3
# Usage: python3 scripts/invert_palette.py ink=#1a1d46 bg=#f4f0eb ...  -> dark-mode values for styles.css
"""Perceptual brightness inverse: keep hue and relative saturation, flip perceived lightness.
Lightness uses Ottosson's Okhsl 'toe' (≈ CIELAB L*); saturation is chroma relative to the
max in-gamut chroma at that lightness+hue (the Okhsl idea), found by bisection."""
import math, sys
def s2l(c): return c/12.92 if c<=0.04045 else ((c+0.055)/1.055)**2.4
def l2s(c): return 12.92*c if c<=0.0031308 else 1.055*c**(1/2.4)-0.055
def hx(h): return [int(h[i:i+2],16)/255 for i in (1,3,5)]
def tohex(c): return '#%02x%02x%02x'%tuple(round(min(1,max(0,x))*255) for x in c)
def lin_to_oklab(r,g,b):
    l=(0.4122214708*r+0.5363325363*g+0.0514459929*b)**(1/3); m=(0.2119034982*r+0.6806995451*g+0.1073969566*b)**(1/3); s=(0.0883024619*r+0.2817188376*g+0.6299787005*b)**(1/3)
    return (0.2104542553*l+0.7936177850*m-0.0040720468*s, 1.9779984951*l-2.4285922050*m+0.4505937099*s, 0.0259040371*l+0.7827717662*m-0.8086757660*s)
def oklab_to_lin(L,a,b):
    l=(L+0.3963377774*a+0.2158037573*b)**3; m=(L-0.1055613458*a-0.0638541728*b)**3; s=(L-0.0894841775*a-1.2914855480*b)**3
    return (4.0767416621*l-3.3077115913*m+0.2309699292*s, -1.2684380046*l+2.6097574011*m-0.3413193965*s, -0.0041960863*l-0.7034186147*m+1.7076147010*s)
k1,k2=0.206,0.03; k3=(1+k1)/(1+k2)
def toe(x): return 0.5*(k3*x-k1+math.sqrt((k3*x-k1)**2+4*k2*k3*x))
def toe_inv(x): return (x*x+k1*x)/(k3*(x+k2))
def in_gamut(L,C,H):
    a,b=C*math.cos(H),C*math.sin(H); return all(-1e-6<=v<=1+1e-6 for v in oklab_to_lin(L,a,b))
def cmax(L,H):
    lo,hi=0.0,0.5
    for _ in range(40):
        mid=(lo+hi)/2
        if in_gamut(L,mid,H): lo=mid
        else: hi=mid
    return lo
def invert(h):
    L,a,b=lin_to_oklab(*[s2l(x) for x in hx(h)]); C=math.hypot(a,b); H=math.atan2(b,a)
    rel=C/cmax(L,H) if C>1e-5 else 0.0
    L2=toe_inv(1-toe(L)); C2=rel*cmax(L2,H)
    return tohex([l2s(x) for x in oklab_to_lin(L2,C2*math.cos(H),C2*math.sin(H))])
def lum(h): r,g,b=[s2l(x) for x in hx(h)]; return 0.2126*r+0.7152*g+0.0722*b
def contrast(x,y): p,q=sorted([lum(x),lum(y)],reverse=True); return (p+0.05)/(q+0.05)
if __name__=='__main__':
    for arg in sys.argv[1:]:
        name,h=arg.split('=')
        print(f'{name:12} {h} -> {invert(h)}')
