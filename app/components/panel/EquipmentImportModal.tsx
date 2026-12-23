"use client";

import { useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { parseEquipmentWorkbook, type ImportIssue, type ParsedEquipmentImport } from "@/lib/equipmentImport";

type Props = { owners: { _id: string; name: string }[]; onClose: () => void };
type Result = { created: number; issues: ImportIssue[]; warnings: ImportIssue[]; stopped?: string };

export default function EquipmentImportModal({ owners, onClose }: Props) {
    const queryClient = useQueryClient();
    const [ownerId, setOwnerId] = useState("");
    const [parsed, setParsed] = useState<ParsedEquipmentImport | null>(null);
    const [fileName, setFileName] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [result, setResult] = useState<Result | null>(null);
    const [progress, setProgress] = useState(0);

    const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        setParsed(null); setResult(null); setError(""); setFileName(file?.name ?? "");
        if (!file) return;
        if (!/\.xlsx$/i.test(file.name) || file.size > 15 * 1024 * 1024) {
            setError("Selecciona un archivo XLSX de hasta 15 MB.");
            return;
        }
        setBusy(true);
        try {
            setParsed(parseEquipmentWorkbook(await file.arrayBuffer()));
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo leer el archivo.");
        } finally { setBusy(false); }
    };

    const runImport = async () => {
        if (!parsed || !ownerId || !parsed.rows.length) return;
        setBusy(true); setError(""); setProgress(0);
        const summary: Result = { created: 0, issues: [...parsed.issues], warnings: [...parsed.warnings] };
        try {
            for (let offset = 0; offset < parsed.rows.length; offset += 25) {
                const batch = parsed.rows.slice(offset, offset + 25);
                const response = await fetch("/api/equipment/import", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ storageOwnerId: ownerId, rows: batch }),
                });
                const data = await response.json() as { error?: string; results?: { sheet: number; row: number; action?: string; message?: string }[] };
                if (!response.ok) throw new Error(data.error || "No se pudo procesar el lote.");
                if (!data.results || data.results.length !== batch.length) throw new Error("Respuesta incompleta del servidor.");
                for (const item of data.results) {
                    if (item.action === "creado") summary.created++;
                    else summary.issues.push({ sheet: item.sheet, row: item.row, message: item.message || "Respuesta inválida para la fila." });
                }
                setProgress(offset + batch.length);
            }
        } catch (err) {
            summary.stopped = `${err instanceof Error ? err.message : "Error de conexión."} La importación se detuvo; el último lote podría haberse guardado.`;
        } finally {
            try {
                await queryClient.invalidateQueries({ queryKey: ["equipment"] });
            } catch {
                summary.stopped = `${summary.stopped ?? ""} No se pudo actualizar el listado; recarga la página.`;
            }
            setResult(summary);
            setParsed(null);
            setBusy(false);
        }
    };

    const issues = result?.issues ?? parsed?.issues ?? [];
    const warnings = result?.warnings ?? parsed?.warnings ?? [];
    return <div className="control-panel-modal-backdrop">
        <section className="control-panel-modal" role="dialog" aria-modal="true" aria-labelledby="equipment-import-title">
            <div className="control-panel-modal-content">
                <div className="control-panel-modal-heading">
                    <h2 id="equipment-import-title" className="text-xl">Importar equipos XLSX</h2>
                    <button type="button" className="control-panel-secondary-button" disabled={busy} onClick={onClose}>Cerrar</button>
                </div>
                <p className="my-3">Se utilizarán solo las tres primeras hojas: NexxusIngeniería, JPElectric y bodega. Las series repetidas se omiten; los equipos sin serie se crean por separado.</p>
                <p className="mb-3 text-amber-300">Si vuelves a importar el archivo, los equipos sin serie se crearán nuevamente.</p>
                <label className="mb-3 block">Empresa dueña de los equipos de bodega *
                    <select className="w-full rounded bg-slate-800 p-2 text-white" value={ownerId} disabled={busy} onChange={(event) => setOwnerId(event.target.value)}>
                        <option value="">Selecciona una empresa</option>
                        {owners.map((owner) => <option key={owner._id} value={owner._id}>{owner.name}</option>)}
                    </select>
                </label>
                <label className="mb-3 block">Archivo XLSX
                    <input className="block w-full" type="file" accept=".xlsx" disabled={busy} onChange={(event) => void readFile(event)} />
                </label>
                {fileName && <p>{fileName}</p>}
                {parsed && <p>{parsed.rows.length} filas listas; {parsed.issues.length} no importables durante la lectura.</p>}
                {busy && <p role="status">{parsed ? `Procesadas ${progress} de ${parsed.rows.length} filas...` : "Leyendo archivo..."}</p>}
                {result && <div role="status">
                    <p>Creados: {result.created} · No importados: {result.issues.length}</p>
                    {result.stopped && <p className="text-amber-300">{result.stopped}</p>}
                </div>}
                {error && <p role="alert" className="text-red-300">{error}</p>}
                {issues.length > 0 && <div className="my-3">
                    <h3>Filas no importadas</h3>
                    <ul>{issues.map((issue, index) => <li key={`${issue.sheet}-${issue.row}-${index}`}>Hoja {issue.sheet}, fila {issue.row}: {issue.message}</li>)}</ul>
                </div>}
                {warnings.length > 0 && <div className="my-3">
                    <h3>Valores ajustados</h3>
                    <ul>{warnings.map((warning, index) => <li key={`${warning.sheet}-${warning.row}-${index}`}>Hoja {warning.sheet}, fila {warning.row}: {warning.message}</li>)}</ul>
                </div>}
                <div className="mt-4">
                    <button type="button" className="control-panel-primary-button" disabled={busy || !ownerId || !parsed?.rows.length} onClick={() => void runImport()}>Importar</button>
                </div>
            </div>
        </section>
    </div>;
}
