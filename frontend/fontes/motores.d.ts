/** Fronteiras dos motores existentes. Eventos externos entram como unknown. */
declare module '*sessao-assistente.js' {
  export class SessaoAssistente {
    constructor(hass: unknown, aoEvento: (evento: unknown) => void);
    readonly encerrada: boolean;
    readonly capturando: boolean;
    readonly reproducao: {
      readonly fontes: Set<AudioBufferSourceNode>;
      definirSom(ativo: boolean): void;
    };
    iniciar(opcoes?: { audio?: boolean }): Promise<void>;
    interromper(): void;
  }
}

declare module '*sessao-assist.js' {
  export function buscarPipeline(hass: unknown): Promise<unknown>;
  export function extrairResposta(saida: unknown): { texto: string; conversa?: string; erro: boolean };
  export function comPrazo<T>(promessa: Promise<T>, milissegundos: number, mensagem: string): Promise<T>;
  export class SessaoAssist {
    constructor(hass: unknown, pipeline: Promise<unknown>, conversa: string | undefined,
      aoEvento: (evento: unknown) => void);
    readonly encerrada: boolean;
    readonly capturando: boolean;
    iniciar(opcoes: { texto?: string; audio?: boolean }): Promise<void>;
    terminarFala(): void;
    interromper(): void;
  }
}

declare module '*audio-presenca.js' {
  export class PresencaAudio {
    constructor(audio: HTMLAudioElement);
    preparar(): Promise<void>;
    readonly analisador?: AnalyserNode;
    destruir(): void;
  }
}
