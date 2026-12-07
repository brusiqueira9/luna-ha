# Luna HA — Central de Comando 4.0 & Luna Home 2.0

![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React Three Fiber](https://img.shields.io/badge/Three.js-R3F-000000?style=flat-square&logo=threedotjs)
![ECharts](https://img.shields.io/badge/ECharts-6-AA344D?style=flat-square)
![Home Assistant](https://img.shields.io/badge/Home_Assistant-Custom_Panel-41BDF5?style=flat-square&logo=homeassistant&logoColor=white)
![Python](https://img.shields.io/badge/Host_Service-Python-3776AB?style=flat-square&logo=python&logoColor=white)

Central operacional e painel doméstico de produção integrados ao **Home Assistant**, unificando telemetria em tempo real do HomeLab, gráficos históricos com **Apache ECharts**, núcleo orbital 3D com **React Three Fiber**, controle residencial e o dashboard alternativo **Luna Home 2.0 (Liquid Glass)**.

---

## Telas em Funcionamento — Luna Vertical

### Painel Desktop (Luna Vertical)
![Luna HA — Luna Vertical Desktop](docs/screenshots/luna-vertical-desktop.png)

### Modo Retrato (Hero & Iluminação · Cinema, PCs & Ecossistema)
<table>
  <tr>
    <td align="center">
      <strong>Hero, Presença &amp; Iluminação</strong><br/>
      <img src="docs/screenshots/luna-vertical-topo.png" alt="Luna Vertical - Topo" width="340" />
    </td>
    <td align="center">
      <strong>Cinema, Computadores &amp; Ecossistema</strong><br/>
      <img src="docs/screenshots/luna-vertical-infra.png" alt="Luna Vertical - Infraestrutura e Cinema" width="340" />
    </td>
  </tr>
</table>

### Experiência Mobile Responsiva
<p align="center">
  <img src="docs/screenshots/luna-vertical-mobile.png" alt="Luna Vertical Mobile" width="320" />
</p>

---

## Módulos do Repositório

- **`frontend/` — Central de Comando 4.0 (`Web Component` + TypeScript)**:
  - **7 visões operacionais**: *Visão Geral*, *Assistente*, *Infraestrutura*, *Serviços*, *Casa*, *Mídia* e *Atividade*.
  - **Núcleo 3D (`core-3d/`)**: componente React Three Fiber + Three.js sincronizado com o estado do sistema.
  - **Telemetria (`charts/`)**: gráficos ECharts responsivos de CPU, memória, disco, temperatura e rede com histórico.
  - **Testes automatizados (`testes/`)**: suíte `node --test` + servidor isolado com dados sintéticos (`servidor.mjs`) para validação sem acionar dispositivos físicos.
- **`luna-home/` — Luna Home 2.0 (Liquid Glass)**:
  - Gerador de dashboard Lovelace (`gerar-dashboard.mjs`), tema Liquid Glass (`tema.yaml`) e widgets de meteorologia Open-Meteo (`meteorologia.mjs`).
- **`host-service/` — Serviço de Telemetria do Host (Python)**:
  - Coleta de métricas reais do servidor (`coleta.py`), observabilidade de serviços (`observador.py`) e gerenciamento controlado de energia (`energia.py`, `energia_windows.py`).

---

## Arquitetura

```mermaid
flowchart TB
    UI["Central de Comando 4.0\n(Web Component TS + R3F + ECharts)"] <-->|"WebSocket"| HA["Home Assistant"]
    LG["Luna Home 2.0\n(Dashboard Liquid Glass)"] <--> HA
    HA <-->|"API Local"| HOST["Host Service (Python)\nTelemetria + Energia + Serviços"]
```

---

## Como Rodar em Modo Isolado (Demo)

```bash
cd frontend

# 1. Instalar dependências
npm install

# 2. Rodar verificação de tipos e testes unitários
npm run typecheck
npm test

# 3. Gerar build
npm run build
```

> Consulte [`.env.example`](.env.example) para configurar a conexão com a sua instância do Home Assistant e o serviço de telemetria em produção.

---

## Ecossistema Luna

| Projeto | Descrição |
| :--- | :--- |
| [**luna-ha**](https://github.com/brusiqueira9/luna-ha) | Central de Comando 4.0 (TypeScript, React Three Fiber, ECharts) e Luna Home 2.0 para Home Assistant *(este repositório)* |
| [**luna-fusion**](https://github.com/brusiqueira9/luna-fusion) | Painel residencial tátil `ha-fusion` em React 19 + Three.js + Modo Vertical |
| [**luna-tablet**](https://github.com/brusiqueira9/luna-tablet) | PWA portrait mural para tablet de parede (compatível com Chrome 95+) |
| [**luna-carreiras**](https://github.com/brusiqueira9/luna-carreiras) | Plataforma full stack de gestão de candidaturas, agenda e processos seletivos |
| [**luna-automacoes**](https://github.com/brusiqueira9/luna-automacoes) | Automações Home Assistant, fluxos n8n e Controlador Audiovisual em Python |
| [**luna-design**](https://github.com/brusiqueira9/luna-design) | Design System 4.0, tokens, folhas de estilo e showcase interativo |
