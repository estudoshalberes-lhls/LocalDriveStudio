import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import initSqlJs, { type Database } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import {
  ChevronLeft,
  ChevronRight,
  Database as DatabaseIcon,
  Download,
  Loader2,
  Play,
  Table2,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../../services/fileSystem';
import { formatBytes } from '../../utils/fileHelpers';
import type { BaseEditorProps, EditorHandle } from './types';

interface SqliteTableInfo {
  name: string;
  type: 'table' | 'view';
  rowCount: number;
  sql: string;
}

const PAGE_SIZE = 100;

export const SqliteViewer = forwardRef<EditorHandle, BaseEditorProps>(
  function SqliteViewer({ entry, onDirtyChange, onError }, ref) {
    const dbRef = useRef<Database | null>(null);
    const [loading, setLoading] = useState(true);
    const [tables, setTables] = useState<SqliteTableInfo[]>([]);
    const [selectedTable, setSelectedTable] = useState<string>('');
    const [columns, setColumns] = useState<string[]>([]);
    const [rows, setRows] = useState<unknown[][]>([]);
    const [page, setPage] = useState(0);
    const [customSql, setCustomSql] = useState('');
    const [sqlError, setSqlError] = useState<string | null>(null);
    const [queryMode, setQueryMode] = useState(false);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          return '';
        },
      }),
      []
    );

    const loadTableRows = useCallback(
      (db: Database, tableName: string, pageIdx: number) => {
        setSqlError(null);
        setQueryMode(false);
        try {
          const safeName = tableName.replace(/"/g, '""');
          const offset = pageIdx * PAGE_SIZE;
          const res = db.exec(
            `SELECT * FROM "${safeName}" LIMIT ${PAGE_SIZE} OFFSET ${offset};`
          );
          if (res.length > 0) {
            setColumns(res[0].columns);
            setRows(res[0].values);
          } else {
            const pragmaRes = db.exec(`PRAGMA table_info("${safeName}");`);
            const colNames =
              pragmaRes[0]?.values.map((r) => String(r[1] ?? '')) ?? [];
            setColumns(colNames);
            setRows([]);
          }
        } catch (err) {
          setSqlError(
            err instanceof Error ? err.message : 'Falha ao consultar tabela.'
          );
        }
      },
      []
    );

    useEffect(() => {
      let cancelled = false;
      async function loadDatabase() {
        setLoading(true);
        onDirtyChange(false);
        try {
          const [SQL, buffer] = await Promise.all([
            initSqlJs({ locateFile: () => sqlWasmUrl }),
            readEntryAsArrayBuffer(entry),
          ]);
          if (cancelled) return;

          const db = new SQL.Database(new Uint8Array(buffer));
          dbRef.current = db;

          const schemaRes = db.exec(
            `SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name;`
          );
          const list: SqliteTableInfo[] = [];
          if (schemaRes.length > 0) {
            for (const row of schemaRes[0].values) {
              const name = String(row[0] ?? '');
              const type = row[1] === 'view' ? 'view' : 'table';
              const sql = String(row[2] ?? '');
              let rowCount = 0;
              try {
                const countRes = db.exec(
                  `SELECT COUNT(*) FROM "${name.replace(/"/g, '""')}";`
                );
                rowCount = Number(countRes[0]?.values[0]?.[0] ?? 0);
              } catch {
                rowCount = 0;
              }
              list.push({ name, type, rowCount, sql });
            }
          }
          setTables(list);
          if (list.length > 0) {
            setSelectedTable(list[0].name);
            setCustomSql(`SELECT * FROM "${list[0].name}" LIMIT 100;`);
            loadTableRows(db, list[0].name, 0);
          }
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Não foi possível abrir o banco SQLite: ${err.message}`
                : 'Arquivo SQLite inválido ou corrompido.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadDatabase();
      return () => {
        cancelled = true;
        dbRef.current?.close();
        dbRef.current = null;
      };
    }, [entry, loadTableRows, onDirtyChange, onError]);

    const selectedMeta = useMemo(
      () => tables.find((t) => t.name === selectedTable) ?? null,
      [tables, selectedTable]
    );

    const handleSelectTable = (name: string) => {
      if (!dbRef.current) return;
      setSelectedTable(name);
      setPage(0);
      setCustomSql(`SELECT * FROM "${name}" LIMIT 100;`);
      loadTableRows(dbRef.current, name, 0);
    };

    const handleChangePage = (nextPage: number) => {
      if (!dbRef.current || !selectedTable) return;
      setPage(nextPage);
      loadTableRows(dbRef.current, selectedTable, nextPage);
    };

    const handleRunQuery = () => {
      const db = dbRef.current;
      if (!db || !customSql.trim()) return;
      const trimmed = customSql.trim();
      if (!/^(select|pragma|explain|with)\b/i.test(trimmed)) {
        setSqlError('Por segurança, o leitor executa apenas consultas de leitura (SELECT / PRAGMA / WITH).');
        return;
      }
      setSqlError(null);
      setQueryMode(true);
      try {
        const res = db.exec(trimmed);
        if (res.length > 0) {
          setColumns(res[0].columns);
          setRows(res[0].values.slice(0, 500));
        } else {
          setColumns([]);
          setRows([]);
        }
      } catch (err) {
        setSqlError(err instanceof Error ? err.message : 'Erro SQL.');
      }
    };

    const handleExportCsv = () => {
      if (columns.length === 0) return;
      const escapeCell = (v: unknown) => {
        const s = v === null || v === undefined ? '' : String(v);
        return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = [
        columns.map(escapeCell).join(';'),
        ...rows.map((r) => r.map(escapeCell).join(';')),
      ].join('\r\n');
      downloadBlobAsFile(
        new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }),
        `${selectedTable || 'consulta'}.csv`
      );
    };

    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-2 text-slate-500 dark:text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <span className="text-sm">Carregando banco SQLite local...</span>
        </div>
      );
    }

    const totalPages = selectedMeta
      ? Math.max(1, Math.ceil(selectedMeta.rowCount / PAGE_SIZE))
      : 1;

    return (
      <div className="flex h-full bg-slate-50 dark:bg-slate-950 overflow-hidden">
        {/* Tables sidebar */}
        <aside className="w-60 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
          <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <DatabaseIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Tabelas ({tables.length})</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {formatBytes(entry.size)} · somente leitura
            </p>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {tables.length === 0 ? (
              <p className="text-xs text-slate-500 p-2">
                Nenhuma tabela encontrada.
              </p>
            ) : (
              tables.map((t) => {
                const active = t.name === selectedTable;
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => handleSelectTable(t.name)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs text-left transition-colors ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Table2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <span className="truncate">{t.name}</span>
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      {t.rowCount}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Main SQL + Grid area */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* SQL Query Bar */}
          <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
            <input
              type="text"
              value={customSql}
              onChange={(e) => setCustomSql(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRunQuery();
              }}
              placeholder='SELECT * FROM "tabela" LIMIT 100;'
              className="flex-1 px-3 py-1.5 text-xs font-mono rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            <button
              type="button"
              onClick={handleRunQuery}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Play className="w-3.5 h-3.5" />
              Executar SQL
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={columns.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>

          {sqlError && (
            <div className="px-4 py-2 text-xs bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-b border-red-200 dark:border-red-900/50">
              {sqlError}
            </div>
          )}

          {/* Data table */}
          <div className="flex-1 overflow-auto">
            {columns.length === 0 ? (
              <div className="flex items-center justify-center h-full text-xs text-slate-500">
                Nenhum dado retornado.
              </div>
            ) : (
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    {columns.map((col, idx) => (
                      <th
                        key={`${col}-${idx}`}
                        className="px-3 py-2 text-left font-semibold text-slate-700 dark:text-slate-200 border-r border-slate-200 dark:border-slate-700 whitespace-nowrap"
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      className="border-b border-slate-200/70 dark:border-slate-800 hover:bg-blue-50/40 dark:hover:bg-slate-800/50"
                    >
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="px-3 py-1.5 border-r border-slate-200/60 dark:border-slate-800 font-mono text-[11px] text-slate-800 dark:text-slate-200 max-w-xs truncate"
                          title={cell === null ? 'NULL' : String(cell)}
                        >
                          {cell === null ? (
                            <span className="italic text-slate-400">NULL</span>
                          ) : cell instanceof Uint8Array ? (
                            <span className="text-slate-400">
                              [BLOB {cell.byteLength} B]
                            </span>
                          ) : (
                            String(cell)
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination footer */}
          {!queryMode && selectedMeta && (
            <div className="flex items-center justify-between px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 shrink-0">
              <span className="tabular-nums">
                {selectedMeta.name} · {selectedMeta.rowCount} registro(s)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => handleChangePage(page - 1)}
                  className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Página anterior"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="tabular-nums">
                  Página {page + 1} de {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page + 1 >= totalPages}
                  onClick={() => handleChangePage(page + 1)}
                  className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Próxima página"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);
