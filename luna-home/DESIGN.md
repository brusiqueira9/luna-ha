---
name: "Luna | Home (Luna Fusion)"
description: "Casa cotidiana em Lovelace unificada ao Painel Luna com estética ha-fusion (carbono/obsidiana + marfim aquecido)."
colors:
  azul-principal: "#f2ede4"
  ciano-instrumentos: "#38c3e3"
  ambar-aquecido: "#e5a540"
  fundo-escuro: "#08090d"
  superficie-lateral: "#0d0f15"
  vidro-cartao: "#13161f"
  superficie-elevada: "#1a1e2a"
  trilho-controle: "#222736"
  tinta-primaria: "#11131a"
  branco: "#ffffff"
  cinza-claro: "#eee"
  texto-principal: "#f4f6fa"
  texto-secundario: "#9ba5b8"
  texto-discreto: "#687285"
  texto-indisponivel: "rgba(155, 165, 184, 0.48)"
  divisoria: "rgba(255, 255, 255, 0.06)"
  estado-normal: "#32c98e"
  estado-atencao: "#e5a540"
  estado-erro: "#e54861"
typography:
  saudacao: {fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", fontSize: "clamp(24px, 3vw, 34px)", fontWeight: 600, lineHeight: 1.2, letterSpacing: "-.025em"}
  titulo: {fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", fontSize: "19px", fontWeight: 600, lineHeight: 1.3}
  corpo: {fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", fontSize: "14px", lineHeight: 1.6}
  medida: {fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", fontSize: "26px", fontWeight: 500, lineHeight: 1.3, letterSpacing: "-.025em"}
  nota: {fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", fontSize: "12px", lineHeight: 1.6}
rounded:
  cartao: "28px"
  acesso: "22px"
  modulo: "18px"
  painel: "16px"
  bloco: "14px"
  item: "13px"
  interno: "12px"
  tag: "8px"
  medidor: "4px"
  capsula: "99px"
  pilula: "999px"
spacing:
  cartao: "24px"
  cartao-compacto: "20px"
  instrumentos-linhas: "22px"
  instrumentos-colunas: "24px"
components:
  cartao-leitura: {backgroundColor: "{colors.vidro-cartao}", textColor: "{colors.texto-principal}", rounded: "{rounded.cartao}", padding: "{spacing.cartao}"}
  acesso-luna: {backgroundColor: "#ffffff18", textColor: "{colors.texto-principal}", rounded: "{rounded.acesso}", padding: "10px 18px"}
---

# Design System: Luna | Home

## Overview

**Creative North Star: "A casa sob o vidro"**

Superfície Operate do Home Assistant: leitura doméstica, controles existentes e acesso à Luna. O tema local deriva do Liquid Glass escuro; o wallpaper oficial, o símbolo Luna e os elementos nativos sustentam a identidade. Este sistema pertence ao dashboard Lovelace e permanece separado do Mission Control.

**Key Characteristics:** vidro escuro; navegação nativa; tipografia do sistema; instrumentos com idade da coleta.

## Colors

O azul principal serve aos vínculos e ao tema; o ciano destaca ícones e medidores. Fundos escuros e texto branco mantêm o wallpaper em segundo plano. Verde suave, âmbar suave e coral suave identificam normalidade, atenção e erro nos cartões de leitura, sempre com texto. As cores de entidades e gráficos permanecem sob as regras nativas do Home Assistant.

## Typography

A família do sistema atende saudações, dados e controles. Os tokens acima descrevem o cartão próprio; a hierarquia dos componentes Lovelace continua nativa. Valores e relógio usam algarismos tabulares. O relógio tem peso leve (300) e tamanho (32px); em telas pequenas, relógio (24px) e medidas (23px) encolhem sem esconder informação.

## Layout

Sete views usam Sections, no máximo três colunas e distribuição sem preenchimento denso. O resumo ocupa a largura completa; no Início, clima, quarto e Luna/HomeLab formam as três seções seguintes. O Lovelace determina o empilhamento e a navegação móvel; não há breakpoint local para essa grade.
O cartão próprio dispõe medidas em duas colunas e linhas de estado flexíveis. Até (480px), reduz o preenchimento, reorganiza a saudação, permite quebra dos nomes e aproxima os instrumentos (18px). As capturas existentes em (1440px) e (390px) registram essas duas composições.

## Elevation & Depth

O vidro combina fundo translúcido, desfoque (12px), saturação (1.3) e reflexos internos do tema. A sombra exata está no sidecar. Títulos nativos e Markdown textual ficam sem placa. O wallpaper recebe sobreposição escura. Maior contraste e ausência de suporte ao desfoque usam fundos opacos; movimento reduzido remove a transição do cartão próprio.

## Shapes

Cartões têm cantos amplos; o acesso à Luna usa curva menor, medidores usam cantos discretos e pontos de estado são circulares. Contornos luminosos vêm da sombra do tema; a largura de borda dos cartões é zero. A geometria dos controles nativos acompanha o Lovelace e o tema.

## Components

Tiles apresentam luz, cenas, mídia e automações; botões nativos fazem navegação. Previsão, entidades e histórico usam os cartões nativos. Suas implementações dependem do runtime Home Assistant e não são reproduzidas como componentes HTML no sidecar.
Um único elemento próprio, `luna-home-cartao`, oferece resumo, Luna, HomeLab, Windows, serviços, rede, clima resumido/detalhes/gráficos, mídia, atividade, rotinas, histórico e discos. Compartilha fontes de leitura e explicita indisponibilidade, restrição administrativa e idade dos dados. O acesso “Abrir Luna” tem altura mínima (48px), fundo mais claro no hover e foco ciano (3px), afastado (4px); sua transição dura (180ms).
Cenas e scripts pedem confirmação; detalhes, controles e navegação mantêm as ações configuradas. Os cartões de infraestrutura não oferecem comandos operacionais. Esta superfície encaminha à conversa existente, sem criar outro assistente.

## Do's and Don'ts

- **Do** preservar componentes Lovelace, rótulos em português e estados acompanhados de texto.
- **Do** mostrar ausência e idade da coleta; reservar medidores percentuais para valores válidos entre zero e cem.
- **Don't** transportar o HUD do Mission Control para esta superfície ou substituir a navegação nativa.
- **Don't** apresentar falta de coleta como computador desligado, execução como saúde validada ou acessibilidade do canal como áudio físico testado.

Na 2.0, o início usa resumo meteorológico e Luna compacta, seguido de mídia/atividade/serviços. HomeLab coloca Ubuntu e Windows na primeira faixa e usa duas colunas para o histórico agregado. Clima usa duas colunas para gráficos e uma para sete dias; a tabela diária cabe no mobile com temperatura, chance e acumulado. Faixas horárias rolam internamente; sumários expõem os valores dos gráficos para leitura textual. Expandido, foco e posição da faixa sobrevivem às atualizações. A grade nativa densa reorganiza as sete abas sem substituir a navegação.

CONFIRMADO nas fontes `tema.yaml`, `cartao.mjs`, `meteorologia.mjs`, `paineis-extras.mjs`, `dashboard.json` e `gerar-dashboard.mjs`; referência visual atual: `../../output/playwright/luna-home-2-final-{1440,390}.png`. As capturas registram aquele instante e não comprovam o estado operacional atual. Contrato: `../../.impeccable/surfaces/luna-home.md`.
