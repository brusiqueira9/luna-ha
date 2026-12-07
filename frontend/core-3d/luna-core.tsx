import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { createRoot } from 'react-dom/client';
import { gsap } from 'gsap';
import { Component, useEffect, useMemo, useRef, type JSX, type ReactNode } from 'react';
import type { EstadoNucleoLuna } from '../fontes/core-luna.js';
import { NucleoOperacional } from './nucleo-operacional.js';

interface ReferenciaNucleo { current: EstadoNucleoLuna; pulsoOperacional: number; }

const CORES: Record<EstadoNucleoLuna['mode'], string> = {
  idle: '#f2ede4', connecting: '#e5a540', listening: '#32c98e', processing: '#38c3e3',
  speaking: '#f2ede4', action: '#e5a540', confirming: '#e5a540', unavailable: '#687285',
};
const CORES_OPERACIONAIS: Record<EstadoNucleoLuna['health'], string> = {
  healthy: '#f2ede4', degraded: '#e5a540', offline: '#687285', unknown: '#9ba5b8',
};
const POSICOES = Array.from({ length: 112 }, (_, indice) => {
  const y = 1 - indice / 111 * 2, raio = Math.sqrt(Math.max(0, 1 - y * y)) * 1.7, angulo = indice * 2.399963229728653;
  return [Math.cos(angulo) * raio, y * 1.7, Math.sin(angulo) * raio];
}).flat();
const VERTICE = `varying vec3 vNormal; varying vec3 vPosition;
void main(){vNormal=normalize(normalMatrix*normal);vPosition=position;
gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const FRAGMENTO = `uniform float uTime; uniform vec3 uColor; uniform float uEnergy; uniform float uAudio;
varying vec3 vNormal; varying vec3 vPosition;
void main(){float edge=pow(1.0-abs(normalize(vNormal).z),2.3);
float scan=0.5+0.5*sin(vPosition.y*16.0-uTime*2.4);
float alpha=(0.003+edge*0.22+scan*edge*0.022+uAudio*edge*0.16)*uEnergy;
gl_FragColor=vec4(uColor*(0.75+edge*1.4+uAudio*0.5),alpha);}`;

/** Objetos persistem entre eventos; somente refs/uniforms mudam por quadro. */
function Cena({ referencia }: { referencia: ReferenciaNucleo }): JSX.Element {
  const operacional = referencia.current.apresentacao === 'operacional';
  const grupo = useRef<THREE.Group>(null), orbitas = useRef<THREE.Group>(null), assinatura = useRef<THREE.Mesh>(null);
  const anelExterno = useRef<THREE.Mesh>(null), anelInterno = useRef<THREE.Mesh>(null);
  const malha = useRef<THREE.MeshBasicMaterial>(null), pontos = useRef<THREE.PointsMaterial>(null);
  const { setFrameloop, invalidate } = useThree();
  const parametros = useMemo(() => ({ velocidade: .10, escala: 1, energia: .8, assinatura: 0, inclinacao: .08 }), []);
  const nivel = useRef(0), tempo = useRef(0), modoAnterior = useRef('');
  const carga = useRef(0), eventoAnterior = useRef(0);
  const pulso = useMemo(() => ({ valor: 0 }), []);
  const cor = useMemo(() => new THREE.Color(CORES.idle), []);
  const particulas = useMemo(() => {
    const geometria = new THREE.BufferGeometry(); geometria.setAttribute('position', new THREE.Float32BufferAttribute(POSICOES, 3)); return geometria;
  }, []);
  const halo = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(CORES.idle) }, uEnergy: { value: .8 }, uAudio: { value: 0 } },
    vertexShader: VERTICE, fragmentShader: FRAGMENTO, transparent: true, depthWrite: false,
    side: THREE.BackSide, blending: THREE.AdditiveBlending,
  }), []);
  useEffect(() => () => { particulas.dispose(); halo.dispose(); gsap.killTweensOf(parametros); gsap.killTweensOf(pulso); }, [particulas, halo, parametros, pulso]);
  useEffect(() => {
    const visibilidade = (): void => { setFrameloop(document.hidden ? 'never' : 'always'); invalidate(); };
    document.addEventListener('visibilitychange', visibilidade); visibilidade();
    return () => document.removeEventListener('visibilitychange', visibilidade);
  }, [invalidate, setFrameloop]);
  useFrame((quadro, intervalo) => {
    const estado = referencia.current;
    const parado = estado.mode === 'unavailable' || estado.visivel === false || document.hidden;
    const delta = Math.min(intervalo, .05);
    const chaveEstado = operacional ? `${estado.mode}/${estado.health}` : estado.mode;
    if (modoAnterior.current !== chaveEstado) {
      modoAnterior.current = chaveEstado;
      gsap.to(parametros, {
        velocidade: operacional ? estado.mode === 'unavailable' ? 0 : estado.health === 'unknown' ? .035 : estado.health === 'degraded' ? .065 : .085 : estado.mode === 'unavailable' ? 0 : estado.mode === 'action' ? .60 : estado.mode === 'processing' ? .38 : estado.mode === 'connecting' ? .22 : estado.mode === 'listening' ? .16 : estado.mode === 'speaking' ? .18 : .10,
        escala: operacional ? 1 : estado.mode === 'processing' ? .97 : 1,
        energia: operacional ? estado.mode === 'unavailable' ? .24 : estado.health === 'unknown' ? .50 : .86 : estado.mode === 'unavailable' ? .24 : 1,
        assinatura: operacional ? 0 : estado.mode === 'action' ? .85 : estado.mode === 'connecting' ? .18 : 0,
        inclinacao: operacional ? -.12 : estado.mode === 'action' ? .95 : estado.mode === 'processing' ? .32 : estado.mode === 'speaking' ? -.18 : .08,
        duration: .65, ease: 'power2.out', overwrite: true, onUpdate: invalidate,
      });
    }
    if (operacional && eventoAnterior.current !== referencia.pulsoOperacional) {
      eventoAnterior.current = referencia.pulsoOperacional;
      if (!parado) gsap.fromTo(pulso, { valor: 1 }, { valor: 0, duration: 1.25, ease: 'power2.out', overwrite: true, onUpdate: invalidate });
    }
    const sinal = !operacional && !parado && (estado.mode === 'listening' || estado.mode === 'speaking') ? estado.lerNivelAudio?.() : null;
    nivel.current = parado ? 0 : THREE.MathUtils.damp(nivel.current, sinal ?? 0, 14, delta);
    carga.current = operacional ? THREE.MathUtils.damp(carga.current, parado ? 0 : estado.cargaOperacional ?? 0, 5, delta) : 0;
    cor.set(operacional ? CORES_OPERACIONAIS[estado.health] : CORES[estado.mode]);
    if (estado.mode === 'unavailable') halo.uniforms.uColor!.value.copy(cor);
    else halo.uniforms.uColor!.value.lerp(cor, 1 - Math.exp(-6 * delta));
    halo.uniforms.uEnergy!.value = parametros.energia + (operacional ? carga.current * .06 + pulso.valor * .12 : 0); halo.uniforms.uAudio!.value = nivel.current;
    if (!parado) { tempo.current += delta; halo.uniforms.uTime!.value += delta * parametros.velocidade * 2; }
    if (grupo.current) {
      grupo.current.scale.setScalar(parametros.escala + nivel.current * .12 + (operacional ? pulso.valor * .015 : 0));
      if (!parado) {
        grupo.current.rotation.y += delta * parametros.velocidade;
        grupo.current.rotation.x = Math.sin(tempo.current * .3) * .06;
        grupo.current.position.y = Math.sin(tempo.current * .4) * .025;
      }
    }
    if (orbitas.current && !parado) {
      orbitas.current.rotation.y += delta * parametros.velocidade;
      orbitas.current.rotation.z += delta * parametros.velocidade * .21;
      orbitas.current.rotation.x = parametros.inclinacao;
      const amplitude = nivel.current * (estado.mode === 'speaking' ? .10 : .05);
      orbitas.current.scale.set(1 + amplitude, 1 + (estado.mode === 'speaking' ? amplitude : 0), 1 + amplitude);
    }
    if (malha.current) { malha.current.color.copy(halo.uniforms.uColor!.value); malha.current.opacity = operacional ? .03 + parametros.energia * .10 : .025 + parametros.energia * .13 + nivel.current * .05; }
    if (pontos.current) pontos.current.opacity = parametros.energia * (operacional ? .24 : .4);
    if (assinatura.current) {
      (assinatura.current.material as THREE.MeshBasicMaterial).opacity = operacional ? pulso.valor * .40 : parametros.assinatura;
      if (!parado) assinatura.current.rotation.z -= delta * parametros.velocidade;
    }
    if (operacional && !parado) {
      if (anelExterno.current) { anelExterno.current.rotation.y -= delta * .06; anelExterno.current.rotation.z += delta * .025; }
      if (anelInterno.current) { anelInterno.current.rotation.y += delta * .10; anelInterno.current.rotation.x -= delta * .035; }
    }
    // Alterar o loop novamente dentro de cada quadro invalidava o demand sem parar.
    if (parado && quadro.frameloop !== 'demand') setFrameloop('demand');
  });
  return <>
    <ambientLight intensity={.5} />
    <directionalLight position={[3, 4, 4]} intensity={2.2} color="#a4deff" />
    <pointLight position={[-3, -2, 2]} intensity={8} color="#27a3cd" distance={10} />
    <group ref={grupo}>
      <mesh><icosahedronGeometry args={[1.5, operacional ? 3 : 2]} /><meshBasicMaterial ref={malha} color={CORES.idle} wireframe transparent opacity={.15} depthWrite={false} /></mesh>
      <mesh scale={1.04}><sphereGeometry args={[1.56, 42, 28]} /><primitive object={halo} attach="material" /></mesh>
      <mesh scale={.88}><sphereGeometry args={[1.5, 24, 20]} /><meshBasicMaterial color="#173e5c" transparent opacity={.02} depthWrite={false} /></mesh>
    </group>
    <points geometry={particulas}><pointsMaterial ref={pontos} color="#8deeff" size={.032} sizeAttenuation transparent opacity={.65} depthWrite={false} /></points>
    <group ref={orbitas}>
      <mesh rotation={[Math.PI / 2.7, .15, 0]}><torusGeometry args={[1.95, .012, 8, 128]} /><meshStandardMaterial color="#62c3df" metalness={.72} roughness={.32} transparent opacity={.76} /></mesh>
      <mesh rotation={[Math.PI / 2.15, -.3, 0]}><torusGeometry args={[2.16, .006, 8, 128]} /><meshBasicMaterial color="#3e8fc7" transparent opacity={.38} /></mesh>
      <mesh rotation={[Math.PI / 3.2, .72, .1]}><torusGeometry args={[1.72, .004, 6, 112]} /><meshBasicMaterial color="#8deeff" transparent opacity={.24} /></mesh>
    </group>
    <mesh ref={assinatura} rotation={[Math.PI / 2, .4, 0]}><torusGeometry args={[1.8, .018, 6, 96, Math.PI * 1.35]} /><meshBasicMaterial color="#a0d9ff" transparent opacity={0} depthWrite={false} /></mesh>
    {operacional && <>
      <mesh ref={anelExterno} rotation={[.32, .15, -.2]}><torusGeometry args={[2.28, .005, 6, 112, Math.PI * 1.62]} /><meshBasicMaterial color="#4588b8" transparent opacity={.24} depthWrite={false} /></mesh>
      <mesh ref={anelInterno} rotation={[1.13, -.5, .25]}><torusGeometry args={[1.82, .009, 6, 112, Math.PI * 1.35]} /><meshStandardMaterial color="#8bd9ed" metalness={.70} roughness={.35} transparent opacity={.44} depthWrite={false} /></mesh>
    </>}
  </>;
}

class LimiteNucleo extends Component<{ children: ReactNode; falhar(): void }, { falhou: boolean }> {
  state = { falhou: false };
  static getDerivedStateFromError(): { falhou: boolean } { return { falhou: true }; }
  componentDidCatch(): void { this.props.falhar(); }
  render(): ReactNode { return this.state.falhou ? null : this.props.children; }
}

/** Compartilha o GSAP já empacotado; não cria outro chunk, ticker ou motor visual. */
export function montarMovimentoOperacional(raiz: HTMLElement): { atualizar(chave?: string, confiavel?: boolean): void; destruir(): void } {
  let ultimaChave: string | undefined;
  let iniciouObservacao = false;
  const alvos = [...raiz.querySelectorAll<HTMLElement>('.mission-painel,.mission-computador,.painel-core-central')];
  const impulso = document.createElement('span'); impulso.className = 'mission-impulso'; impulso.setAttribute('aria-hidden', 'true');
  raiz.querySelector('.painel-feed')?.append(impulso);
  const contexto = gsap.context(() => {
    const entrada = gsap.timeline();
    entrada.fromTo(alvos, { clipPath: 'inset(0 0 100% 0)', y: 7 },
      { clipPath: 'inset(0 0 0% 0)', y: 0, duration: .6, stagger: .035, ease: 'power3.out', clearProps: 'clipPath,transform' });
    entrada.fromTo(raiz.querySelectorAll('.subsistema-icone,.servico-icone,.comando-icone'), { scale: .78 },
      { scale: 1, duration: .45, stagger: .015, ease: 'back.out(1.2)', clearProps: 'transform' }, .18);
    entrada.fromTo(raiz.querySelectorAll('.instrumento'), { rotation: -9, scale: .9 },
      { rotation: 0, scale: 1, duration: .65, stagger: .04, ease: 'power3.out', clearProps: 'transform' }, .25);
  }, raiz);
  const revelacoes = new Map<Element, gsap.core.Tween>();
  let animacaoImpulso: gsap.core.Tween | undefined;
  const revelar = (evento: Event): void => {
    const detalhe = evento.target;
    if (!(detalhe instanceof HTMLDetailsElement) || !detalhe.open || document.hidden) return;
    const conteudo = detalhe.querySelector('.mission-evento-detalhes') ?? detalhe.querySelector(':scope > div');
    if (conteudo) {
      revelacoes.get(conteudo)?.kill();
      // Altura só na abertura deliberada de detalhes; não participa de loops de telemetria.
      const animacao = gsap.fromTo(conteudo, { height: 0, overflow: 'hidden', y: -4, opacity: .5 }, { height: 'auto', y: 0, opacity: 1, duration: .25, ease: 'power2.out', clearProps: 'height,overflow,transform,opacity', overwrite: true, onComplete: () => { revelacoes.delete(conteudo); } });
      revelacoes.set(conteudo, animacao);
    }
  };
  const limparRevelacoes = (): void => { for (const [alvo, animacao] of revelacoes) { animacao.kill(); gsap.set(alvo, { clearProps: 'height,overflow,transform,opacity' }); } revelacoes.clear(); };
  const ocultar = (): void => { if (document.hidden) { gsap.killTweensOf(alvos); gsap.set(alvos, { clearProps: 'transform' }); animacaoImpulso?.kill(); gsap.set(impulso, { scaleX: 0 }); limparRevelacoes(); } };
  raiz.addEventListener('toggle', revelar, true); document.addEventListener('visibilitychange', ocultar);
  return {
    atualizar(chave, confiavel = true): void {
      const nova = iniciouObservacao && chave !== undefined && chave !== ultimaChave;
      iniciouObservacao = true;
      if (chave) ultimaChave = chave;
      if (nova && confiavel && !document.hidden && raiz.getBoundingClientRect().top < innerHeight) {
        animacaoImpulso?.kill();
        animacaoImpulso = gsap.fromTo(impulso, { scaleX: 0, opacity: .8 }, { scaleX: 1, opacity: 0, duration: .85, ease: 'power2.out', overwrite: true });
      }
    },
    destruir(): void { raiz.removeEventListener('toggle', revelar, true); document.removeEventListener('visibilitychange', ocultar); animacaoImpulso?.kill(); limparRevelacoes(); contexto.revert(); impulso.remove(); },
  };
}

export function montarNucleoLuna(host: HTMLElement, inicial: EstadoNucleoLuna): { atualizar(estado: EstadoNucleoLuna): void; destruir(): void } {
  const camada = document.createElement('div'); camada.className = 'core-3d-layer'; camada.setAttribute('aria-hidden', 'true'); host.append(camada);
  const referencia: ReferenciaNucleo = { current: inicial, pulsoOperacional: 0 }, raiz = createRoot(camada);
  let ultimoEvento = inicial.eventoOperacional;
  if (inicial.apresentacao === 'operacional') host.dataset.coreEventosRecebidos = '0';
  let invalidar: (() => void) | undefined, definirLoop: ((modo: 'always' | 'demand') => void) | undefined;
  let destruido = false, falhou = false, raizAtiva = true;
  const desmontar = (): void => { if (raizAtiva) { raizAtiva = false; raiz.unmount(); } };
  const falhar = (motivo = 'renderizacao-falhou'): void => {
    falhou = true;
    if (!destruido) { host.dataset.coreFallback = motivo; host.dataset.coreRenderer = 'fallback'; camada.hidden = true; definirLoop?.('demand'); queueMicrotask(desmontar); }
  };
  const perderContexto = (evento: Event): void => { evento.preventDefault(); falhar('contexto-perdido'); };
  let canvas: HTMLCanvasElement | undefined;
  const memoria = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const economico = memoria !== undefined && memoria <= 2;
  raiz.render(<LimiteNucleo falhar={falhar}><Canvas camera={inicial.apresentacao === 'operacional' ? { position: [0, 0, 5.7], fov: 35 } : { position: [0, 0, 5.75], fov: 40 }} dpr={economico ? 1 : [1, 1.5]} frameloop="always"
    gl={{ alpha: true, antialias: !economico, powerPreference: 'default' }} style={{ width: '100%', height: '100%' }}
    onCreated={estado => { invalidar = estado.invalidate; definirLoop = estado.setFrameloop; canvas = estado.gl.domElement;
      if (destruido || falhou) return;
      delete host.dataset.coreFallback;
      host.dataset.coreRenderer = 'webgl';
      canvas.addEventListener('webglcontextlost', perderContexto); }}>
    {inicial.apresentacao === 'operacional' ? <NucleoOperacional referencia={referencia} /> : <Cena referencia={referencia} />}
  </Canvas></LimiteNucleo>);
  return {
    atualizar(estado): void {
      const chave = estado.eventoOperacional;
      if (estado.apresentacao === 'operacional' && chave) {
        // A primeira amostra estabelece baseline; eventos fora da tela são consumidos sem replay.
        const novo = chave !== ultimoEvento;
        ultimoEvento = chave;
        if (novo && estado.eventoConfiavel !== false && estado.visivel !== false && !document.hidden && estado.mode !== 'unavailable' && estado.health !== 'unknown') {
          referencia.pulsoOperacional++; host.dataset.coreEventosRecebidos = String(referencia.pulsoOperacional);
        }
      }
      referencia.current = estado; if (falhou) return;
      definirLoop?.(estado.visivel === false || document.hidden ? 'demand' : 'always'); invalidar?.();
    },
    destruir(): void { destruido = true; canvas?.removeEventListener('webglcontextlost', perderContexto); desmontar(); camada.remove(); },
  };
}
