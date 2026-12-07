import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type JSX } from 'react';
import type { EstadoNucleoLuna } from '../fontes/core-luna.js';

interface Referencia { current: EstadoNucleoLuna; pulsoOperacional: number; }
const CORES = { healthy: '#f2ede4', degraded: '#e5a540', offline: '#687285', unknown: '#9ba5b8' };
const VERTICE = `varying float vFrente;varying vec3 vPosicao;
void main(){vPosicao=position;vFrente=(normalMatrix*normalize(position)).z;
gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const FRAGMENTO_MALHA = `uniform vec3 uCor;uniform float uEnergia;uniform float uTempo;
varying float vFrente;varying vec3 vPosicao;
void main(){float frente=smoothstep(-0.4,0.7,vFrente);
float centro=1.0-0.56*smoothstep(0.78,1.0,vFrente);
float luz=0.95+0.05*sin(vPosicao.y*7.0-uTempo*0.24);
gl_FragColor=vec4(uCor*(1.18+frente*0.35),mix(0.034,0.27,frente)*centro*luz*uEnergia);
#include <colorspace_fragment>
}`;
const FRAGMENTO_CONTORNO = `uniform vec3 uCor;uniform float uEnergia;varying float vFrente;
void main(){float borda=pow(1.0-abs(vFrente),3.0);
gl_FragColor=vec4(uCor*1.15,borda*0.18*uEnergia);
#include <colorspace_fragment>
}`;
const VERTICE_LUZ = `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const FRAGMENTO_LUZ = `uniform vec3 uCor;uniform float uEnergia;uniform float uOpacidade;varying vec2 vUv;
void main(){vec2 p=(vUv-0.5)*2.0;float brilho=exp(-dot(p,p)*4.6);
gl_FragColor=vec4(uCor,brilho*uOpacidade*uEnergia);
#include <colorspace_fragment>
}`;
const CONFIGURACAO_ORBITAS = [
  { raio: 2.68, altura: .50, rotacao: new THREE.Euler(.20, -.13, -.10), velocidade: .075, fase: .6, opacidade: .50 },
  { raio: 2.45, altura: .60, rotacao: new THREE.Euler(.32, .18, .26), velocidade: -.053, fase: 2.3, opacidade: .34 },
  { raio: 2.12, altura: .63, rotacao: new THREE.Euler(-.32, -.18, -.47), velocidade: .063, fase: 4.5, opacidade: .28 },
];
function criarElipse(raio: number, altura: number): THREE.BufferGeometry {
  return new THREE.BufferGeometry().setFromPoints(Array.from({ length: 193 }, (_, i) => {
    const angulo = i / 192 * Math.PI * 2; return new THREE.Vector3(Math.cos(angulo) * raio, Math.sin(angulo) * altura, 0);
  }));
}
function criarBase(): THREE.BufferGeometry {
  const coordenadas: number[] = [];
  for (let anel = 0; anel < 15; anel++) {
    const raio = .69 + anel * .108;
    for (let segmento = 0; segmento < 128; segmento++) for (const passo of [0, 1]) {
      const angulo = (segmento + passo) / 128 * Math.PI * 2;
      // A altura aparente não depende da profundidade: evita cancelamento na projeção frontal.
      coordenadas.push(Math.cos(angulo) * raio, -1.31 + Math.sin(angulo) * (.055 + anel * .006), Math.sin(angulo) * .04 + .1);
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coordenadas, 3));
}

function atualizarPontos(no: THREE.Points | null, opacidade: number, cor: THREE.Color, branco: THREE.Color): void {
  if (!no) return;
  const material = no.material as THREE.PointsMaterial;
  material.opacity = opacidade; material.color.copy(cor).lerp(branco, .32);
}

/** Perfil exclusivo da infraestrutura. Particulas e orbitas sao ambiente, nunca sinal de audio. */
export function NucleoOperacional({ referencia }: { referencia: Referencia }): JSX.Element {
  const globo = useRef<THREE.Group>(null), orbitas = useRef<THREE.Group>(null), vertices = useRef<THREE.Points>(null), focos = useRef<THREE.Points>(null), luzes = useRef<THREE.Points>(null);
  const { invalidate, setFrameloop, camera, size } = useThree();
  const tempo = useRef(0), energia = useRef(.65), ultimoPulso = useRef(referencia.pulsoOperacional), pulso = useRef(0);
  const cor = useMemo(() => new THREE.Color(CORES.unknown), []);
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const aspecto = Math.max(1, size.width) / Math.max(1, size.height);
    // Margem para o volume completo, luzes orbitais e base nos paineis estreitos.
    camera.position.z = Math.max(5.85, 2.96 / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspecto));
    camera.updateProjectionMatrix(); invalidate();
  }, [camera, size.width, size.height, invalidate]);
  const recursos = useMemo(() => {
    const triangulos = new THREE.IcosahedronGeometry(1.46, 7), malha = new THREE.WireframeGeometry(triangulos);
    const unicos = new Map<string, number[]>(), posicoes = triangulos.getAttribute('position');
    for (let i = 0; i < posicoes.count; i++) {
      const x = posicoes.getX(i), y = posicoes.getY(i), z = posicoes.getZ(i);
      unicos.set(`${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`, [x, y, z]);
    }
    triangulos.dispose();
    const coordenadas = [...unicos.values()];
    const pontosMalha = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coordenadas.filter((_, i) => i % 3 === 0).flat(), 3));
    const pontosFocais = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coordenadas.filter((_, i) => i % 83 === 0).flat(), 3));
    const uniformes = { uCor: { value: new THREE.Color(CORES.unknown) }, uEnergia: { value: .65 }, uTempo: { value: 0 } };
    const materialMalha = new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader: FRAGMENTO_MALHA, uniforms: uniformes, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    const materialContorno = new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader: FRAGMENTO_CONTORNO, uniforms: uniformes, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    const materialAtmosfera = new THREE.ShaderMaterial({ vertexShader: VERTICE_LUZ, fragmentShader: FRAGMENTO_LUZ, uniforms: { ...uniformes, uOpacidade: { value: .085 } }, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    const materialPlataforma = new THREE.ShaderMaterial({ vertexShader: VERTICE_LUZ, fragmentShader: FRAGMENTO_LUZ, uniforms: { ...uniformes, uOpacidade: { value: .08 } }, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    const linhas = CONFIGURACAO_ORBITAS.map(item => new THREE.Line(criarElipse(item.raio, item.altura), new THREE.LineBasicMaterial({ color: CORES.healthy, transparent: true, opacity: item.opacidade, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending })));
    const pontosOrbitais = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(18).fill(0), 3));
    const base = criarBase(), materialBase = new THREE.LineBasicMaterial({ color: '#25b9db', transparent: true, opacity: .13, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending });
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const contexto = canvas.getContext('2d');
    if (contexto) {
      const brilho = contexto.createRadialGradient(64, 64, 0, 64, 64, 64);
      brilho.addColorStop(0, '#ffffff'); brilho.addColorStop(.06, '#e0ffff'); brilho.addColorStop(.15, '#9df2ff'); brilho.addColorStop(.32, '#41d4edaa'); brilho.addColorStop(.65, '#27b5dd24'); brilho.addColorStop(1, '#11a7d000');
      contexto.fillStyle = brilho; contexto.fillRect(0, 0, 128, 128);
    }
    return { malha, pontosMalha, pontosFocais, uniformes, materialMalha, materialContorno, materialAtmosfera, materialPlataforma, linhas, pontosOrbitais, base, materialBase, textura: new THREE.CanvasTexture(canvas), vetor: new THREE.Vector3(), branco: new THREE.Color('#e3fdff') };
  }, []);
  useEffect(() => () => {
    recursos.malha.dispose(); recursos.pontosMalha.dispose(); recursos.pontosFocais.dispose(); recursos.pontosOrbitais.dispose(); recursos.base.dispose(); recursos.textura.dispose();
    recursos.materialMalha.dispose(); recursos.materialContorno.dispose(); recursos.materialAtmosfera.dispose(); recursos.materialPlataforma.dispose(); recursos.materialBase.dispose();
    recursos.linhas.forEach(linha => { linha.geometry.dispose(); linha.material.dispose(); });
  }, [recursos]);
  useEffect(() => {
    const visibilidade = (): void => { setFrameloop(document.hidden || referencia.current.visivel === false ? 'demand' : 'always'); invalidate(); };
    document.addEventListener('visibilitychange', visibilidade);
    return () => document.removeEventListener('visibilitychange', visibilidade);
  }, [invalidate, referencia, setFrameloop]);
  useFrame((quadro, intervalo) => {
    const estado = referencia.current, indisponivel = estado.mode === 'unavailable';
    const parado = indisponivel || estado.visivel === false || document.hidden, delta = Math.min(intervalo, .05);
    energia.current = indisponivel ? .22 : THREE.MathUtils.damp(energia.current, estado.health === 'unknown' ? .6 : 1, 5, delta);
    cor.set(CORES[estado.health]);
    if (indisponivel) recursos.uniformes.uCor.value.copy(cor); else recursos.uniformes.uCor.value.lerp(cor, 1 - Math.exp(-5 * delta));
    if (ultimoPulso.current !== referencia.pulsoOperacional) { ultimoPulso.current = referencia.pulsoOperacional; if (!parado) pulso.current = 1; }
    pulso.current = THREE.MathUtils.damp(pulso.current, 0, 4, delta); recursos.uniformes.uEnergia.value = energia.current + pulso.current * .12;
    if (!parado) tempo.current += delta; recursos.uniformes.uTempo.value = tempo.current;
    if (globo.current) globo.current.rotation.set(-.13, tempo.current * .024, .035);
    if (orbitas.current) { orbitas.current.rotation.y = Math.sin(tempo.current * .07) * .06; orbitas.current.rotation.z = Math.sin(tempo.current * .05) * .018; }
    const posicoes = recursos.pontosOrbitais.getAttribute('position');
    recursos.linhas.forEach((linha, i) => {
      const item = CONFIGURACAO_ORBITAS[i]!;
      if (indisponivel) linha.material.color.copy(cor); else linha.material.color.lerp(cor, 1 - Math.exp(-5 * delta));
      linha.material.opacity = item.opacidade * energia.current;
      for (let ponto = 0; ponto < 2; ponto++) {
        const angulo = tempo.current * item.velocidade + item.fase + ponto * Math.PI;
        recursos.vetor.set(Math.cos(angulo) * item.raio, Math.sin(angulo) * item.altura, .025).applyEuler(item.rotacao);
        posicoes.setXYZ(i * 2 + ponto, recursos.vetor.x, recursos.vetor.y, recursos.vetor.z);
      }
    });
    posicoes.needsUpdate = true;
    atualizarPontos(vertices.current, energia.current * .58, recursos.uniformes.uCor.value, recursos.branco);
    atualizarPontos(focos.current, energia.current * .73, recursos.uniformes.uCor.value, recursos.branco);
    atualizarPontos(luzes.current, energia.current * .95, recursos.uniformes.uCor.value, recursos.branco);
    recursos.materialBase.color.copy(recursos.uniformes.uCor.value); recursos.materialBase.opacity = energia.current * .13;
    if (parado && quadro.frameloop !== 'demand') setFrameloop('demand');
  });
  return <>
    <mesh position={[0, .06, -.55]} material={recursos.materialAtmosfera}><planeGeometry args={[5.6, 3.7]} /></mesh>
    <group ref={globo} position={[0, .10, 0]}>
      <lineSegments geometry={recursos.malha} material={recursos.materialMalha} />
      <mesh material={recursos.materialContorno}><sphereGeometry args={[1.48, 56, 40]} /></mesh>
      <points ref={vertices} geometry={recursos.pontosMalha}><pointsMaterial map={recursos.textura} color="#9aefff" size={.055} transparent opacity={.58} toneMapped={false} depthWrite={false} blending={THREE.AdditiveBlending} /></points>
      <points ref={focos} geometry={recursos.pontosFocais}><pointsMaterial map={recursos.textura} color="#dcfbff" size={.19} transparent opacity={.73} toneMapped={false} depthWrite={false} blending={THREE.AdditiveBlending} /></points>
    </group>
    <group ref={orbitas} position={[0, .10, 0]}>
      {recursos.linhas.map((linha, i) => <primitive key={i} object={linha} rotation={CONFIGURACAO_ORBITAS[i]!.rotacao} />)}
      <points ref={luzes} geometry={recursos.pontosOrbitais}><pointsMaterial map={recursos.textura} color="#e3fdff" size={.34} transparent opacity={.9} toneMapped={false} depthWrite={false} blending={THREE.AdditiveBlending} /></points>
    </group>
    <lineSegments geometry={recursos.base} material={recursos.materialBase} />
    <mesh position={[0, -1.31, .12]} material={recursos.materialPlataforma}><planeGeometry args={[4.6, .40]} /></mesh>
  </>;
}
