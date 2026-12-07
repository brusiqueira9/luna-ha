"""Acesso estritamente somente leitura ao conhecimento pessoal (Obsidian e Luna Carreiras).

Garantias:
- Nenhuma escrita, nenhum scraper, nenhum acionamento de portal, nenhuma credencial.
- Honra a divisão vigente de 09/11/2026: AgenteLocal executa pesquisa/candidaturas; Luna Carreiras gerencia acompanhamento.
- Todas as consultas ao PostgreSQL do Luna Carreiras usam SQL 100% estático em TRANSACTION READ ONLY.
- Todos os caminhos locais bloqueiam symlinks, travessia e diretórios/arquivos sensíveis.
"""

from __future__ import annotations

import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import unicodedata

from .coleta import executar_comando

EXTENSOES_OBSIDIAN = frozenset({".md", ".txt"})
TERMOS_CAMINHO_SENSIVEL = frozenset({
    "segredo", "segredos", "secret", "secrets", "senha", "senhas", "password",
    "token", "tokens", "credencial", "credenciais", "credential", "credentials",
    "cookie", "cookies", "chave", "chaves", "private", "auth", "oauth", "env",
})
_PADRAO_LINHA_SENSIVEL = re.compile(
    r"(?i)(?:password|passwd|senha|token|secret|segredo|api[ _-]?key|authorization|"
    r"cookie|credential|credencial|private[ _-]?key|BEGIN .*KEY|AIza[\w-]{12,}|"
    r"sk-[\w-]{8,}|ghp_[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)"
)
_PADRAO_CRED_URL = re.compile(r"(?i)\b([a-z][a-z0-9+.-]*://)([^\s:@/]+:[^\s@/]+@)")
_PADRAO_ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
_PADRAO_CONTROLE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
_PADRAO_QUERY_SENSIVEL = re.compile(
    r"\S*\?(?:[^\s]*(?:token|key|secret|sig|auth)[^\s]*)", re.I
)
_PADRAO_SEPARADOR_CAMINHO = re.compile(r"[^a-z0-9]+")
_TABELA_ACENTOS = str.maketrans({
    "á": "a", "à": "a", "â": "a", "ã": "a", "ä": "a", "å": "a",
    "é": "e", "è": "e", "ê": "e", "ë": "e",
    "í": "i", "ì": "i", "î": "i", "ï": "i",
    "ó": "o", "ò": "o", "ô": "o", "õ": "o", "ö": "o",
    "ú": "u", "ù": "u", "û": "u", "ü": "u",
    "ç": "c", "ñ": "n", "ý": "y", "ÿ": "y",
    "æ": "ae", "œ": "oe", "ß": "ss",
})


def _dobrar_ascii_rapido(texto: str) -> str:
    return texto.lower().translate(_TABELA_ACENTOS).encode("ascii", "ignore").decode("ascii")


def _parte_sensivel(parte: str) -> bool:
    if not parte or parte.startswith("."):
        return True
    tokens = set(_PADRAO_SEPARADOR_CAMINHO.split(_dobrar_ascii_rapido(parte)))
    return bool(tokens & TERMOS_CAMINHO_SENSIVEL)

_SQL_DOCUMENTOS_CEREBRO = (
    "BEGIN TRANSACTION READ ONLY; "
    "SELECT coalesce(json_agg(t), '[]'::json) FROM ("
    "SELECT titulo, left(conteudo, 1600) AS conteudo, "
    "to_char(atualizado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS atualizado_em "
    "FROM documentos_cerebro ORDER BY atualizado_em DESC LIMIT 100"
    ") t; ROLLBACK;"
)

_SQL_RESUMO_CARREIRAS = (
    "BEGIN TRANSACTION READ ONLY; "
    "SELECT json_build_object("
    "'total_candidaturas', (SELECT count(*) FROM candidaturas), "
    "'por_situacao', coalesce((SELECT json_agg(t) FROM (SELECT situacao, count(*)::int AS total FROM candidaturas GROUP BY situacao ORDER BY total DESC LIMIT 12) t), '[]'::json), "
    "'por_etapa', coalesce((SELECT json_agg(t) FROM (SELECT etapa, count(*)::int AS total FROM processos_seletivos GROUP BY etapa ORDER BY total DESC LIMIT 12) t), '[]'::json), "
    "'recentes', coalesce((SELECT json_agg(t) FROM ("
    "SELECT coalesce(e.nome, 'Empresa não informada') AS empresa, coalesce(v.titulo, 'Vaga') AS cargo, "
    "c.situacao, ps.etapa, "
    "to_char(c.atualizado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS atualizado_em "
    "FROM candidaturas c "
    "LEFT JOIN vagas v ON v.id = c.vaga_id "
    "LEFT JOIN empresas e ON e.id = v.empresa_id "
    "LEFT JOIN processos_seletivos ps ON ps.candidatura_id = c.id "
    "ORDER BY c.atualizado_em DESC LIMIT 10"
    ") t), '[]'::json), "
    "'eventos_recentes', coalesce((SELECT json_agg(t) FROM ("
    "SELECT ea.tipo, to_char(ea.data_fato, 'YYYY-MM-DD') AS data_fato, "
    "coalesce(e.nome, 'Empresa não informada') AS empresa, coalesce(v.titulo, 'Vaga') AS cargo "
    "FROM eventos_acompanhamento ea "
    "LEFT JOIN candidaturas c ON c.id = ea.candidatura_id "
    "LEFT JOIN vagas v ON v.id = c.vaga_id "
    "LEFT JOIN empresas e ON e.id = v.empresa_id "
    "ORDER BY ea.criado_em DESC LIMIT 8"
    ") t), '[]'::json)"
    "); ROLLBACK;"
)

_SQL_ENTREVISTAS_CARREIRAS = (
    "BEGIN TRANSACTION READ ONLY; "
    "SELECT json_build_object("
    "'entrevistas', coalesce((SELECT json_agg(t) FROM ("
    "SELECT cp.titulo, "
    "to_char(cp.inicio AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS inicio, "
    "to_char(cp.fim AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS fim, "
    "cp.situacao, coalesce(e.nome, '') AS empresa, coalesce(v.titulo, '') AS cargo "
    "FROM compromissos cp "
    "LEFT JOIN candidaturas c ON c.id = cp.candidatura_id "
    "LEFT JOIN vagas v ON v.id = c.vaga_id "
    "LEFT JOIN empresas e ON e.id = v.empresa_id "
    "ORDER BY cp.inicio DESC LIMIT 15"
    ") t), '[]'::json), "
    "'lembretes', coalesce((SELECT json_agg(t) FROM ("
    "SELECT to_char(l.instante AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS instante, "
    "l.antecedencia_minutos, l.situacao, coalesce(cp.titulo, 'Compromisso') AS titulo "
    "FROM lembretes l LEFT JOIN compromissos cp ON cp.id = l.compromisso_id "
    "ORDER BY l.instante DESC LIMIT 10"
    ") t), '[]'::json)"
    "); ROLLBACK;"
)

_SQLS_PERMITIDOS = frozenset({
    _SQL_DOCUMENTOS_CEREBRO,
    _SQL_RESUMO_CARREIRAS,
    _SQL_ENTREVISTAS_CARREIRAS,
})

_DIVISAO_VIGENTE = (
    "Pesquisa e candidaturas no AgenteLocal; Luna Carreiras gerencia acompanhamento "
    "(consulta estritamente somente leitura)."
)


def _normalizar_busca(texto: str) -> str:
    sem_acentos = "".join(
        letra for letra in unicodedata.normalize("NFKD", texto.casefold())
        if not unicodedata.combining(letra)
    )
    return " ".join(re.findall(r"[a-z0-9_.-]+", sem_acentos))


def sanitizar_conhecimento(texto: str, limite: int = 1800) -> str:
    """Remove credenciais, URLs com senha e caracteres de controle sem cortar sentido útil."""
    if not isinstance(texto, str):
        return ""
    tem_ansi = "\x1b" in texto
    linhas_limpas = []
    acumulado = 0
    iniciou = False
    for linha in texto.splitlines()[:250]:
        if tem_ansi and "\x1b" in linha:
            linha = _PADRAO_ANSI.sub("", linha)
        linha = _PADRAO_CONTROLE.sub("", linha)
        if _PADRAO_LINHA_SENSIVEL.search(linha):
            linha_limpa = "[trecho sensível omitido]"
        else:
            if "://" in linha and "@" in linha:
                linha = _PADRAO_CRED_URL.sub(r"\1[credencial_omitida]@", linha)
            if "?" in linha:
                linha = _PADRAO_QUERY_SENSIVEL.sub("[consulta_omitida]", linha)
            linha_limpa = linha[:500]
        if iniciou:
            acumulado += len(linha_limpa) + 1
        elif linha_limpa.strip():
            iniciou = True
            acumulado = len(linha_limpa.lstrip())
        linhas_limpas.append(linha_limpa)
        if iniciou and acumulado >= limite + 16:
            break
    return "\n".join(linhas_limpas).strip()[:limite]


def _caminho_sensivel(caminho_relativo: str) -> bool:
    if not isinstance(caminho_relativo, str) or not caminho_relativo.strip():
        return True
    normalizado = caminho_relativo.replace("\\", "/").strip()
    if normalizado.startswith("/") or ".." in PurePosixPath(normalizado).parts:
        return True
    partes = PurePosixPath(normalizado).parts
    if not partes:
        return True
    for parte in partes:
        if _parte_sensivel(parte):
            return True
    sufixo = Path(partes[-1]).suffix.lower()
    return sufixo not in EXTENSOES_OBSIDIAN


def _campo_texto(dados: dict, chave: str, limite: int = 160) -> str:
    valor = dados.get(chave)
    if type(valor) is not str or not valor.strip() or len(valor) > limite:
        raise ValueError(f"Campo inválido: {chave}")
    if any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in valor):
        raise ValueError(f"Caractere inválido em {chave}")
    return valor.strip()


class ConhecimentoPessoal:
    """Consulta local ao espelho Obsidian sanitizado e resumos do Luna Carreiras."""

    def __init__(self, diretorio_cerebro: Path | str | None = None, *, executor=None):
        self.diretorio_cerebro = Path(diretorio_cerebro) if diretorio_cerebro else None
        self.executor = executor or executar_comando
        self._cache_obsidian: dict[str, tuple[int, int, str, str]] = {}
        self._cache_sanitizado: dict[str, tuple[int, int, str, str]] = {}

    def tratar(self, dados: dict) -> dict:
        if type(dados) is not dict:
            raise ValueError("Dados inválidos para conhecimento.")
        operacao = dados.get("operacao")
        if type(operacao) is not str:
            raise ValueError("Operação de conhecimento inválida.")
        if operacao == "buscar_obsidian":
            if set(dados) - {"operacao", "consulta", "limite"} or "consulta" not in dados:
                raise ValueError("Parâmetros inválidos para buscar_obsidian.")
            consulta = _campo_texto(dados, "consulta", 120)
            limite = dados.get("limite", 6)
            if type(limite) is not int or not 1 <= limite <= 10:
                raise ValueError("Limite inválido para buscar_obsidian.")
            return self.buscar_obsidian(consulta, limite=limite)
        if operacao == "ler_obsidian":
            if set(dados) != {"operacao", "caminho"}:
                raise ValueError("Parâmetros inválidos para ler_obsidian.")
            caminho = _campo_texto(dados, "caminho", 200)
            return self.ler_obsidian(caminho)
        if operacao == "resumo_carreiras":
            if set(dados) != {"operacao"}:
                raise ValueError("resumo_carreiras não aceita parâmetros extras.")
            return self.resumo_carreiras()
        if operacao == "entrevistas_carreiras":
            if set(dados) != {"operacao"}:
                raise ValueError("entrevistas_carreiras não aceita parâmetros extras.")
            return self.entrevistas_carreiras()
        raise ValueError("Operação de conhecimento não permitida.")

    def _ler_arquivo_seguro(self, caminho: Path, limite_bytes: int = 262144) -> str | None:
        if self.diretorio_cerebro is None:
            return None
        try:
            raiz = self.diretorio_cerebro.resolve(strict=True)
            if self.diretorio_cerebro.is_symlink():
                return None
            # Verifica cada segmento relativo contra symlinks antes de abrir.
            atual = self.diretorio_cerebro
            relativo = caminho.relative_to(self.diretorio_cerebro)
            for parte in relativo.parts:
                atual = atual / parte
                if atual.is_symlink():
                    return None
            alvo = caminho.resolve(strict=True)
            alvo.relative_to(raiz)
            flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
            descritor = os.open(alvo, flags)
            with os.fdopen(descritor, "rb") as arquivo:
                info = os.fstat(arquivo.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size > limite_bytes:
                    return None
                bruto = arquivo.read(limite_bytes)
            return bruto.decode("utf-8", errors="replace")
        except (OSError, ValueError):
            return None

    def _executar_sql_carreiras(self, sql: str):
        if sql not in _SQLS_PERMITIDOS:
            raise ValueError("SQL não autorizado.")
        argv = (
            "docker", "exec", "luna-carreiras-postgres-1",
            "psql", "-U", "luna_carreiras", "-d", "luna_carreiras",
            "-X", "-q", "-A", "-t", "-c", sql,
        )
        try:
            resposta = self.executor(argv, timeout=6)
        except (OSError, ValueError, subprocess.SubprocessError):
            return None
        if isinstance(resposta, str):
            saida = resposta.strip()
        else:
            if getattr(resposta, "returncode", 1) != 0:
                return None
            saida = str(getattr(resposta, "stdout", "") or "").strip()
        if not saida:
            return None
        # psql com -X -q -A -t pode quebrar JSON em múltiplas linhas dentro de json_agg.
        try:
            return json.loads(saida)
        except ValueError:
            pass
        linhas = [ln.strip() for ln in saida.splitlines() if ln.strip()]
        for idx, linha in enumerate(linhas):
            if linha.startswith("{") or linha.startswith("["):
                try:
                    return json.loads("\n".join(linhas[idx:]))
                except ValueError:
                    return None
        return None

    @staticmethod
    def _ler_prefixo_seguro(
        caminho_str: str, limite_bytes: int = 16384, max_tamanho: int = 262144
    ) -> str | None:
        try:
            flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
            descritor = os.open(caminho_str, flags)
            with os.fdopen(descritor, "rb") as arquivo:
                info = os.fstat(arquivo.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size > max_tamanho:
                    return None
                bruto = arquivo.read(limite_bytes)
            return bruto.decode("utf-8", errors="replace")
        except OSError:
            return None

    @staticmethod
    def _dobrar_ascii(texto: str) -> str:
        return _dobrar_ascii_rapido(texto)

    def buscar_obsidian(self, consulta: str, *, limite: int = 6) -> dict:
        termos = [t for t in _normalizar_busca(consulta).split() if len(t) >= 2]
        if not termos:
            termos = [_normalizar_busca(consulta)]
        termos = [t for t in termos if t][:8]
        candidatos = []
        fontes_consultadas = []
        espelho_ok = False
        if (
            self.diretorio_cerebro is not None
            and not self.diretorio_cerebro.is_symlink()
            and self.diretorio_cerebro.is_dir()
        ):
            try:
                self.diretorio_cerebro.resolve(strict=True)
                espelho_ok = True
            except OSError:
                espelho_ok = False
        if espelho_ok:
            fontes_consultadas.append("obsidian_local")
            contagem = 0
            vistos_rel = set()
            provisorios = []
            pilha = [(os.fspath(self.diretorio_cerebro), "")]
            while pilha and contagem < 2500:
                dir_abs, rel_dir = pilha.pop()
                try:
                    with os.scandir(dir_abs) as it:
                        entradas = sorted(it, key=lambda item: item.name)
                except OSError:
                    continue
                subdirs = []
                for entrada in entradas:
                    nome = entrada.name
                    if nome.startswith("."):
                        continue
                    try:
                        if entrada.is_symlink():
                            continue
                        if entrada.is_dir(follow_symlinks=False):
                            if not _parte_sensivel(nome):
                                rel_sub = f"{rel_dir}/{nome}" if rel_dir else nome
                                subdirs.append((entrada.path, rel_sub))
                            continue
                        if not entrada.is_file(follow_symlinks=False):
                            continue
                        if os.path.splitext(nome)[1].lower() not in EXTENSOES_OBSIDIAN:
                            continue
                        if _parte_sensivel(nome):
                            continue
                        contagem += 1
                        rel = f"{rel_dir}/{nome}" if rel_dir else nome
                        vistos_rel.add(rel)
                        st = entrada.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if not stat.S_ISREG(st.st_mode) or st.st_size > 262144:
                        continue
                    cached = self._cache_obsidian.get(rel)
                    if cached and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
                        _, _, norm_rel, norm_prefixo = cached
                    else:
                        norm_rel = _dobrar_ascii_rapido(rel)
                        prefixo = self._ler_prefixo_seguro(entrada.path)
                        if prefixo is None:
                            continue
                        norm_prefixo = _dobrar_ascii_rapido(prefixo[:12000])
                        self._cache_obsidian[rel] = (
                            st.st_mtime_ns,
                            st.st_size,
                            norm_rel,
                            norm_prefixo,
                        )
                    score_prov = (
                        sum(3 for t in termos if t in norm_rel)
                        + sum(1 for t in termos if t in norm_prefixo)
                    )
                    if score_prov > 0:
                        stem = os.path.splitext(nome)[0]
                        provisorios.append((
                            score_prov,
                            rel,
                            entrada.path,
                            stem,
                            st.st_mtime_ns,
                            st.st_size,
                            norm_rel,
                        ))
                    if contagem >= 2500:
                        break
                for sub in reversed(subdirs):
                    pilha.append(sub)

            for obsoleto in list(self._cache_obsidian):
                if obsoleto not in vistos_rel:
                    self._cache_obsidian.pop(obsoleto, None)
            for obsoleto in list(self._cache_sanitizado):
                if obsoleto not in vistos_rel:
                    self._cache_sanitizado.pop(obsoleto, None)

            provisorios.sort(key=lambda item: (-item[0], item[1]))
            for score_prov, rel, caminho_abs, stem, mtime_ns, tamanho, norm_rel in provisorios:
                if len(candidatos) >= limite:
                    ordenados = sorted(candidatos, key=lambda item: (-item[0], item[1]))
                    corte_score, corte_rel = ordenados[limite - 1][0], ordenados[limite - 1][1]
                    if score_prov < corte_score or (
                        score_prov == corte_score and rel > corte_rel
                    ):
                        break
                cached_san = self._cache_sanitizado.get(rel)
                if cached_san and cached_san[0] == mtime_ns and cached_san[1] == tamanho:
                    _, _, sanitizado, norm_san = cached_san
                else:
                    conteudo = self._ler_arquivo_seguro(Path(caminho_abs))
                    if conteudo is None:
                        continue
                    sanitizado = sanitizar_conhecimento(conteudo, limite=12000)
                    norm_san = _dobrar_ascii_rapido(sanitizado)
                    self._cache_sanitizado.pop(rel, None)
                    while len(self._cache_sanitizado) >= 64:
                        self._cache_sanitizado.pop(next(iter(self._cache_sanitizado)))
                    self._cache_sanitizado[rel] = (mtime_ns, tamanho, sanitizado, norm_san)
                score_real = (
                    sum(3 for t in termos if t in norm_rel)
                    + sum(1 for t in termos if t in norm_san)
                )
                if score_real <= 0:
                    continue
                trecho = self._recortar_trecho(sanitizado, termos)
                candidatos.append((score_real, rel, {
                    "caminho": rel,
                    "titulo": stem,
                    "fonte": "obsidian_local",
                    "trecho": trecho,
                }))

        if len(candidatos) < limite:
            docs = self._executar_sql_carreiras(_SQL_DOCUMENTOS_CEREBRO)
            if isinstance(docs, list):
                fontes_consultadas.append("cerebro_luna_carreiras")
                titulos_existentes = {c[2]["titulo"].casefold() for c in candidatos}
                for doc in docs:
                    if not isinstance(doc, dict):
                        continue
                    titulo = sanitizar_conhecimento(str(doc.get("titulo") or ""), limite=120)
                    if not titulo or titulo.casefold() in titulos_existentes:
                        continue
                    corpo = sanitizar_conhecimento(str(doc.get("conteudo") or ""), limite=1600)
                    norm_tit = _normalizar_busca(titulo)
                    norm_corpo = _normalizar_busca(corpo)
                    score = sum(3 for t in termos if t in norm_tit) + sum(1 for t in termos if t in norm_corpo)
                    if score <= 0:
                        continue
                    candidatos.append((score, f"carreiras/{titulo}", {
                        "caminho": f"carreiras/{titulo}",
                        "titulo": titulo,
                        "fonte": "cerebro_luna_carreiras",
                        "atualizado_em": doc.get("atualizado_em"),
                        "trecho": self._recortar_trecho(corpo, termos),
                    }))

        candidatos.sort(key=lambda item: (-item[0], item[1]))
        itens = [item[2] for item in candidatos[:limite]]
        return {
            "operacao": "buscar_obsidian",
            "consulta": sanitizar_conhecimento(consulta, limite=120),
            "disponivel": bool(fontes_consultadas),
            "espelho_local_disponivel": espelho_ok,
            "fontes_consultadas": fontes_consultadas,
            "total": len(itens),
            "itens": itens,
            "somente_leitura": True,
        }

    @staticmethod
    def _recortar_trecho(texto: str, termos: list[str], limite: int = 340) -> str:
        linhas = [ln.strip() for ln in texto.splitlines() if ln.strip()]
        for idx, linha in enumerate(linhas):
            norm = _dobrar_ascii_rapido(linha)
            if any(t in norm for t in termos):
                janela = " ".join(linhas[max(0, idx - 1): idx + 3])
                return janela[:limite]
        return " ".join(linhas)[:limite]

    def ler_obsidian(self, caminho: str) -> dict:
        rel = caminho.replace("\\", "/").strip()
        if _caminho_sensivel(rel):
            raise ValueError("Caminho de nota não permitido ou sensível.")
        if (
            self.diretorio_cerebro is None
            or self.diretorio_cerebro.is_symlink()
            or not self.diretorio_cerebro.is_dir()
        ):
            return {
                "operacao": "ler_obsidian",
                "disponivel": False,
                "caminho": rel,
                "conteudo": "",
                "mensagem": "Espelho local do Obsidian luna-knowledge-base ainda não sincronizado no HomeLab.",
                "somente_leitura": True,
            }
        alvo = self.diretorio_cerebro / PurePosixPath(rel)
        bruto = self._ler_arquivo_seguro(alvo)
        if bruto is None:
            return {
                "operacao": "ler_obsidian",
                "disponivel": False,
                "caminho": rel,
                "conteudo": "",
                "mensagem": "Nota não encontrada ou não elegível no espelho local.",
                "somente_leitura": True,
            }
        return {
            "operacao": "ler_obsidian",
            "disponivel": True,
            "caminho": rel,
            "titulo": alvo.stem,
            "conteudo": sanitizar_conhecimento(bruto, limite=2500),
            "somente_leitura": True,
        }

    def resumo_carreiras(self) -> dict:
        dados = self._executar_sql_carreiras(_SQL_RESUMO_CARREIRAS)
        if not isinstance(dados, dict):
            return {
                "operacao": "resumo_carreiras",
                "disponivel": False,
                "somente_leitura": True,
                "divisao_vigente": _DIVISAO_VIGENTE,
                "mensagem": "Banco de acompanhamento Luna Carreiras indisponível nesta consulta.",
            }
        recentes = []
        for item in (dados.get("recentes") or [])[:10]:
            if not isinstance(item, dict):
                continue
            recentes.append({
                "empresa": sanitizar_conhecimento(str(item.get("empresa") or ""), limite=80),
                "cargo": sanitizar_conhecimento(str(item.get("cargo") or ""), limite=100),
                "situacao": sanitizar_conhecimento(str(item.get("situacao") or ""), limite=40),
                "etapa": sanitizar_conhecimento(str(item.get("etapa") or ""), limite=40),
                "atualizado_em": item.get("atualizado_em"),
            })
        eventos = []
        for ev in (dados.get("eventos_recentes") or [])[:8]:
            if not isinstance(ev, dict):
                continue
            eventos.append({
                "tipo": sanitizar_conhecimento(str(ev.get("tipo") or ""), limite=40),
                "data_fato": ev.get("data_fato"),
                "empresa": sanitizar_conhecimento(str(ev.get("empresa") or ""), limite=80),
                "cargo": sanitizar_conhecimento(str(ev.get("cargo") or ""), limite=100),
            })
        return {
            "operacao": "resumo_carreiras",
            "disponivel": True,
            "somente_leitura": True,
            "divisao_vigente": _DIVISAO_VIGENTE,
            "total_candidaturas": int(dados.get("total_candidaturas") or 0),
            "por_situacao": dados.get("por_situacao") or [],
            "por_etapa": dados.get("por_etapa") or [],
            "recentes": recentes,
            "eventos_recentes": eventos,
        }

    def entrevistas_carreiras(self) -> dict:
        dados = self._executar_sql_carreiras(_SQL_ENTREVISTAS_CARREIRAS)
        if not isinstance(dados, dict):
            return {
                "operacao": "entrevistas_carreiras",
                "disponivel": False,
                "somente_leitura": True,
                "divisao_vigente": _DIVISAO_VIGENTE,
                "entrevistas": [],
                "lembretes": [],
            }
        entrevistas = []
        for item in (dados.get("entrevistas") or [])[:15]:
            if not isinstance(item, dict):
                continue
            entrevistas.append({
                "titulo": sanitizar_conhecimento(str(item.get("titulo") or ""), limite=120),
                "inicio": item.get("inicio"),
                "fim": item.get("fim"),
                "situacao": sanitizar_conhecimento(str(item.get("situacao") or ""), limite=40),
                "empresa": sanitizar_conhecimento(str(item.get("empresa") or ""), limite=80),
                "cargo": sanitizar_conhecimento(str(item.get("cargo") or ""), limite=100),
            })
        lembretes = []
        for item in (dados.get("lembretes") or [])[:10]:
            if not isinstance(item, dict):
                continue
            lembretes.append({
                "instante": item.get("instante"),
                "antecedencia_minutos": item.get("antecedencia_minutos"),
                "situacao": sanitizar_conhecimento(str(item.get("situacao") or ""), limite=40),
                "titulo": sanitizar_conhecimento(str(item.get("titulo") or ""), limite=120),
            })
        return {
            "operacao": "entrevistas_carreiras",
            "disponivel": True,
            "somente_leitura": True,
            "divisao_vigente": _DIVISAO_VIGENTE,
            "entrevistas": entrevistas,
            "lembretes": lembretes,
        }
