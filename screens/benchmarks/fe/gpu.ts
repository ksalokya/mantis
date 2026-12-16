/**
 * GPU benchmark: renders a heavy ray-marched scene with WebGL2 into an off-screen canvas
 * as fast as the browser allows, then scores average frames per second × 100.
 */
const FRAG = `#version 300 es
precision highp float;
uniform float t; uniform vec2 r; out vec4 o;
float map(vec3 p){ vec3 q=mod(p,4.)-2.; return length(q)-1.+.25*sin(3.*p.x+t)*sin(3.*p.y)*sin(3.*p.z); }
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-r)/r.y; vec3 ro=vec3(0,0,t*2.), rd=normalize(vec3(uv,1.5)); float d=0.;
  for(int i=0;i<160;i++){ float h=map(ro+rd*d); if(h<.001||d>60.) break; d+=h*.7; }
  vec3 p=ro+rd*d; vec2 e=vec2(.001,0);
  vec3 n=normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));
  o=vec4(vec3(.2,.85,1.)*max(dot(n,normalize(vec3(1,2,-1))),0.)*exp(-d*.04),1);
}`;
const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0,1); }`;

export function runGpuBenchmark(seconds: number, shouldStop: () => string | undefined, onFrame: (elapsed: number, fps: number) => void): Promise<{ score: number; seconds: number; stoppedEarly?: string }> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const gl = canvas.getContext('webgl2', { powerPreference: 'high-performance', antialias: false });
    if (!gl) return reject(new Error('WebGL2 is not available, so the GPU benchmark cannot run.'));
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const ut = gl.getUniformLocation(prog, 't');
    gl.uniform2f(gl.getUniformLocation(prog, 'r'), canvas.width, canvas.height);
    const pixel = new Uint8Array(4);
    const start = performance.now();
    let frames = 0;
    const frame = () => {
      const elapsed = (performance.now() - start) / 1000;
      const why = shouldStop();
      if (elapsed >= seconds || why) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return resolve({ score: (frames / Math.max(0.001, elapsed)) * 100, seconds: Math.round(elapsed), stoppedEarly: why });
      }
      for (let i = 0; i < 4; i++) {
        gl.uniform1f(ut, elapsed + i * 0.01);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        frames++;
      }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // wait for the GPU to finish
      onFrame(elapsed, frames / Math.max(0.001, elapsed));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}
