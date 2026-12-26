import * as THREE from 'three';
import { U, COMMON_GLSL } from '../core/shaderlib.js';

export class Sky {
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: U, side: THREE.BackSide, depthWrite: false,
      vertexShader: `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }`,
      fragmentShader: `${COMMON_GLSL} varying vec3 vD;
        void main(){ vec3 d=normalize(vD); vec3 c=skyBase(d); float s=dot(d,uSunDir);
          if(uNight>.5){ // stars, moon, aurora
            vec2 q=vec2(atan(d.x,-d.z)*36.,asin(clamp(d.y,-1.,1.))*42.); vec2 id=floor(q); vec3 h=hash32(id); vec2 f=fract(q)-.5-(h.xy-.5)*.7; float st=smoothstep(.09*h.z+.012,.0,length(f))*step(.62,h.z); st*=.5+.5*sin(uTime*(1.+h.x*3.)+h.y*20.); c+=st*vec3(.75,.88,1.)*1.5*smoothstep(.02,.3,d.y);
            float m=smoothstep(.99935,.9995,s); c=mix(c,vec3(1.5,1.6,1.75)*(.82+.18*texture(uNoise,d.xy*4.).g),m); c+=vec3(.25,.4,.7)*pow(sat(s),260.)*.55;
            float au=0.; vec3 ac=vec3(0.); for(int i=0;i<3;i++){ float fi=float(i); float az=atan(d.x,-d.z); float w=az*1.25+fi*.7; float b=.17+.13*fi+.085*sin(w*1.7+uTime*.055+fi*2.)+.05*sin(w*4.3-uTime*.085+fi);
              float hgt=d.y-b; float ray=texture(uNoise,vec2(az*.85+fi*.31+uTime*.0035,fi*.2+uTime*.003)).g*.65+texture(uNoise,vec2(az*3.1-uTime*.007,fi*.4)).b*.5; float v=smoothstep(-.012,.012,hgt)*exp(-max(hgt,0.)*(6.5-ray*3.2)); v*=smoothstep(.22,.78,ray)*(.55+.45*sin(w*2.1+fi*3.+uTime*.04));
              ac+=max(v,0.)*mix(vec3(.08,1.0,.52),vec3(.55,.18,.95),smoothstep(.02,.34,hgt)); }
            c+=ac*.95*smoothstep(-.02,.1,d.y); }
          else { float disc=smoothstep(.99955,.99972,s); c=mix(c,uSunCol*7.,disc); c+=uSunCol*(pow(sat(s),900.)*1.6+pow(sat(s),90.)*.22);
            // soft shafts fanning out of the sun
            vec3 up=normalize(cross(uSunDir,vec3(1.,0.,.2))), rt=cross(up,uSunDir); float an=atan(dot(d,up),dot(d,rt)); float ry=texture(uNoise,vec2(an*.32+uTime*.0012,.37)).g; c+=uSunCol*smoothstep(.45,.8,ry)*pow(sat(s),9.)*.16; }
          if(d.y>-.03&&uCloudAmt>0.){ // painted cumulus: flat base, billowing lit crown
            float az=atan(d.x,-d.z)+uTime*.0009, el=asin(clamp(d.y,-1.,1.)); vec4 best=vec4(0.); 
            for(int L=0;L<3;L++){ float fl=float(L); float cw=.34+.30*fl; float base=.035+.10*fl+.055*fl*fl; float hgt=.085+.06*fl; float ci=floor(az/cw);
              for(int j=-1;j<=1;j++){ float id=ci+float(j); vec3 h=hash32(vec2(id+7.,fl*13.+3.)); if(h.x>(uCloudAmt*1.35+.12)*(1.-fl*.30)) continue;
                float cx=(id+.5+(h.y-.5)*.7)*cw, w=cw*(.42+.34*h.z), hh=hgt*(.55+.75*h.y); vec2 q=vec2((az-cx)/w,(el-base-(h.z-.5)*.05)/hh); if(abs(q.x)>1.4||q.y>1.7||q.y<-.5) continue;
                vec2 uv=vec2(az,el)*(1.25-.28*fl)+h.yz*3.; float n=texture(uNoise,uv*.9).b*.52+texture(uNoise,uv*2.3+.4).b*.30+texture(uNoise,uv*5.6).b*.18; 
                vec2 so=normalize(vec2(sin(atan(uSunDir.x,-uSunDir.z)-az+uTime*.0009),uSunDir.y-d.y+.25))*.022; float m=texture(uNoise,(uv+so)*.9).b*.52+texture(uNoise,(uv+so)*2.3+.4).b*.30+texture(uNoise,(uv+so)*5.6).b*.18;
                float body=1.-length(vec2(q.x,q.y>0.?q.y*.92:q.y*3.4)); float dn=body*2.1+(n-.60)*1.2; float a=smoothstep(.02,.10,dn); if(a<=0.) continue;
                float puff=smoothstep(.30,.80,n); float lit=sat(.26+(n-m)*(1.5-.45*fl)+q.y*.62+puff*(.30-.07*fl)); lit=mix(lit,softBand(lit,.36,.13)*.55+softBand(lit,.66,.13)*.45,.55); float edge=1.-smoothstep(.04,.42,dn);
                if(a>best.a*.6||fl<.5) best=vec4(lit,edge,fl,max(a,best.a)); } }
            if(best.a>0.){ vec3 cc=mix(uCloudShade,uCloud,best.x); cc+=uSunCol*pow(sat(s),5.)*best.y*.7; cc=mix(cc,skyBase(vec3(d.x,max(d.y,.03),d.z)),.42*(1.-smoothstep(.02,.20,d.y))+.08); c=mix(c,cc,best.a*smoothstep(-.02,.03,d.y)); }
            float ci=texture(uNoise,vec2(az*.55+el*.8,el*3.2-az*.25)).g*texture(uNoise,vec2(az*1.6,el*9.)).g; c=mix(c,uCloud,smoothstep(.34,.62,ci)*.35*smoothstep(.12,.4,d.y)); }
          gl_FragColor=vec4(c,1.); }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5; // after opaque, so it only fills what is left
  }
}
