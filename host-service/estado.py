"""Estado local da Luna, sem rede, áudio, captura ou execução de comandos.

O chamador autentica o usuário e escolhe um diretório fora do bind do HA.
Cotas preservam entidades operacionais. Auditoria, incidentes e resultados finalizados de
agenda são históricos circulares; claims ativos nunca são descartados.
Métricas compactas agregam um minuto, até 10080 registros de 3 KiB. Resultados
de agenda usam o id da ocorrência, nunca o id da tarefa. Recorrências seguem
o horário civil de São Paulo; atrasos maiores que cinco minutos não tocam.
"""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
import re
import sqlite3
import stat
import time
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


RETENCAO_SEGUNDOS = 7 * 86400
LIMITE_METRICAS_BYTES = 128 * 1024 * 1024
LIMITE_AMOSTRA_BYTES = 32 * 1024
LIMITE_AMOSTRAS = 10080
LIMITE_AGREGADO_BYTES = 3 * 1024
LIMITE_REGISTROS = 100
LIMITE_HISTORICOS = 500
_CATEGORIAS_MEMORIA = ("preferencia", "rotina", "fato", "projeto", "seguranca")
_METRICAS_PERCENTUAIS = ("cpu_pct", "ram_pct", "disco_pct")
_METRICAS_TEMPERATURA = ("temp_cpu_c", "gpu_temp_c")
_METRICAS_REGRA = _METRICAS_PERCENTUAIS + _METRICAS_TEMPERATURA
_PREFERENCIAS = {
    "tela": "core",
    "favoritos": [],
    "widgets": [],
    "movimento_reduzido": False,
    "modo_cinema_habilitado": False,
    "modo_cinema_brilho_pct": 15,
    "modo_cinema_kelvin": 2700,
    "modo_cinema_restaurar": True,
    "modo_cinema_somente_noite": False,
}
_SEGREDO = re.compile(
    r"(?i)(?:bearer\s+\S+|-----BEGIN[^\n]*PRIVATE KEY|"
    r"(?:api[_-]?key|token|senha|password|secret)\s*[:=]\s*\S+|"
    r"AIza[\w-]{20,}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+)"
)
_CAMPOS_PRIVADOS = {"token", "senha", "password", "secret", "segredo", "api_key",
                    "authorization", "cookie", "transcricao", "transcrição", "historico_conversa",
                    "argv", "environ"}


def _texto(valor, limite=128):
    if type(valor) is not str or not valor.strip() or len(valor) > limite:
        raise ValueError("Texto inválido ou acima do limite.")
    if any(ord(letra) < 32 or 127 <= ord(letra) <= 159 for letra in valor) or _SEGREDO.search(valor):
        raise ValueError("Conteúdo privado ou caracteres de controle não permitidos.")
    return valor.strip()


def _inteiro(valor, minimo, maximo):
    if type(valor) is not int or not minimo <= valor <= maximo:
        raise ValueError("Inteiro fora do intervalo permitido.")
    return valor


def _numero(valor, minimo=0, maximo=253402300799):
    if type(valor) not in (int, float) or not minimo <= valor <= maximo or not math.isfinite(valor):
        raise ValueError("Número fora do intervalo permitido.")
    return float(valor)


def _campos(dados, permitidos, obrigatorios=()):
    if type(dados) is not dict or set(dados) - set(permitidos) or set(obrigatorios) - set(dados):
        raise ValueError("Campos inválidos, ausentes ou desconhecidos.")


def _json(valor):
    return json.dumps(valor, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def _validar_arvore(valor, profundidade=0):
    if profundidade > 8:
        raise ValueError("Estrutura excessivamente profunda.")
    if type(valor) is dict:
        if len(valor) > 256:
            raise ValueError("Estrutura excessiva.")
        for chave, item in valor.items():
            chave = _texto(chave, 64)
            if chave.lower() in _CAMPOS_PRIVADOS:
                raise ValueError("Campo privado não permitido.")
            _validar_arvore(item, profundidade + 1)
    elif type(valor) is list:
        if len(valor) > 256:
            raise ValueError("Lista excessiva.")
        for item in valor:
            _validar_arvore(item, profundidade + 1)
    elif type(valor) is str:
        _texto(valor, LIMITE_AMOSTRA_BYTES)
    elif type(valor) in (int, float):
        _numero(valor, -1e100, 1e100)
    elif valor is not None and type(valor) is not bool:
        raise ValueError("Tipo não serializável.")


def _fuso():
    try:
        return ZoneInfo("America/Sao_Paulo")
    except ZoneInfoNotFoundError as erro:
        # Não inventa um deslocamento fixo: ele seria errado para datas históricas.
        raise ValueError("Base de fusos America/Sao_Paulo indisponível.") from erro


class EstadoLuna:
    def __init__(self, diretorio: Path):
        self.diretorio = Path(diretorio).absolute()
        self._verificar_caminhos()
        self.diretorio.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not self.diretorio.is_dir():
            raise ValueError("Diretório de estado inválido.")
        self.diretorio.chmod(0o700)
        self.operacional = self.diretorio / "operacional.sqlite"
        self.metricas = self.diretorio / "metricas.sqlite"
        with self._banco() as banco:
            banco.execute("CREATE TABLE IF NOT EXISTS registros (colecao TEXT NOT NULL, "
                          "id TEXT NOT NULL, conteudo TEXT NOT NULL, PRIMARY KEY (colecao,id))")
        # Telemetria é inicializada no primeiro uso: sua indisponibilidade não
        # pode impedir a reabertura da agenda e das memórias operacionais.

    def _verificar_caminhos(self):
        for caminho in (self.diretorio, *self.diretorio.parents):
            if caminho.is_symlink():
                raise ValueError("Links simbólicos não são permitidos no estado.")
        for nome in ("operacional.sqlite", "metricas.sqlite"):
            for sufixo in ("", "-wal", "-shm", "-journal"):
                caminho = self.diretorio / (nome + sufixo)
                if caminho.is_symlink() or (caminho.exists() and not stat.S_ISREG(caminho.stat().st_mode)):
                    raise ValueError("Arquivo de estado inválido.")

    def _tamanho_metricas(self):
        return sum(caminho.stat().st_size for caminho in
                   (self.metricas, *(Path(str(self.metricas) + sufixo) for sufixo in ("-wal", "-shm", "-journal")))
                   if caminho.exists())

    @contextmanager
    def _banco(self, metricas=False):
        self._verificar_caminhos()
        caminho = self.metricas if metricas else self.operacional
        if metricas and self._tamanho_metricas() > LIMITE_METRICAS_BYTES:
            raise ValueError("Cota de métricas excedida, incluindo arquivos auxiliares.")
        banco = sqlite3.connect(caminho, timeout=5, isolation_level=None)
        try:
            caminho.chmod(0o600)
            banco.execute("PRAGMA busy_timeout=5000")
            banco.execute("PRAGMA synchronous=FULL")
            # Rollback journal evita WAL sem limite. Reserva metade do teto para
            # o journal e 1 MiB para cabeçalhos; não usa VACUUM com cópia integral.
            banco.execute("PRAGMA journal_mode=DELETE")
            if metricas:
                pagina = banco.execute("PRAGMA page_size").fetchone()[0]
                paginas = max(1, (LIMITE_METRICAS_BYTES - 1024 * 1024) // (2 * pagina))
                atual = banco.execute("PRAGMA page_count").fetchone()[0]
                if atual > paginas:
                    raise ValueError("Banco de métricas excede o orçamento seguro.")
                banco.execute(f"PRAGMA max_page_count={paginas}")
                banco.execute("PRAGMA cache_size=-2048")
            banco.execute("BEGIN IMMEDIATE")
            if metricas:
                banco.execute("CREATE TABLE IF NOT EXISTS amostras "
                              "(instante REAL PRIMARY KEY, conteudo TEXT NOT NULL)")
            yield banco
            if metricas and self._tamanho_metricas() > LIMITE_METRICAS_BYTES:
                raise ValueError("Cota de métricas excedida.")
            banco.commit()
        except BaseException:
            banco.rollback()
            raise
        finally:
            banco.close()

    @staticmethod
    def _normalizar_memoria(registro: dict) -> dict:
        categoria = registro.get("categoria")
        if categoria not in _CATEGORIAS_MEMORIA:
            categoria = "preferencia"
        ativa = registro.get("ativa")
        if type(ativa) is not bool:
            ativa = True
        atualizado_em = registro.get("atualizado_em")
        if type(atualizado_em) not in (int, float):
            atualizado_em = None
        return {
            "id": registro["id"],
            "texto": registro["texto"],
            "categoria": categoria,
            "ativa": ativa,
            "atualizado_em": atualizado_em,
        }

    def _listar(self, banco, colecao):
        itens = [json.loads(linha[0]) for linha in banco.execute(
            "SELECT conteudo FROM registros WHERE colecao=? ORDER BY rowid", (colecao,))]
        if colecao == "memorias":
            return [self._normalizar_memoria(item) for item in itens]
        return itens

    def _obter(self, banco, colecao, identificador):
        linha = banco.execute("SELECT conteudo FROM registros WHERE colecao=? AND id=?",
                              (colecao, identificador)).fetchone()
        if linha is None:
            raise ValueError("Registro não encontrado.")
        return json.loads(linha[0])

    def _salvar(self, banco, colecao, registro):
        identificador = registro["id"]
        existe = banco.execute("SELECT 1 FROM registros WHERE colecao=? AND id=?",
                                (colecao, identificador)).fetchone()
        cota = LIMITE_REGISTROS if colecao in {"memorias", "tarefas", "regras"} else LIMITE_HISTORICOS
        total = banco.execute("SELECT count(*) FROM registros WHERE colecao=?", (colecao,)).fetchone()[0]
        if not existe and total >= cota:
            if colecao in {"auditoria", "incidentes"}:
                # Históricos circulares na mesma transação: lotá-los não pode
                # impedir agenda ou alterações de estado autorizadas.
                banco.execute("DELETE FROM registros WHERE rowid IN (SELECT rowid FROM registros "
                              "WHERE colecao=? ORDER BY rowid LIMIT ?)", (colecao, total - cota + 1))
            elif colecao == "ocorrencias":
                # A tarefa mantém o próximo horário/estado durável. Só resultados
                # antigos finalizados podem sair do histórico; claims ativos não.
                finalizadas = [item for item in self._listar(banco, colecao) if item["estado"] != "reivindicada"]
                if len(finalizadas) < total - cota + 1:
                    raise ValueError("Cota de ocorrências pendentes atingida.")
                for item in finalizadas[:total - cota + 1]:
                    banco.execute("DELETE FROM registros WHERE colecao=? AND id=?", (colecao, item["id"]))
            else:
                raise ValueError("Cota operacional atingida; nenhum registro foi removido.")
        banco.execute("INSERT INTO registros VALUES (?,?,?) ON CONFLICT(colecao,id) "
                      "DO UPDATE SET conteudo=excluded.conteudo", (colecao, identificador, _json(registro)))

    def _auditar(self, banco, acao, alvo, resultado, usuario):
        registro = {"id": uuid.uuid4().hex, "instante": time.time(), "acao": _texto(acao),
                    "alvo": _texto(alvo), "resultado": _texto(resultado), "usuario": _texto(usuario)}
        self._salvar(banco, "auditoria", registro)

    def auditar(self, acao, alvo, resultado, usuario):
        with self._banco() as banco:
            self._auditar(banco, acao, alvo, resultado, usuario)

    def _incidente(self, banco, codigo, detalhe, severidade):
        if severidade not in ("info", "aviso", "erro", "critico"):
            raise ValueError("Severidade inválida.")
        registro = {"id": uuid.uuid4().hex, "instante": time.time(), "codigo": _texto(codigo, 80),
                    "detalhe": _texto(detalhe, 500), "severidade": severidade}
        self._salvar(banco, "incidentes", registro)
        return registro

    def registrar_incidente(self, codigo, detalhe, severidade="aviso"):
        with self._banco() as banco:
            return self._incidente(banco, codigo, detalhe, severidade)

    def snapshot(self) -> dict:
        with self._banco() as banco:
            linha = banco.execute("SELECT conteudo FROM registros WHERE colecao='preferencias'").fetchone()
            return {"preferencias": json.loads(linha[0])["valores"] if linha else json.loads(_json(_PREFERENCIAS)),
                    **{colecao: self._listar(banco, colecao) for colecao in
                       ("memorias", "tarefas", "regras", "incidentes", "auditoria")}}

    def tratar(self, acao: str, dados: dict, usuario: str) -> dict:
        usuario = _texto(usuario)
        if type(acao) is not str or acao not in ("preferencias", "memorias", "tarefas", "regras"):
            raise ValueError("Ação não permitida.")
        with self._banco() as banco:
            if acao == "preferencias":
                _campos(dados, {"valores"})
                linha = banco.execute("SELECT conteudo FROM registros WHERE colecao='preferencias'").fetchone()
                valores = json.loads(linha[0])["valores"] if linha else json.loads(_json(_PREFERENCIAS))
                if "valores" in dados:
                    _campos(dados["valores"], _PREFERENCIAS)
                    for chave, valor in dados["valores"].items():
                        if chave in ("movimento_reduzido", "modo_cinema_habilitado",
                                     "modo_cinema_restaurar", "modo_cinema_somente_noite"):
                            if type(valor) is not bool:
                                raise ValueError("Preferência booleana inválida.")
                        elif chave == "modo_cinema_brilho_pct":
                            valor = _inteiro(valor, 1, 100)
                        elif chave == "modo_cinema_kelvin":
                            valor = _inteiro(valor, 2000, 6500)
                        elif chave == "tela":
                            valor = _texto(valor, 64)
                        else:
                            if type(valor) is not list or len(valor) > 30:
                                raise ValueError("Lista de preferências inválida.")
                            valor = [_texto(item, 64) for item in valor]
                            if len(set(valor)) != len(valor):
                                raise ValueError("Preferências duplicadas.")
                        valores[chave] = valor
                    self._salvar(banco, acao, {"id": "principal", "valores": valores})
                    self._auditar(banco, acao, "principal", "salvo", usuario)
                return {acao: valores}
            if type(dados) is not dict:
                raise ValueError("Dados inválidos.")
            operacao = dados.get("operacao")
            if type(operacao) is not str:
                raise ValueError("Operação inválida.")
            if operacao == "listar":
                _campos(dados, {"operacao"}, {"operacao"})
                return {acao: self._listar(banco, acao)}
            if acao == "memorias":
                return self._memorias(banco, dados, usuario)
            if acao == "tarefas":
                return self._tarefas(banco, dados, usuario)
            return self._regras(banco, dados, usuario)

    def _memorias(self, banco, dados, usuario):
        operacao = dados["operacao"]
        if operacao == "salvar":
            _campos(dados, {"operacao", "id", "texto", "categoria", "ativa"}, {"texto"})
            identificador = _texto(dados["id"], 64) if "id" in dados else uuid.uuid4().hex
            anterior = self._obter(banco, "memorias", identificador) if "id" in dados else None
            categoria = dados.get("categoria", anterior.get("categoria", "preferencia") if anterior else "preferencia")
            if type(categoria) is not str or categoria not in _CATEGORIAS_MEMORIA:
                raise ValueError("Categoria de memória inválida.")
            ativa = dados.get("ativa", anterior.get("ativa", True) if anterior else True)
            if type(ativa) is not bool:
                raise ValueError("Estado de ativação da memória inválido.")
            registro = {
                "id": identificador,
                "texto": _texto(dados["texto"], 500),
                "categoria": categoria,
                "ativa": ativa,
                "atualizado_em": time.time(),
            }
            self._salvar(banco, "memorias", registro)
        elif operacao == "alternar":
            _campos(dados, {"operacao", "id", "ativa"}, {"id", "ativa"})
            identificador = _texto(dados["id"], 64)
            if type(dados["ativa"]) is not bool:
                raise ValueError("Estado de ativação inválido.")
            anterior = self._normalizar_memoria(self._obter(banco, "memorias", identificador))
            registro = {**anterior, "ativa": dados["ativa"], "atualizado_em": time.time()}
            self._salvar(banco, "memorias", registro)
            operacao = "ativada" if dados["ativa"] else "pausada"
        elif operacao == "buscar":
            _campos(dados, {"operacao", "consulta", "categoria", "somente_ativas"}, {"operacao"})
            consulta = ""
            if "consulta" in dados and dados["consulta"] not in (None, ""):
                consulta = _texto(dados["consulta"], 120).casefold()
            categoria = dados.get("categoria")
            if categoria not in (None, "") and (type(categoria) is not str or categoria not in _CATEGORIAS_MEMORIA):
                raise ValueError("Categoria de busca inválida.")
            somente_ativas = dados.get("somente_ativas")
            if somente_ativas is not None and type(somente_ativas) is not bool:
                raise ValueError("Filtro de ativação inválido.")
            itens = self._listar(banco, "memorias")
            filtradas = [
                item for item in itens
                if (not consulta or consulta in item["texto"].casefold())
                and (not categoria or item["categoria"] == categoria)
                and (somente_ativas is None or item["ativa"] is somente_ativas)
            ]
            return {"memorias": filtradas}
        elif operacao == "excluir":
            _campos(dados, {"operacao", "id"}, {"id"})
            identificador = _texto(dados["id"], 64)
            self._obter(banco, "memorias", identificador)
            banco.execute("DELETE FROM registros WHERE colecao='memorias' AND id=?", (identificador,))
        else:
            raise ValueError("Operação de memória inválida.")
        self._auditar(banco, "memorias", identificador, operacao, usuario)
        return {"memorias": self._listar(banco, "memorias")}

    def _tarefas(self, banco, dados, usuario):
        operacao = dados["operacao"]
        if operacao == "criar":
            _campos(dados, {"operacao", "titulo", "tipo", "quando", "segundos", "recorrencia"}, {"titulo", "tipo"})
            tipo = dados["tipo"]
            if type(tipo) is not str or tipo not in ("alarme", "temporizador", "lembrete", "tarefa"):
                raise ValueError("Tipo de tarefa inválido.")
            recorrencia = dados.get("recorrencia", "nenhuma")
            if type(recorrencia) is not str or recorrencia not in ("nenhuma", "diaria", "semanal"):
                raise ValueError("Recorrência inválida.")
            if "quando" in dados and "segundos" in dados:
                raise ValueError("Informe somente uma forma de agendamento.")
            agora = time.time()
            instante = None
            if "segundos" in dados:
                if tipo != "temporizador" or recorrencia != "nenhuma":
                    raise ValueError("Segundos são exclusivos de temporizadores únicos.")
                instante = agora + _inteiro(dados["segundos"], 1, 604800)
            elif "quando" in dados:
                horario = datetime.fromisoformat(_texto(dados["quando"], 64))
                if horario.tzinfo is None or horario.utcoffset() is None:
                    raise ValueError("Horário deve incluir fuso explícito.")
                instante = _numero(horario.timestamp())
                horario.astimezone(_fuso())
                if instante <= agora:
                    raise ValueError("Agendamento deve estar no futuro.")
            elif tipo != "tarefa":
                raise ValueError("Agendamento obrigatório.")
            if tipo == "temporizador" and "segundos" not in dados:
                raise ValueError("Temporizador exige segundos.")
            if instante is None and recorrencia != "nenhuma":
                raise ValueError("Recorrência exige horário.")
            registro = {"id": uuid.uuid4().hex, "titulo": _texto(dados["titulo"], 200), "tipo": tipo,
                        "quando": instante, "fuso": "America/Sao_Paulo", "recorrencia": recorrencia,
                        "estado": "pendente", "ultima_ocorrencia": None}
            self._salvar(banco, "tarefas", registro)
        elif operacao in ("cancelar", "concluir"):
            _campos(dados, {"operacao", "id"}, {"id"})
            registro = self._obter(banco, "tarefas", _texto(dados["id"], 64))
            registro["estado"] = "cancelada" if operacao == "cancelar" else "concluida"
            self._salvar(banco, "tarefas", registro)
            if operacao == "cancelar":
                for ocorrencia in self._listar(banco, "ocorrencias"):
                    if ocorrencia["tarefa_id"] == registro["id"] and ocorrencia["estado"] == "reivindicada":
                        ocorrencia["estado"] = "cancelada"
                        self._salvar(banco, "ocorrencias", ocorrencia)
        else:
            raise ValueError("Operação de tarefa inválida.")
        self._auditar(banco, "tarefas", registro["id"], operacao, usuario)
        return {"tarefa": registro}

    def _regras(self, banco, dados, usuario):
        operacao = dados["operacao"]
        simulacao = None
        if operacao == "salvar":
            _campos(dados, {"operacao", "id", "nome", "metrica", "limiar", "cooldown", "versao"},
                    {"nome", "metrica", "limiar", "cooldown"})
            metrica = dados["metrica"]
            if type(metrica) is not str or metrica not in _METRICAS_REGRA:
                raise ValueError("Métrica de regra inválida.")
            minimo, maximo = (30, 115) if metrica in _METRICAS_TEMPERATURA else (0, 100)
            anterior = None
            if "id" in dados:
                anterior = self._obter(banco, "regras", _texto(dados["id"], 64))
                if _inteiro(dados.get("versao"), 1, 2**31 - 1) != anterior["versao"]:
                    raise ValueError("Conflito de versão.")
            elif "versao" in dados:
                raise ValueError("Versão não pertence a regra nova.")
            registro = {"id": anterior["id"] if anterior else uuid.uuid4().hex,
                        "nome": _texto(dados["nome"], 100), "metrica": metrica,
                        "limiar": _numero(dados["limiar"], minimo, maximo),
                        "cooldown": _inteiro(dados["cooldown"], 60, 2**31 - 1),
                        "versao": anterior["versao"] + 1 if anterior else 1,
                        "versao_validada": None, "ativa": False, "acao": "alerta",
                        "ultima_execucao": anterior["ultima_execucao"] if anterior else None}
        elif operacao in ("simular", "ativar", "desativar"):
            _campos(dados, {"operacao", "id", "versao"}, {"id"})
            registro = self._obter(banco, "regras", _texto(dados["id"], 64))
            if "versao" in dados and _inteiro(dados["versao"], 1, 2**31 - 1) != registro["versao"]:
                raise ValueError("Conflito de versão.")
            if operacao == "simular":
                with self._banco(metricas=True) as metricas:
                    linha = metricas.execute("SELECT instante,conteudo FROM amostras ORDER BY instante DESC LIMIT 1").fetchone()
                amostra = json.loads(linha[1]) if linha else {}
                instante = amostra.get("instante", linha[0] if linha else 0)
                valor = self._valor_metrica(amostra, registro["metrica"]) if linha and 0 <= time.time() - instante <= 90 else None
                simulacao = {"valida": True, "efeitos": [], "valor_atual": valor,
                             "dispararia": valor is not None and valor > registro["limiar"]}
                registro["versao_validada"] = registro["versao"]
            elif operacao == "ativar":
                if "versao" not in dados or registro["versao_validada"] != registro["versao"]:
                    raise ValueError("Ativação exige a versão exata já simulada.")
                registro["ativa"] = True
            else:
                registro["ativa"] = False
        elif operacao == "excluir":
            _campos(dados, {"operacao", "id"}, {"id"})
            identificador = _texto(dados["id"], 64)
            self._obter(banco, "regras", identificador)
            banco.execute("DELETE FROM registros WHERE colecao='regras' AND id=?", (identificador,))
            self._auditar(banco, "regras", identificador, operacao, usuario)
            return {"removida": identificador, "regras": self._listar(banco, "regras")}
        else:
            raise ValueError("Operação de regra inválida.")
        self._salvar(banco, "regras", registro)
        self._auditar(banco, "regras", registro["id"], operacao, usuario)
        return {"regra": registro, **({"simulacao": simulacao} if simulacao is not None else {})}

    @staticmethod
    def _valor_metrica(amostra, metrica):
        if metrica == "temp_cpu_c":
            valor = amostra.get("temp_cpu_c")
            return valor if type(valor) in (int, float) and math.isfinite(valor) and 0 <= valor <= 130 else None
        if metrica == "gpu_temp_c":
            gpu = amostra.get("gpu")
            valor = gpu.get("temp_c") if type(gpu) is dict else None
            return valor if type(valor) in (int, float) and math.isfinite(valor) and 0 <= valor <= 130 else None
        valor = amostra.get(metrica)
        if metrica == "disco_pct" and valor is None:
            discos = amostra.get("discos", [])
            if type(discos) is list:
                valores = [item.get("uso_pct") for item in discos if type(item) is dict
                           and item.get("montagem") in ("/", "/mnt/apps", "/mnt/dados")
                           and type(item.get("uso_pct")) in (int, float)
                           and 0 <= item["uso_pct"] <= 100]
                valor = max(valores, default=None)
        return valor if type(valor) in (int, float) and math.isfinite(valor) and 0 <= valor <= 100 else None

    def _expurgar_metricas(self, banco, agora):
        limite = agora - RETENCAO_SEGUNDOS
        # A chave indexa o minuto; a última coleta determina a validade do agregado.
        banco.execute("DELETE FROM amostras WHERE instante < ? AND "
                      "coalesce(json_extract(conteudo,'$.instante'),instante) < ?", (limite, limite))
        banco.execute("DELETE FROM amostras WHERE instante IN "
                      "(SELECT instante FROM amostras ORDER BY instante DESC LIMIT -1 OFFSET ?)", (LIMITE_AMOSTRAS,))

    @staticmethod
    def _compactar(amostra):
        campos = ("cpu_pct", "ram_pct", "temp_cpu_c", "cpu_mhz", "swap_pct", "uptime_s",
                  "ram_total_bytes", "ram_usada_bytes")
        compacto = {campo: amostra.get(campo) if type(amostra.get(campo)) in (int, float) else None for campo in campos}
        gpu = amostra.get("gpu")
        compacto["gpu"] = {campo: gpu.get(campo) for campo in
                           ("uso_pct", "temp_c", "vram_usada_mib", "vram_total_mib")} if type(gpu) is dict else None
        discos = amostra.get("discos", [])
        if type(discos) is not list:
            raise ValueError("Lista de discos inválida.")
        compacto["discos"] = [{"montagem": item["montagem"], "uso_pct": item.get("uso_pct")}
                               for item in discos if type(item) is dict
                               and item.get("montagem") in ("/", "/mnt/apps", "/mnt/dados")][:3]
        if "disco_pct" in amostra:
            compacto["disco_pct"] = amostra["disco_pct"]
        rede = amostra.get("rede", [])
        compacto["rede"] = {campo: None for campo in ("rx_bps", "tx_bps")}
        if type(rede) is list:
            for campo in compacto["rede"]:
                valores = [item[campo] for item in rede if type(item) is dict
                           and type(item.get(campo)) in (int, float)]
                compacto["rede"][campo] = sum(valores) if valores else None
        elif type(rede) is dict:
            compacto["rede"] = {campo: rede.get(campo) for campo in compacto["rede"]}
        containers = amostra.get("containers", [])
        containers = containers if type(containers) is list else []
        permitidos = [item for item in containers if type(item) is dict
                      and type(item.get("nome")) is str and re.fullmatch(r"[\w.-]{1,64}", item["nome"])]
        compacto["containers"] = [{"nome": item["nome"], "cpu_pct": item.get("cpu_pct"),
                                    "memoria_bytes": item.get("memoria_bytes")}
                                   for item in sorted(permitidos, key=lambda item: item["nome"])[:8]]
        compacto["containers_omitidos"] = max(0, len(permitidos) - len(compacto["containers"]))
        return compacto

    @staticmethod
    def _agregar_minuto(anterior, atual, instante):
        contagens = {}
        antigas = anterior.get("_contagens", {})

        def combinar(antes, novo, caminho=""):
            if type(novo) is dict:
                antes = antes if type(antes) is dict else {}
                return {chave: combinar(antes.get(chave), valor, f"{caminho}/{chave}") for chave, valor in novo.items()}
            if type(novo) is list:
                antes = antes if type(antes) is list else []
                por_nome = {item.get("nome", item.get("montagem")): item for item in antes if type(item) is dict}
                return [combinar(por_nome.get(item.get("nome", item.get("montagem"))), item,
                                 f"{caminho}/{item.get('nome', item.get('montagem'))}") for item in novo]
            if type(novo) in (int, float) or (novo is None and type(antes) in (int, float)):
                quantidade = antigas.get(caminho, 0) if type(antes) in (int, float) else 0
                if novo is None:
                    contagens[caminho] = quantidade
                    return antes
                media = (antes * (quantidade / (quantidade + 1)) + novo / (quantidade + 1)) if quantidade else novo
                contagens[caminho] = quantidade + 1
                return round(media, 4)
            return novo

        agregado = combinar(anterior, atual)
        agregado.update(instante=instante, quantidade=anterior.get("quantidade", 0) + 1, _contagens=contagens)
        # Nomes longos ou magnitudes extremas não podem estourar o orçamento.
        while len(_json(agregado).encode("utf-8")) > LIMITE_AGREGADO_BYTES and agregado["containers"]:
            removido = agregado["containers"].pop()
            agregado["containers_omitidos"] += 1
            prefixo = f"/containers/{removido['nome']}/"
            agregado["_contagens"] = {chave: valor for chave, valor in agregado["_contagens"].items() if not chave.startswith(prefixo)}
        if len(_json(agregado).encode("utf-8")) > LIMITE_AGREGADO_BYTES:
            raise ValueError("Agregado excede orçamento de 3 KiB.")
        return agregado

    def registrar_amostra(self, amostra: dict):
        if type(amostra) is not dict or not amostra:
            raise ValueError("Amostra inválida.")
        _validar_arvore(amostra)
        for campo in ("cpu_pct", "ram_pct", "disco_pct"):
            if campo in amostra and amostra[campo] is not None:
                _numero(amostra[campo], 0, 100)
        conteudo = _json(amostra)
        if len(conteudo.encode("utf-8")) > LIMITE_AMOSTRA_BYTES:
            raise ValueError("Amostra excede 32 KiB.")
        agora = time.time()
        instante = _numero(amostra.get("instante", amostra.get("coletado_em", agora)))
        if "coletado_em" in amostra and _numero(amostra["coletado_em"]) != instante:
            raise ValueError("Timestamps contraditórios.")
        if instante < agora - RETENCAO_SEGUNDOS or instante > agora + 60:
            raise ValueError("Instante de amostra fora da janela permitida.")
        compacto = self._compactar(amostra)
        minuto = int(instante // 60) * 60
        with self._banco(metricas=True) as banco:
            self._expurgar_metricas(banco, agora)
            linha = banco.execute("SELECT conteudo FROM amostras WHERE instante=?", (minuto,)).fetchone()
            anterior = json.loads(linha[0]) if linha else {}
            agregado = self._agregar_minuto(anterior, compacto, max(instante, anterior.get("instante", instante)))
            banco.execute("INSERT INTO amostras VALUES (?,?) ON CONFLICT(instante) "
                          "DO UPDATE SET conteudo=excluded.conteudo", (minuto, _json(agregado)))
            self._expurgar_metricas(banco, agora)
        # Regras só criam incidentes locais; nunca administram serviços.
        with self._banco() as banco:
            for regra in self._listar(banco, "regras"):
                valor = self._valor_metrica(amostra, regra["metrica"])
                ultima = regra["ultima_execucao"]
                if (regra["ativa"] and 0 <= agora - instante <= 90 and valor is not None and valor > regra["limiar"]
                        and (ultima is None or agora - ultima >= regra["cooldown"])):
                    self._incidente(
                        banco,
                        "regra_limiar",
                        f"Regra {regra['nome']} ({regra['id'][:8]}): {regra['metrica']} em {valor:.1f} excedeu {regra['limiar']}.",
                        "aviso",
                    )
                    regra["ultima_execucao"] = agora
                    self._salvar(banco, "regras", regra)

    def historico(self, horas: int = 24) -> list:
        horas = _inteiro(horas, 1, 168)
        agora = time.time()
        inicio = agora - horas * 3600
        primeiro_minuto = int(inicio // 60) * 60
        resultado = []
        medias = {}
        ultimo = None
        quantidade = 0
        grupo_atual = None

        def numeros(valor, caminho=()):
            if type(valor) in (int, float):
                yield caminho, valor
            elif type(valor) is dict:
                for chave, item in valor.items():
                    if chave not in ("instante", "coletado_em"):
                        yield from numeros(item, (*caminho, chave))
            elif type(valor) is list:
                for indice, item in enumerate(valor):
                    identidade = ("nome", item["nome"]) if type(item) is dict and "nome" in item else (
                        ("montagem", item["montagem"]) if type(item) is dict and "montagem" in item else indice)
                    yield from numeros(item, (*caminho, identidade))

        def concluir():
            if ultimo is None:
                return
            instante, amostra = ultimo
            for caminho, (media, _) in medias.items():
                destino = amostra
                try:
                    for chave in caminho[:-1]:
                        destino = next(item for item in destino if item.get(chave[0]) == chave[1]) if type(chave) is tuple else destino[chave]
                    if destino[caminho[-1]] is None or type(destino[caminho[-1]]) in (int, float):
                        destino[caminho[-1]] = media
                except (KeyError, IndexError, TypeError, StopIteration):
                    continue
            amostra.update(instante=instante, quantidade=quantidade)
            resultado.append(amostra)

        with self._banco(metricas=True) as banco:
            self._expurgar_metricas(banco, agora)
            tamanho = banco.execute("SELECT max(length(CAST(conteudo AS BLOB))) FROM amostras "
                                    "WHERE instante>=? AND instante<=?", (primeiro_minuto, agora)).fetchone()[0] or 1
            # Preserva a resposta IPC de 1 MiB mesmo para amostras grandes.
            grupos = max(1, min(480, 900 * 1024 // (tamanho + 2048)))
            for instante, conteudo in banco.execute("SELECT instante,conteudo FROM amostras WHERE instante>=? "
                                                   "AND instante<=? ORDER BY instante", (primeiro_minuto, agora)):
                amostra = json.loads(conteudo)
                instante = amostra.get("instante", instante)
                if not inicio <= instante <= agora:
                    continue
                indice = min(grupos - 1, int((instante - inicio) / (horas * 3600 / grupos)))
                if grupo_atual != indice:
                    concluir()
                    medias = {}
                    quantidade = 0
                    grupo_atual = indice
                contagens_amostra = amostra.pop("_contagens", {})
                peso = amostra.pop("quantidade", 1)
                for caminho, valor in numeros(amostra):
                    if caminho in medias or len(medias) < 1024:
                        chave_contagem = "/" + "/".join(str(chave[1] if type(chave) is tuple else chave) for chave in caminho)
                        peso_campo = contagens_amostra.get(chave_contagem, peso)
                        media, contagem = medias.get(caminho, (0.0, 0))
                        contagem += peso_campo
                        if contagem:
                            medias[caminho] = (media + (valor - media) * peso_campo / contagem, contagem)
                ultimo = (amostra.get("instante", instante), amostra)
                quantidade += peso
            concluir()
        return resultado

    @staticmethod
    def _proximo(instante, recorrencia, agora):
        dias = 1 if recorrencia == "diaria" else 7
        local = datetime.fromtimestamp(instante, timezone.utc).astimezone(_fuso())
        atual = datetime.fromtimestamp(agora, timezone.utc).astimezone(_fuso())
        saltos = max(1, (atual.date() - local.date()).days // dias)
        proximo = local + timedelta(days=saltos * dias)
        if proximo.timestamp() <= agora:
            proximo += timedelta(days=dias)
        return proximo.timestamp()

    def verificar_agenda(self, agora: float = None) -> list:
        agora = _numero(time.time() if agora is None else agora)
        ocorrencias = []
        with self._banco() as banco:
            for tarefa in self._listar(banco, "tarefas"):
                instante = tarefa["quando"]
                if tarefa["estado"] != "pendente" or instante is None or instante > agora:
                    continue
                perdida = agora - instante > 300
                ocorrencia = {"id": uuid.uuid4().hex, "tarefa_id": tarefa["id"], "titulo": tarefa["titulo"],
                              "tipo": tarefa["tipo"], "quando": instante, "reivindicada_em": agora,
                              "estado": "perdido" if perdida else "reivindicada"}
                self._salvar(banco, "ocorrencias", ocorrencia)
                tarefa["ultima_ocorrencia"] = ocorrencia["id"]
                if tarefa["recorrencia"] == "nenhuma":
                    tarefa["estado"] = "perdida" if perdida else "reivindicada"
                else:
                    tarefa["quando"] = self._proximo(instante, tarefa["recorrencia"], agora)
                self._salvar(banco, "tarefas", tarefa)
                self._auditar(banco, "agenda", tarefa["id"], ocorrencia["estado"], "sistema")
                if perdida:
                    self._incidente(banco, "alarme_perdido", f"Horário perdido da tarefa {tarefa['id']}.", "aviso")
                else:
                    ocorrencias.append(ocorrencia)
        return ocorrencias

    def ocorrencia_ativa(self, identificador):
        """Revalida o claim persistido; cancelamento/conclusão nunca autorizam som."""
        identificador = _texto(identificador, 64)
        with self._banco() as banco:
            linha = banco.execute("SELECT conteudo FROM registros WHERE colecao='ocorrencias' AND id=?",
                                  (identificador,)).fetchone()
            if linha is None:
                return False
            ocorrencia = json.loads(linha[0])
            if ocorrencia['estado'] != 'reivindicada':
                return False
            tarefa = self._obter(banco, 'tarefas', ocorrencia['tarefa_id'])
            return tarefa['estado'] in ('pendente', 'reivindicada')

    def registrar_resultado_alarm(self, id, estado):
        identificador = _texto(id, 64)
        if type(estado) is not str or estado not in ("tocado", "reproduzido", "concluido", "falha", "perdido",
                                                  "falha_audio", "audio_ocupado", "audio_desativado_no_teste"):
            raise ValueError("Resultado de alarme inválido.")
        with self._banco() as banco:
            ocorrencia = self._obter(banco, "ocorrencias", identificador)
            if ocorrencia["estado"] == estado:
                return ocorrencia
            if ocorrencia["estado"] != "reivindicada":
                raise ValueError("Ocorrência já finalizada ou cancelada.")
            ocorrencia.update(estado=estado, finalizada_em=time.time())
            self._salvar(banco, "ocorrencias", ocorrencia)
            tarefa = self._obter(banco, "tarefas", ocorrencia["tarefa_id"])
            if tarefa["recorrencia"] == "nenhuma" and tarefa["estado"] == "reivindicada":
                tarefa["estado"] = "concluida" if estado in ("tocado", "reproduzido", "concluido") else "perdida" if estado == "perdido" else "falha"
                self._salvar(banco, "tarefas", tarefa)
            if estado in ("falha", "falha_audio", "audio_ocupado"):
                self._incidente(banco, "alarme_falha", f"Falha na reprodução da ocorrência {identificador}.", "erro")
            self._auditar(banco, "alarme", identificador, estado, "sistema")
            return ocorrencia

    def recuperar_agenda_interrompida(self):
        """Executar apenas no início do broker único: não repete som de efeito incerto."""
        with self._banco() as banco:
            pendentes = [item for item in self._listar(banco, 'ocorrencias') if item['estado'] == 'reivindicada']
            for ocorrencia in pendentes:
                ocorrencia.update(estado='falha', finalizada_em=time.time())
                self._salvar(banco, 'ocorrencias', ocorrencia)
                tarefa = self._obter(banco, 'tarefas', ocorrencia['tarefa_id'])
                if tarefa['recorrencia'] == 'nenhuma' and tarefa['estado'] == 'reivindicada':
                    tarefa['estado'] = 'falha'
                    self._salvar(banco, 'tarefas', tarefa)
                self._incidente(banco, 'agenda_interrompida',
                                'Uma ocorrência ficou sem resultado antes da interrupção. Não repeti o áudio.', 'aviso')
            return len(pendentes)
