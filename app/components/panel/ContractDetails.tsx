"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ContractType } from "@/lib/types";
import Autocomplete from "../Autocomplete";
import { usePanelWorkspace } from "./WorkspaceContext";
import { matchesEquipment } from "@/lib/equipmentSearch";

type Detail = { _id: string; equipmentId: string; service: string; price: number };
type Equipment = { _id: string; brand: string; model: string; serialNumber: string };
type Form = { id: string; equipmentId: string; service: string; price: string };

export default function ContractDetails({ contractId, contractType, currency }: {
    contractId: string; contractType: ContractType | null; currency: string;
}) {
    const queryClient = useQueryClient();
    const endpoint = `/api/contracts/${encodeURIComponent(contractId)}/details`;
    const [form, setForm] = useState<Form | null>(null);
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const { equipmentSelection, clearEquipmentSelection, openEquipmentPicker } = usePanelWorkspace();
    const { data, isLoading, error: loadError } = useQuery<{ details: Detail[] }>({
        queryKey: ["contract-details", contractId],
        queryFn: async () => {
            const response = await fetch(endpoint);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudieron cargar los detalles.");
            return result;
        },
    });
    const { data: equipmentData, error: equipmentError } = useQuery<{ equipment: Equipment[] }>({
        queryKey: ["equipment"],
        queryFn: async () => {
            const response = await fetch("/api/equipment");
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudieron cargar los equipos.");
            return result;
        },
    });
    const [priceLookup, setPriceLookup] = useState(false);
    useEffect(() => {
        if (!equipmentSelection || !form) return;
        setForm((current) => current ? { ...current, equipmentId: equipmentSelection.id, price: "" } : current);
        setPriceLookup(Boolean(form.service.trim()));
        setError("");
        clearEquipmentSelection();
    }, [equipmentSelection, clearEquipmentSelection, form]);
    useEffect(() => {
        if (!priceLookup || !form?.equipmentId || !form.service.trim()) return;
        const controller = new AbortController();
        const query = new URLSearchParams({ equipmentId: form.equipmentId, service: form.service });
        fetch(`${endpoint}?${query}`, { signal: controller.signal }).then(async (response) => {
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudo consultar el precio.");
            setForm((current) => current ? { ...current, price: result.price === null ? "" : String(result.price) } : current);
            setPriceLookup(false);
        }).catch((err) => {
            if (!controller.signal.aborted) {
                setError(err instanceof Error ? err.message : "No se pudo consultar el precio.");
                setPriceLookup(false);
            }
        });
        return () => controller.abort();
    }, [endpoint, form?.equipmentId, form?.service, priceLookup]);
    const refresh = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["contract-details", contractId] }),
            queryClient.invalidateQueries({ queryKey: ["panel-data"] }),
            queryClient.invalidateQueries({ queryKey: ["enterprise-contracts"] }),
        ]);
    };
    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (!form?.equipmentId) {
            setError("Selecciona un equipo."); return;
        }
        if (!form.service.trim()) {
            setError("Ingresa un servicio."); return;
        }
        if (!form.price.trim() || !Number.isFinite(Number(form.price)) || Number(form.price) < 0) {
            setError("Ingresa un precio válido."); return;
        }
        setSaving(true); setError("");
        try {
            const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, price: Number(form.price) }) });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudo guardar el detalle.");
            setForm(null);
            await refresh();
        } catch (err) { setError(err instanceof Error ? err.message : "No se pudo guardar el detalle."); }
        finally { setSaving(false); }
    };
    const remove = async (id: string) => {
        if (!window.confirm("¿Eliminar este detalle del contrato?")) return;
        setSaving(true); setError("");
        try {
            const response = await fetch(`${endpoint}?${new URLSearchParams({ detailId: id })}`, { method: "DELETE" });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudo eliminar el detalle.");
            await refresh();
        } catch (err) { setError(err instanceof Error ? err.message : "No se pudo eliminar el detalle."); }
        finally { setSaving(false); }
    };
    return <fieldset className="contract-projects-fieldset">
        <legend>DETALLE DEL CONTRATO</legend>
        {isLoading && <p>Cargando detalles...</p>}
        {(loadError || equipmentError) && <p role="alert" className="control-panel-form-error">{(loadError || equipmentError) instanceof Error ? (loadError || equipmentError)?.message : "Error al cargar los datos."}</p>}
        {data?.details.map((detail) => {
            const item = equipmentData?.equipment.find((equipment) => equipment._id === detail.equipmentId);
            return <div key={detail._id} className="control-panel-list-item">
                <span>{detail.service} · {item ? `${item.brand || "Equipo sin nombre"} ${item.model} · ${item.serialNumber || "Sin número de serie"}` : "Equipo no disponible"}</span>
                <span>{currency} {detail.price.toLocaleString("es-CL")}</span>
                <div className="flex gap-2">
                    <button type="button" disabled={saving} onClick={() => { setPriceLookup(false); setError(""); setForm({ id: detail._id, equipmentId: detail.equipmentId, service: detail.service, price: String(detail.price) }); }}>Editar</button>
                    <button type="button" disabled={saving} onClick={() => void remove(detail._id)}>Eliminar</button>
                </div>
            </div>;
        })}
        {!contractType && <p>Clasifica el contrato antes de agregar detalles.</p>}
        {contractType && !form && <button className="control-panel-primary-button" type="button" onClick={() => {
            setError(""); setPriceLookup(false);
            setForm({ id: "", equipmentId: "", service: contractType === "SERVICIO" ? "" : contractType, price: "" });
        }}>Agregar detalle</button>}
        {form && <form className="control-panel-form" onSubmit={(event) => void save(event)}>
            <div className="control-panel-field-wide">
                <Autocomplete<Equipment>
                    label="Equipo"
                    required
                    disabled={saving}
                    minChars={1}
                    placeholder="Busca por marca, modelo o número de serie"
                    value={equipmentData?.equipment.find((item) => item._id === form.equipmentId) ?? null}
                    search={async (query) => {
                        if (!equipmentData) throw new Error("No se pudieron cargar los equipos.");
                        return equipmentData.equipment.filter((item) => matchesEquipment(item, query));
                    }}
                    getKey={(item) => item._id}
                    getLabel={(item) => `${item.brand || "Equipo sin nombre"} ${item.model} · ${item.serialNumber || "Sin número de serie"}`}
                    onSelect={(item) => {
                        setForm({ ...form, equipmentId: item?._id ?? "", price: "" });
                        setPriceLookup(Boolean(item && form.service.trim()));
                        setError("");
                    }}
                    emptyMessage="No se encontraron equipos."
                />
                <button className="control-panel-secondary-button" type="button" disabled={saving} onClick={openEquipmentPicker}>+ Nuevo equipo</button>
                {form.equipmentId && equipmentData && !equipmentData.equipment.some((item) => item._id === form.equipmentId) && (
                    <p className="control-panel-form-error" role="alert">El equipo seleccionado ya no está disponible.</p>
                )}
            </div>
            <label className="control-panel-field control-panel-field-wide">Servicio *
                <input required disabled={contractType !== "SERVICIO" || saving} value={form.service} onChange={(e) => { setForm({ ...form, service: e.target.value, price: "" }); setPriceLookup(Boolean(form.equipmentId && e.target.value.trim())); }} />
            </label>
            <label className="control-panel-field">Precio ({currency}) *
                <input required type="number" min="0" step="any" value={form.price} onChange={(e) => { setPriceLookup(false); setForm({ ...form, price: e.target.value }); }} />
            </label>
            <div className="control-panel-form-actions">
                <button className="control-panel-primary-button" disabled={saving || priceLookup} type="submit">{saving ? "Guardando..." : "Guardar detalle"}</button>
                <button className="control-panel-secondary-button" type="button" disabled={saving} onClick={() => { setForm(null); setPriceLookup(false); setError(""); }}>Cancelar</button>
            </div>
        </form>}
        {error && <p role="alert" className="control-panel-form-error">{error}</p>}
    </fieldset>;
}
