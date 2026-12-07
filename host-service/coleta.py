"""Telemetria Linux somente leitura, sem argv de processos ou ambiente Docker.

Executor injetável: ``executor(argv: tuple[str, ...], timeout=float)`` retorna
CompletedProcess ou texto. Comandos têm opções fixas; nomes Docker descobertos
são validados e limitados. Nunca usa shell. Ausência de leitura produz None.
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time


LIMITE_SAIDA = 1024 * 1024
NOME_CONTAINER = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\Z")
MONTAGENS = ("/", "/mnt/apps", "/mnt/dados")
CONSULTA_PARTICOES = ("lsblk", "--json", "--bytes", "--output", "NAME,TYPE,SIZE,FSTYPE,MOUNTPOINT")
CONSULTA_DIRETORIOS = ("du", "-x", "-B1", "--max-depth=1", "--", "/mnt/apps/config")
DIRETORIOS_PUBLICAVEIS = frozenset({"homeassistant", "n8n", "jellyfin", "portainer", "whisper",
                                  "piper", "luna", "local_engine", "kokoro", "kokoro-aurora"})
SERVICOS_SISTEMA = ("ssh.service", "docker.service", "tailscaled.service")
SERVICOS_USUARIO = ("aurora-ponte-voz.service", "jbl-keepalive.timer", "jbl-keepalive.service")
FORMATO_INSPECAO = (
    '{"nome":{{json .Name}},"estado":{{json .State.Status}},'
    '"saude":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},'
    '"imagem":{{json .Config.Image}},"reinicios":{{.RestartCount}},'
    '"portas":{{json .NetworkSettings.Ports}}}'
)


def executar_comando(argv, *, timeout=3):
    """Limita tempo e saída sem capturar stderr nem herdar segredos do broker."""
    if not isinstance(argv, (tuple, list)) or not argv or not 0 < timeout <= 10:
        raise ValueError("Comando inválido")
    ambiente = {"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C", "LC_ALL": "C"}
    if hasattr(os, "getuid"):
        ambiente["XDG_RUNTIME_DIR"] = f"/run/user/{os.getuid()}"
    processo = subprocess.Popen(
        argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, shell=False, env=ambiente,
    )
    partes = []
    excedeu = threading.Event()

    def ler():
        tamanho = 0
        try:
            while bloco := processo.stdout.read(65536):
                tamanho += len(bloco)
                if tamanho > LIMITE_SAIDA:
                    excedeu.set()
                    processo.kill()
                    break
                partes.append(bloco)
        except (OSError, ValueError):
            excedeu.set()

    leitura = threading.Thread(target=ler, daemon=True)
    leitura.start()
    try:
        processo.wait(timeout=timeout)
        leitura.join(timeout=0.2)
        if leitura.is_alive() or excedeu.is_set():
            raise ValueError("Saída indisponível")
        return subprocess.CompletedProcess(argv, processo.returncode,
                                           b"".join(partes).decode("utf-8", "replace"))
    finally:
        if processo.poll() is None:
            processo.kill()
        processo.wait(timeout=1)
        processo.stdout.close()
        leitura.join(timeout=0.2)


def texto_comando(executor, argv, prazo):
    resultado = executor(tuple(argv), timeout=prazo)
    if isinstance(resultado, str):
        texto = resultado
    else:
        if resultado.returncode != 0:
            raise ValueError("Consulta indisponível")
        texto = resultado.stdout
    if not isinstance(texto, str) or len(texto.encode("utf-8")) > LIMITE_SAIDA:
        raise ValueError("Resposta inválida")
    return texto


def numero(valor):
    try:
        resultado = float(valor)
        return resultado if math.isfinite(resultado) else None
    except (TypeError, ValueError):
        return None


def percentual(usado, total):
    return round(100 * usado / total, 2) if total and usado is not None else None


def bytes_medida(texto):
    partes = re.fullmatch(r"\s*([\d.]+)\s*(B|kB|KB|MB|GB|TB|KiB|MiB|GiB|TiB)\s*", texto)
    if not partes:
        return None
    unidade = partes[2]
    potencia = {"B": 0, "kB": 1, "KB": 1, "KiB": 1, "MB": 2, "MiB": 2,
                "GB": 3, "GiB": 3, "TB": 4, "TiB": 4}[unidade]
    valor = numero(partes[1])
    return int(valor * (1024 if "i" in unidade else 1000) ** potencia) if valor is not None else None


class ColetorHost:
    """Taxas de rede/disco em bytes/s; CPU Docker pode exceder 100% em vários núcleos."""

    def __init__(self, executor=None, *, raiz_proc="/proc", raiz_sys="/sys",
                 relogio=time.time, monotono=time.monotonic, uso_disco=shutil.disk_usage):
        self.executor = executor or executar_comando
        self.proc, self.sys = Path(raiz_proc), Path(raiz_sys)
        self.relogio, self.monotono, self.uso_disco = relogio, monotono, uso_disco
        self._anterior = None
        self._trava = threading.Lock()
        self._trava_armazenamento = threading.Lock()
        self._cache_armazenamento = None

    def _ler(self, caminho):
        try:
            with caminho.open(encoding="utf-8", errors="replace") as arquivo:
                return arquivo.read(262144)
        except OSError:
            return ""

    def _comando(self, argv, fim, *, limite=2):
        restante = fim - self.monotono()
        if restante <= 0:
            return ""
        try:
            return texto_comando(self.executor, argv, min(limite, restante))
        except (OSError, ValueError, subprocess.SubprocessError):
            return ""

    def coletar(self):
        """Snapshot serializado; primeira amostra e contadores reiniciados não têm taxa."""
        with self._trava:
            agora, instante = self.relogio(), self.monotono()
            fim = instante + 8
            anterior = self._anterior or {}
            intervalo = instante - anterior.get("instante", instante)
            cpus = {}
            for linha in self._ler(self.proc / "stat").splitlines():
                campos = linha.split()
                if campos and re.fullmatch(r"cpu\d*", campos[0]):
                    try:
                        valores = [int(v) for v in campos[1:9]]
                        if len(valores) >= 4:
                            cpus[campos[0]] = (sum(valores), valores[3] + (valores[4] if len(valores) > 4 else 0))
                    except ValueError:
                        pass

            def uso_cpu(nome):
                atual, passado = cpus.get(nome), anterior.get("cpus", {}).get(nome)
                if not atual or not passado:
                    return None
                total, ocioso = atual[0] - passado[0], atual[1] - passado[1]
                if total <= 0 or not 0 <= ocioso <= total:
                    return None
                return round(100 * (total - ocioso) / total, 2)

            memoria = {}
            for linha in self._ler(self.proc / "meminfo").splitlines():
                campos = linha.split()
                if len(campos) >= 2 and campos[1].isdigit():
                    memoria[campos[0].rstrip(":")] = int(campos[1]) * 1024
            total, disponivel = memoria.get("MemTotal"), memoria.get("MemAvailable")
            usada = total - disponivel if total is not None and disponivel is not None and 0 <= disponivel <= total else None
            swap_total, swap_livre = memoria.get("SwapTotal"), memoria.get("SwapFree")
            swap_usada = swap_total - swap_livre if swap_total is not None and swap_livre is not None and 0 <= swap_livre <= swap_total else None
            frequencias = [numero(l.split(":", 1)[1].strip()) for l in
                           self._ler(self.proc / "cpuinfo").splitlines() if l.startswith("cpu MHz") and ":" in l]
            frequencias = [v for v in frequencias if v is not None]
            temperaturas = []
            for zona in sorted((self.sys / "class/thermal").glob("thermal_zone*"))[:32]:
                if self._ler(zona / "type").strip() in {"x86_pkg_temp", "cpu-thermal", "cpu_thermal"}:
                    valor = numero(self._ler(zona / "temp").strip())
                    if valor is not None:
                        temperaturas.append(valor / 1000)
            cargas = [numero(v) for v in self._ler(self.proc / "loadavg").split()[:3]]
            uptime = self._ler(self.proc / "uptime").split()
            rede, contadores_rede = self._rede(anterior, intervalo)
            io, contadores_io = self._io(anterior, intervalo)
            discos = []
            for montagem in MONTAGENS:
                try:
                    uso = self.uso_disco(montagem)
                    discos.append({"montagem": montagem, "total_bytes": uso.total,
                                   "usado_bytes": uso.used, "uso_pct": percentual(uso.used, uso.total)})
                except OSError:
                    discos.append({"montagem": montagem, "total_bytes": None, "usado_bytes": None, "uso_pct": None})
            resultado = {
                "coletado_em": agora, "cpu_pct": uso_cpu("cpu"),
                "cpu_nucleos": [uso_cpu(n) for n in sorted((n for n in cpus if n != "cpu"), key=lambda n: int(n[3:]))[:256]],
                "cpu_mhz": round(sum(frequencias) / len(frequencias), 2) if frequencias else None,
                "temp_cpu_c": max(temperaturas) if temperaturas else None,
                "ram_pct": percentual(usada, total), "ram_total_bytes": total, "ram_usada_bytes": usada,
                "swap_pct": 0.0 if swap_total == 0 else percentual(swap_usada, swap_total),
                "uptime_s": numero(uptime[0]) if uptime else None,
                "carga": cargas if len(cargas) == 3 else [None, None, None],
                "gpu": self._gpu(fim), "discos": discos, "io_discos": io, "rede": rede,
                "gateway": self._gateway(), "tailscale": self._tailscale(fim), "containers": self._containers(fim),
                "servicos": self._servicos(fim), "processos": self._processos(),
                "sensores": {"smart": "indisponivel", "temperatura_cpu": "disponivel" if temperaturas else "indisponivel"},
            }
            self._anterior = {"instante": instante, "cpus": cpus, "rede": contadores_rede, "io": contadores_io}
            return resultado

    @staticmethod
    def _taxa(atual, passado, intervalo):
        return round((atual - passado) / intervalo, 2) if passado is not None and intervalo > 0 and atual >= passado else None

    def _rede(self, anterior, intervalo):
        registros, contadores = [], {}
        for linha in self._ler(self.proc / "net/dev").splitlines():
            if ":" not in linha:
                continue
            nome, dados = linha.split(":", 1)
            nome, campos = nome.strip(), dados.split()
            if not re.fullmatch(r"[\w.-]{1,32}", nome) or len(campos) < 16:
                continue
            try:
                rx, tx = int(campos[0]), int(campos[8])
            except ValueError:
                continue
            passado = anterior.get("rede", {}).get(nome, (None, None))
            contadores[nome] = (rx, tx)
            registros.append({"interface": nome, "recebido_bytes": rx, "enviado_bytes": tx,
                              "rx_bps": self._taxa(rx, passado[0], intervalo),
                              "tx_bps": self._taxa(tx, passado[1], intervalo)})
            if len(registros) >= 24:
                break
        return registros, contadores

    def _io(self, anterior, intervalo):
        registros, contadores = [], {}
        for linha in self._ler(self.proc / "diskstats").splitlines():
            campos = linha.split()
            if len(campos) < 14 or campos[2].startswith(("loop", "ram")):
                continue
            nome = campos[2]
            if not re.fullmatch(r"[a-zA-Z0-9_.-]{1,64}", nome):
                continue
            try:
                leitura, escrita = int(campos[5]) * 512, int(campos[9]) * 512
            except ValueError:
                continue
            passado = anterior.get("io", {}).get(nome, (None, None))
            contadores[nome] = (leitura, escrita)
            registros.append({"dispositivo": nome, "lido_bytes": leitura, "escrito_bytes": escrita,
                              "leitura_bps": self._taxa(leitura, passado[0], intervalo),
                              "escrita_bps": self._taxa(escrita, passado[1], intervalo)})
            if len(registros) >= 64:
                break
        return registros, contadores

    def _gateway(self):
        for linha in self._ler(self.proc / "net/route").splitlines()[1:]:
            campos = linha.split()
            try:
                if len(campos) >= 4 and campos[1] == "00000000" and int(campos[3], 16) & 2:
                    return ".".join(str(v) for v in int(campos[2], 16).to_bytes(4, "little"))
            except (ValueError, OverflowError):
                pass
        return None

    def _gpu(self, fim):
        texto = self._comando(("nvidia-smi", "--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu",
                               "--format=csv,noheader,nounits"), fim)
        for linha in texto.splitlines()[:1]:
            campos = [v.strip() for v in linha.split(",")]
            if len(campos) == 5:
                return dict(zip(("nome", "vram_total_mib", "vram_usada_mib", "uso_pct", "temp_c"),
                                [campos[0][:128], *[numero(v) for v in campos[1:]]]))
        return None

    def _tailscale(self, fim):
        resultado = {"estado": None, "online": None}
        try:
            dados = json.loads(self._comando(("tailscale", "status", "--json"), fim))
            if type(dados) is not dict:
                return resultado
            estado = dados.get("BackendState")
            if estado in ("NoState", "NeedsLogin", "NeedsMachineAuth", "Stopped", "Starting", "Running"):
                resultado["estado"] = estado
            proprio = dados.get("Self")
            online = proprio.get("Online") if type(proprio) is dict else None
            if type(online) is bool:
                resultado["online"] = online
        except (ValueError, TypeError):
            pass
        return resultado

    def armazenamento(self):
        """Inventário sem UUID/serial/label; du só metadados, cache local de seis horas.

        Não faz parte de coletar(). O main pode persistir este resultado no ciclo
        de seis horas. Cada comando tem prazo de dois segundos; falha é explícita.
        Caminhos não enumerados e nomes personalizados de volumes são omitidos.
        """
        with self._trava_armazenamento:
            instante = self.monotono()
            if self._cache_armazenamento is not None:
                verificado, anterior = self._cache_armazenamento
                if 0 <= instante - verificado < 21600:
                    return json.loads(json.dumps(anterior))
            texto_particoes = self._comando(CONSULTA_PARTICOES, self.monotono() + 2)
            particoes, disponivel_particoes = [], False
            try:
                dados = json.loads(texto_particoes)
                blocos = dados.get("blockdevices") if type(dados) is dict else None
                if type(blocos) is list:
                    disponivel_particoes = True
                    fila = [(b, None) for b in blocos[:128]]
                    while fila and len(particoes) < 128:
                        bloco, pai = fila.pop(0)
                        if type(bloco) is not dict:
                            continue
                        nome = bloco.get("name")
                        nome = nome if type(nome) is str and re.fullmatch(
                            r"(?:sd[a-z]+\d*|vd[a-z]+\d*|xvd[a-z]+\d*|nvme\d+n\d+(?:p\d+)?|mmcblk\d+(?:p\d+)?|dm-\d+|md\d+|loop\d+|sr\d+)", nome) else None
                        tipo = bloco.get("type")
                        tipo = tipo if tipo in ("disk", "part", "lvm", "crypt", "loop", "rom", "raid0", "raid1", "raid5", "raid6", "raid10", "md") else None
                        tamanho = bloco.get("size")
                        if type(tamanho) is str and tamanho.isascii() and tamanho.isdigit() and len(tamanho) < 22:
                            tamanho = int(tamanho)
                        tamanho = tamanho if type(tamanho) is int and 0 <= tamanho <= 2**64 else None
                        sistema = bloco.get("fstype")
                        sistema = sistema if sistema in ("ext2", "ext3", "ext4", "xfs", "btrfs", "vfat", "ntfs", "swap", "zfs_member", "crypto_LUKS", "LVM2_member", "squashfs") else None
                        montagem = bloco.get("mountpoint")
                        montagem = montagem if montagem in (*MONTAGENS, "/boot", "/boot/efi") else None
                        particoes.append({"nome": nome, "pai": pai, "tipo": tipo, "tamanho_bytes": tamanho,
                                          "sistema_arquivos": sistema, "montagem": montagem})
                        filhos = bloco.get("children")
                        if type(filhos) is list:
                            fila.extend((filho, nome) for filho in filhos[:max(0, 128 - len(fila) - len(particoes))])
            except (ValueError, TypeError):
                pass
            texto_diretorios = self._comando(CONSULTA_DIRETORIOS, self.monotono() + 2)
            diretorios = []
            for linha in texto_diretorios.splitlines()[:512]:
                campos = linha.split("\t")
                if len(campos) != 2 or not re.fullmatch(r"[0-9]{1,21}", campos[0]):
                    continue
                caminho = campos[1]
                nome = caminho.removeprefix("/mnt/apps/config/")
                if caminho != "/mnt/apps/config" and (nome not in DIRETORIOS_PUBLICAVEIS or caminho != "/mnt/apps/config/" + nome):
                    continue
                diretorios.append({"caminho": caminho, "tamanho_bytes": int(campos[0])})
            resultado = {"coletado_em": self.relogio(), "particoes_disponiveis": disponivel_particoes,
                         "particoes": particoes, "diretorios_disponiveis": bool(diretorios),
                         "diretorios": sorted(diretorios, key=lambda d: d["tamanho_bytes"], reverse=True)[:20],
                         "escopo_diretorios": "somente_diretorios_enumerados", "smart": "indisponivel"}
            self._cache_armazenamento = (instante, resultado)
            return json.loads(json.dumps(resultado))

    def _containers(self, fim):
        nomes = list(dict.fromkeys(n for n in self._comando(
            ("docker", "container", "ls", "--all", "--format", "{{.Names}}"), fim).splitlines()
                                  if NOME_CONTAINER.fullmatch(n)))[:64]
        if not nomes:
            return []
        inspecoes = self._comando(("docker", "container", "inspect", "--format", FORMATO_INSPECAO, *nomes), fim)
        # stats aguarda a janela de amostragem do Docker; 2s interrompia a saída
        # real neste host. Preserva o orçamento total de 8s e limita só stats a 3s.
        estatisticas = self._comando(("docker", "stats", "--no-stream", "--format", "{{json .}}", *nomes), fim, limite=3)
        stats = {}
        for linha in estatisticas.splitlines()[:64]:
            try:
                valor = json.loads(linha)
                stats[valor["Name"]] = valor
            except (ValueError, KeyError, TypeError):
                continue
        resultado = []
        for linha in inspecoes.splitlines()[:64]:
            try:
                item = json.loads(linha)
                nome = item["nome"].lstrip("/")
                if nome not in nomes:
                    continue
                atual = stats.get(nome, {})
                memoria = atual.get("MemUsage", "").split("/")
                portas = item.get("portas")
                resultado.append({"nome": nome, "estado": item.get("estado"), "saude": item.get("saude"),
                                  "imagem": item.get("imagem"), "reinicios": item.get("reinicios"),
                                  "portas": portas if isinstance(portas, dict) else None,
                                  "cpu_pct": numero(str(atual.get("CPUPerc", "")).rstrip("%")),
                                  "memoria_bytes": bytes_medida(memoria[0]) if len(memoria) == 2 else None,
                                  "memoria_limite_bytes": bytes_medida(memoria[1]) if len(memoria) == 2 else None})
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
        return resultado

    def _servicos(self, fim):
        resultado = []
        for escopo, nomes in (("sistema", SERVICOS_SISTEMA), ("usuario", SERVICOS_USUARIO)):
            argv = ("systemctl", *(("--user",) if escopo == "usuario" else ()), "show", "--no-pager",
                    "--property=Id,ActiveState,SubState,NRestarts,Requires,After", *nomes)
            texto = self._comando(argv, fim)
            for bloco in texto.strip().split("\n\n"):
                dados = dict(l.split("=", 1) for l in bloco.splitlines() if "=" in l)
                if dados.get("Id") not in nomes:
                    continue
                resultado.append({"nome": dados["Id"], "escopo": escopo, "estado": dados.get("ActiveState"),
                                  "subestado": dados.get("SubState"), "reinicios": numero(dados.get("NRestarts")),
                                  "dependencias": sorted(set((dados.get("Requires", "") + " " + dados.get("After", "")).split()))[:64]})
        return resultado

    def _processos(self):
        resultado = []
        for pasta in sorted(self.proc.glob("[0-9]*"), key=lambda p: int(p.name) if p.name.isdigit() else 0)[:4096]:
            if not pasta.name.isdigit():
                continue
            campos = {}
            for linha in self._ler(pasta / "status").splitlines():
                if linha.startswith(("Name:", "VmRSS:")):
                    chave, valor = linha.split(":", 1)
                    campos[chave] = valor.strip()
            if "Name" not in campos:
                continue
            memoria = campos.get("VmRSS", "").split()
            resultado.append({"pid": int(pasta.name), "nome": campos["Name"][:64],
                              "memoria_kib": int(memoria[0]) if memoria and memoria[0].isdigit() else None})
        return sorted(resultado, key=lambda p: p["memoria_kib"] or 0, reverse=True)[:20]

    def atualizacoes(self):
        """Consulta só o cache APT; não roda update, não instala nem abre rede."""
        texto = self._comando(("apt", "list", "--upgradable"), self.monotono() + 3)
        pacotes = []
        for linha in texto.splitlines():
            if "/" in linha and re.fullmatch(r"[a-z0-9][a-z0-9+.-]*(?::[a-z0-9-]+)?", linha.split("/", 1)[0]):
                pacotes.append(linha.split("/", 1)[0])
        return {"disponivel": bool(texto.strip()), "fonte": "cache_local_apt",
                "consultado_em": self.relogio(), "pacotes": pacotes[:256]}
