"""Reserva durável de despachos; falha fechada em perda da auditoria."""

import json
from contextlib import closing
from pathlib import Path
import sqlite3
import time


class AuditoriaExecucao:
    def __init__(self, diretorio):
        self.caminho = Path(diretorio) / 'execucoes.sqlite'

    def __call__(self, registro):
        if self.caminho.is_symlink():
            raise ValueError('Banco inválido')
        with closing(sqlite3.connect(self.caminho, timeout=2)) as banco, banco:
            banco.execute('CREATE TABLE IF NOT EXISTS execucoes (id TEXT PRIMARY KEY, estado TEXT NOT NULL, instante REAL NOT NULL, dados TEXT NOT NULL)')
            if registro['estado'] == 'despacho_reservado':
                if banco.execute('SELECT COUNT(*) FROM execucoes').fetchone()[0] >= 10000:
                    return False
                try:
                    banco.execute('INSERT INTO execucoes VALUES (?,?,?,?)',
                        (registro['operacao_id'], registro['estado'], time.time(), json.dumps(registro)))
                except sqlite3.IntegrityError:
                    return False
            else:
                cursor = banco.execute('UPDATE execucoes SET estado=?,dados=? WHERE id=?',
                    (registro['estado'], json.dumps(registro), registro['operacao_id']))
                if cursor.rowcount != 1:
                    return False
        self.caminho.chmod(0o600)
        return True

    def agendamento_energia(self, alvo):
        """Recupera propriedade do último despacho, inclusive após reinício do broker."""
        if not self.caminho.exists():
            return None
        if self.caminho.is_symlink():
            raise ValueError('Banco inválido')
        with closing(sqlite3.connect(self.caminho, timeout=2)) as banco:
            registros = banco.execute('SELECT dados FROM execucoes ORDER BY instante DESC, rowid DESC LIMIT 10000')
            for (dados,) in registros:
                registro = json.loads(dados)
                if registro.get('tipo') == 'energia' and registro.get('alvo') == alvo:
                    return registro if registro.get('estado') != 'cancelado' else None
        return None
