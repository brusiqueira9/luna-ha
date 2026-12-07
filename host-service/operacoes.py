"""Operações fechadas do host, com confirmação única e auditoria antes de executar.

O broker entrega ``sessao`` como identificador autenticado não vazio (nunca vindo
do payload). Payload de preparo: tipo(container/servico/servidor), alvo e acao.
Confirmação: nonce e, para servidor, frase exata devolvida no preparo.
``auditoria(registro)`` deve persistir e confirmar commit antes de retornar;
False ou exceção recusa despacho. O armazenamento deve rejeitar operacao_id já
reservado também após reinício (o evento final atualiza a mesma reserva).
O callback é síncrono. Não há retry automático nem sucesso físico
inferido do exit code. A identidade da fala humana cabe ao broker, não ao LLM.
"""

from __future__ import annotations

from copy import deepcopy
import inspect
import re
import secrets
import subprocess
import threading
import time
import unicodedata

from .coleta import executar_comando


ACOES = {"iniciar": "start", "parar": "stop", "reiniciar": "restart",
         "start": "start", "stop": "stop", "restart": "restart"}
ESSENCIAIS = frozenset({"homeassistant", "linux-voice-assistant", "docker", "docker.service",
                       "ssh", "ssh.service", "sshd", "tailscaled", "tailscaled.service", "n8n",
                       "aurora-ponte-voz.service", "whisper", "piper", "kokoro-aurora", "wyoming-aurora"})
COMANDOS_LOG = {
    "jellyfin": ("docker", "logs", "--tail", "200", "--since", "1h", "jellyfin"),
    "jbl-keepalive.timer": ("journalctl", "--user", "--unit=jbl-keepalive.timer", "--lines=200",
                            "--no-pager", "--output=cat"),
    "luna-host.service": ("journalctl", "--user", "--unit=luna-host.service", "--lines=200",
                          "--no-pager", "--output=cat"),
    "luna-filmes.service": ("journalctl", "--user", "--unit=luna-filmes.service", "--lines=200",
                            "--no-pager", "--output=cat"),
    "aurora-ponte-voz.service": ("journalctl", "--user", "--unit=aurora-ponte-voz.service", "--lines=200",
                                 "--no-pager", "--output=cat"),
    "luna-backup-ha.service": ("journalctl", "--user", "--unit=luna-backup-ha.service", "--lines=100",
                               "--no-pager", "--output=cat"),
}
CONSULTA_CONTAINER = ("docker", "inspect", "-f", "{{.State.Running}}", "jellyfin")
CONSULTA_INICIO = ("docker", "inspect", "-f", "{{.State.StartedAt}}", "jellyfin")
CONSULTA_TIMER = ("systemctl", "--user", "is-active", "jbl-keepalive.timer")


def sanitizar_logs(texto):
    """Descarta linhas com credenciais; remove URLs, JWT e blocos codificados."""
    linhas = []
    em_traceback = False
    for linha in texto.splitlines()[:400]:
        linha = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", linha)
        linha = "".join(c for c in linha if not unicodedata.category(c).startswith("C"))
        if "Traceback (most recent call last)" in linha or re.search(r'^\s*File ".*", line \d+', linha):
            em_traceback = True
        if em_traceback:
            continue
        if re.search(r"(?i)(?:password|passwd|senha|token|secret|segredo|api[ _-]?key|authorization|cookie|credential|credencial|private[ _-]?key|BEGIN .*KEY)", linha):
            linhas.append("[linha sensível removida]")
            continue
        linha = re.sub(r"(?i)\b[a-z][a-z0-9+.-]*://\S+", "[URL removida]", linha)
        linha = re.sub(r"\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", "[credencial removida]", linha)
        linha = re.sub(r"\S*\?\S*", "[consulta removida]", linha)
        linha = re.sub(r"[A-Za-z0-9_+/=-]{48,}", "[bloco removido]", linha)
        linha = re.sub(r"(?i)\b(?:www\.)[^\s]+", "[URL removida]", linha)
        linha = re.sub(r"(?i)\b[^\s:@]+:[^\s@]+@[^\s]+", "[credencial removida]", linha)
        linha = re.sub(r"(?i)\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:/[^\s]*)?", "[endereço removido]", linha)
        linha = "".join(c for c in linha if c == "\t" or ord(c) >= 32 and ord(c) != 127)
        linhas.append(linha[:500])
    return "\n".join(linhas)[:32768]


def _falha(codigo):
    return {"ok": False, "erro": codigo}


class OperacoesHost:
    def __init__(self, executor=None, auditoria=None, *, relogio=time.time,
                 monotono=time.monotonic, gerar_nonce=None):
        self.executor = executor or executar_comando
        self.auditoria = auditoria
        self.relogio, self.monotono = relogio, monotono
        self.gerar_nonce = gerar_nonce or (lambda: secrets.token_urlsafe(32))
        self._trava = threading.Lock()
        self._pendentes = {}
        self._resultados = {}

    def _auditar(self, registro):
        if self.auditoria is None:
            raise ValueError("Auditoria indisponível")
        resposta = self.auditoria(deepcopy(registro))
        if inspect.isawaitable(resposta):
            if inspect.iscoroutine(resposta):
                resposta.close()
            raise ValueError("Auditoria deve concluir sincronicamente")
        if resposta is False:
            raise ValueError("Auditoria indisponível")

    def _executar(self, argv, prazo):
        resposta = self.executor(argv, timeout=prazo)
        if type(getattr(resposta, "returncode", None)) is not int:
            raise ValueError("Executor sem status de saída")
        return resposta

    def _observar(self, argv):
        resposta = self._executar(argv, 1)
        texto = getattr(resposta, "stdout", None)
        if not isinstance(texto, str) or len(texto) > 65536:
            raise ValueError("Observação inválida")
        texto = texto.strip()
        if resposta.returncode == 0:
            return texto
        if argv == CONSULTA_TIMER and resposta.returncode == 3 and texto == "inactive":
            return texto
        raise ValueError("Observação indisponível")

    def _despachar_verificar(self, pedido, operacao_id):
        resultado = {"ok": False, "estado": "indeterminado", "operacao_id": operacao_id, "confirmado": False}
        if pedido["tipo"] == "servidor":
            return {**resultado, "estado": "indisponivel", "erro": "energia_indisponivel",
                    "mensagem": "Reinício e desligamento indisponíveis: o broker preserva NoNewPrivileges e não eleva privilégios."}
        inicio_anterior = None
        if pedido["tipo"] == "container" and pedido["acao"] == "restart":
            inicio_anterior = self._observar(CONSULTA_INICIO)
        resposta = self._executar(pedido["argv"], 5)
        if resposta.returncode != 0:
            return {**resultado, "erro": "comando_recusado_ou_indisponivel"}
        if pedido["tipo"] == "container":
            esperado = "false" if pedido["acao"] == "stop" else "true"
            confirmado = self._observar(CONSULTA_CONTAINER) == esperado
            if pedido["acao"] == "restart":
                inicio_posterior = self._observar(CONSULTA_INICIO)
                formato = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z"
                confirmado = bool(confirmado and re.fullmatch(formato, inicio_anterior or "")
                                  and not inicio_anterior.startswith("0001-")
                                  and re.fullmatch(formato, inicio_posterior)
                                  and not inicio_posterior.startswith("0001-")
                                  and inicio_posterior != inicio_anterior)
        else:
            esperado = "inactive" if pedido["acao"] == "stop" else "active"
            confirmado = self._observar(CONSULTA_TIMER) == esperado
        if confirmado:
            return {**resultado, "ok": True, "estado": "concluida", "confirmado": True}
        return {**resultado, "erro": "efeito_nao_confirmado"}

    @staticmethod
    def _sessao_valida(sessao):
        return type(sessao) is str and bool(sessao.strip()) and len(sessao) <= 256

    @staticmethod
    def _pedido(dados):
        if type(dados) is not dict or set(dados) - {"tipo", "alvo", "acao"}:
            return None
        tipo, alvo, acao = dados.get("tipo"), dados.get("alvo"), dados.get("acao")
        if not all(type(v) is str for v in (tipo, acao)) or alvo is not None and type(alvo) is not str:
            return None
        if tipo == "container" and alvo == "jellyfin" and acao in ACOES:
            return {"tipo": tipo, "alvo": alvo, "acao": ACOES[acao],
                    "argv": ("docker", "container", ACOES[acao], "--", "jellyfin"), "frase": None}
        if tipo == "servico" and alvo == "jbl-keepalive.timer" and acao in {"iniciar", "parar", "reiniciar"}:
            return {"tipo": tipo, "alvo": alvo, "acao": ACOES[acao],
                    "argv": ("systemctl", "--user", ACOES[acao], "jbl-keepalive.timer"), "frase": None}
        if tipo == "servidor" and alvo in (None, "homelab") and acao in {"reiniciar", "desligar"}:
            return {"tipo": tipo, "alvo": "homelab", "acao": acao,
                    "argv": None,
                    "frase": f"confirmo {acao} o servidor"}
        return None

    def preparar(self, dados, sessao):
        if not self._sessao_valida(sessao):
            return _falha("sessao_invalida")
        pedido = self._pedido(dados)
        if pedido is None:
            return _falha("alvo_protegido" if type(dados) is dict and type(dados.get("alvo")) is str
                          and dados["alvo"] in ESSENCIAIS else "operacao_nao_permitida")
        with self._trava:
            instante = self.monotono()
            self._pendentes = {n: p for n, p in self._pendentes.items() if p["prazo"] > instante}
            if len(self._pendentes) >= 128 or len(self._resultados) >= 4096:
                return _falha("limite_operacoes")
            nonce = self.gerar_nonce()
            if type(nonce) is not str or not 16 <= len(nonce) <= 128 or nonce in self._pendentes or nonce in self._resultados:
                return _falha("nonce_indisponivel")
            operacao_id = secrets.token_hex(16)
            self._pendentes[nonce] = {"pedido": pedido, "sessao": sessao,
                                      "prazo": instante + 90, "operacao_id": operacao_id}
        return {"ok": True, "nonce": nonce, "operacao_id": operacao_id,
                "expira_em": self.relogio() + 90, "frase_confirmacao": pedido["frase"],
                "tipo": pedido["tipo"], "alvo": pedido["alvo"], "acao": pedido["acao"]}

    def confirmar(self, dados, sessao):
        if not self._sessao_valida(sessao):
            return _falha("sessao_invalida")
        if type(dados) is not dict or set(dados) - {"nonce", "frase"} or type(dados.get("nonce")) is not str:
            return _falha("confirmacao_invalida")
        nonce = dados["nonce"]
        if not 16 <= len(nonce) <= 128:
            return _falha("confirmacao_invalida")
        with self._trava:
            if nonce in self._resultados:
                registro = self._resultados[nonce]
                if registro["sessao"] != sessao:
                    return _falha("sessao_divergente")
                return {**deepcopy(registro["resultado"]), "repetida": True}
            pendente = self._pendentes.get(nonce)
            if pendente is None:
                return _falha("nonce_invalido")
            if pendente["sessao"] != sessao:
                return _falha("sessao_divergente")
            if pendente["prazo"] <= self.monotono():
                self._pendentes.pop(nonce)
                return _falha("confirmacao_expirada")
            pedido = pendente["pedido"]
            if pedido["frase"] is not None and dados.get("frase") != pedido["frase"]:
                return _falha("frase_invalida")
            self._pendentes.pop(nonce)
            resultado = {"ok": False, "estado": "despachando", "operacao_id": pendente["operacao_id"], "confirmado": False}
            self._resultados[nonce] = {"sessao": sessao, "resultado": resultado}

        auditoria = {"operacao_id": pendente["operacao_id"], "coletado_em": self.relogio(),
                     "sessao": sessao, "tipo": pedido["tipo"], "alvo": pedido["alvo"],
                     "acao": pedido["acao"], "estado": "despacho_reservado"}
        try:
            self._auditar(auditoria)
        except Exception:
            resultado = {**_falha("auditoria_indisponivel"), "estado": "recusada",
                         "operacao_id": pendente["operacao_id"], "confirmado": False}
        else:
            try:
                resultado = self._despachar_verificar(pedido, pendente["operacao_id"])
            except Exception:
                resultado = {**_falha("resultado_indeterminado"), "estado": "indeterminado",
                             "operacao_id": pendente["operacao_id"], "confirmado": False}
            try:
                self._auditar({**auditoria, "estado": resultado["estado"], "ok": resultado["ok"],
                               "confirmado": resultado["confirmado"], "erro": resultado.get("erro")})
            except Exception:
                resultado = {**resultado, "ok": False, "erro": "auditoria_resultado_indisponivel"}
        with self._trava:
            self._resultados[nonce]["resultado"] = resultado
        return deepcopy(resultado)

    def logs(self, alvo, filtro=""):
        if type(alvo) is not str or alvo not in COMANDOS_LOG:
            return _falha("alvo_nao_permitido")
        if type(filtro) is not str or len(filtro) > 128 or any(ord(c) < 32 for c in filtro):
            return _falha("filtro_invalido")
        try:
            resposta = self._executar(COMANDOS_LOG[alvo], 3)
            texto = getattr(resposta, "stdout", None)
            if resposta.returncode != 0 or not isinstance(texto, str) or len(texto) > 1024 * 1024:
                raise ValueError("Logs indisponíveis")
            limpo = sanitizar_logs(texto)
            linhas = limpo.splitlines()
            if filtro:
                linhas = [linha for linha in linhas if filtro.casefold() in linha.casefold()]
            return {"ok": True, "alvo": alvo, "linhas": linhas[:200]}
        except Exception:
            return _falha("logs_indisponiveis")
