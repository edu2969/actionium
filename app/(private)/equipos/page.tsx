"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { keepPreviousData, useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { FaCheckSquare, FaPencilAlt } from "react-icons/fa";
import { usePanelWorkspace } from "@/app/components/panel/WorkspaceContext";
import EquipmentImportModal from "@/app/components/panel/EquipmentImportModal";

const PAGE_SIZE = 10;
const STATUS_FILTERS = ["ARRENDADO", "EXTRAVIADO", "DISPONIBLE", "CALIBRACION"];

type Indicator = "" | "SIN_CALIBRACION" | "NO_APLICA";
type Equipment = {
    _id: string;
    brand: string;
    model: string;
    serialNumber: string;
    status: string;
    manufacturedAt: string | null;
    lastCertifiedAt: string | null;
    calibrationExpiresAt: string | null;
    certificateUrl: string;
    certificateName: string;
    certificateReference: string;
    certificateIndicator: Indicator;
    calibrationIndicator: Indicator;
    expiryIndicator: Indicator;
    location: string;
    worksite: string;
    rentedAt: string | null;
    renterId: string | null;
    price: number | null;
    priceWithVat: number | null;
    subleased: boolean | null;
    subleaseIndicator: "" | "NO_APLICA";
    ownerIds: string[];
};
type Data = { equipment: Equipment[]; owners: { _id: string; name: string }[]; renters: { _id: string; name: string }[] };
type Page = Data & { hasMore: boolean; nextSkip: number; counts: Record<string, number> };
type Form = Omit<Equipment, "_id"> & { id: string };
const empty: Form = { id: "", brand: "", model: "", serialNumber: "", status: "", manufacturedAt: "", lastCertifiedAt: "", calibrationExpiresAt: "", certificateUrl: "", certificateName: "", certificateReference: "", certificateIndicator: "", calibrationIndicator: "", expiryIndicator: "", location: "", worksite: "", rentedAt: "", renterId: null, price: null, priceWithVat: null, subleased: null, subleaseIndicator: "", ownerIds: [] };

const INDICATOR_LABELS: Record<string, string> = { SIN_CALIBRACION: "S/C", NO_APLICA: "N/A" };

function ExpiryDate({ item }: { item: Equipment }) {
    if (item.expiryIndicator) return <p className="shrink-0 text-sm text-slate-300">Vence: {INDICATOR_LABELS[item.expiryIndicator]}</p>;
    if (!item.calibrationExpiresAt) return null;
    const expiry = item.calibrationExpiresAt.slice(0, 10);
    const now = new Date();
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const limit = new Date(`${today}T00:00:00Z`);
    limit.setUTCMonth(limit.getUTCMonth() + 1);
    const color = expiry < today ? "text-red-400" : expiry <= limit.toISOString().slice(0, 10) ? "text-orange-400" : "text-slate-300";
    return <p className={`shrink-0 text-sm font-semibold ${color}`}>Vence: {expiry.split("-").reverse().join("-")}</p>;
}
export default function EquipmentPage() {
    const queryClient = useQueryClient();
    const [form, setForm] = useState<Form | null>(null);
    const [filter, setFilter] = useState("");
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const [importOpen, setImportOpen] = useState(false);
    const [debouncedFilter, setDebouncedFilter] = useState("");
    const [statuses, setStatuses] = useState<string[]>(["DISPONIBLE"]);
    const sentinelRef = useRef<HTMLLIElement | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const { pickingEquipment, returnFromEquipment } = usePanelWorkspace();
    useEffect(() => {
        const timer = setTimeout(() => setDebouncedFilter(filter.trim()), 300);
        return () => clearTimeout(timer);
    }, [filter]);
    const { data: pages, isLoading, error: loadError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery<Page, Error, InfiniteData<Page, number>, (string)[], number>({
        queryKey: ["equipment", debouncedFilter, [...statuses].sort().join(",")],
        initialPageParam: 0,
        placeholderData: keepPreviousData,
        queryFn: async ({ pageParam }) => {
            const params = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(pageParam), q: debouncedFilter, statuses: statuses.join(",") });
            const response = await fetch(`/api/equipment?${params}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudieron cargar los equipos.");
            return result;
        },
        getNextPageParam: (last) => last.hasMore ? last.nextSkip : undefined,
    });
    const data = useMemo<Data | undefined>(() => pages && {
        equipment: pages.pages.flatMap((page) => page.equipment),
        owners: pages.pages[0]?.owners ?? [],
        renters: Array.from(new Map(pages.pages.flatMap((page) => page.renters).map((renter) => [renter._id, renter])).values()),
    }, [pages]);
    const counts = pages?.pages[0]?.counts;
    const showingList = !form && !!data;
    useEffect(() => {
        const node = sentinelRef.current;
        if (!showingList || !node || !hasNextPage || isFetchingNextPage) return;
        const observer = new IntersectionObserver((entries) => {
            if (entries[0]?.isIntersecting) void fetchNextPage();
        }, { root: scrollRef.current, rootMargin: "200px" });
        observer.observe(node);
        return () => observer.disconnect();
    }, [showingList, hasNextPage, isFetchingNextPage, fetchNextPage, data?.equipment.length]);
    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (!form) return;
        if (!form.ownerIds.length) { setError("Selecciona al menos una empresa dueña."); return; }
        setSaving(true);
        setError("");
        try {
            const response = await fetch("/api/equipment", {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
            });
            const result = await response.json() as { equipment?: Equipment; error?: string };
            if (!response.ok) throw new Error(result.error || "No se pudo guardar el equipo.");
            if (!result.equipment?._id) throw new Error("El servidor no devolvió el equipo guardado.");
            await queryClient.invalidateQueries({ queryKey: ["equipment"] });
            setForm(null);
            if (pickingEquipment) returnFromEquipment(result.equipment._id);
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo guardar el equipo.");
        } finally { setSaving(false); }
    };
    const inputClass = "w-full rounded bg-slate-800 p-2 text-white";
    const filteredEquipment = data?.equipment ?? [];
    return (
        <main className="flex h-screen flex-col text-white">
            <header className="shrink-0 px-4 pb-3 pt-3">
                <div className="flex items-center justify-between gap-3 pl-16">
                    <h1 className="text-2xl text-cyan-300">Equipos</h1>
                    {!form && <button type="button" aria-label="Volver al panel" title="Volver al panel" className="control-panel-secondary-button text-xl leading-none" onClick={() => returnFromEquipment()}>←</button>}
                </div>
                {!form && <>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                        <input aria-label="Buscar por marca, modelo o número de serie" placeholder="Buscar por marca, modelo o número de serie" className={`${inputClass} min-w-0 flex-1`} value={filter} onChange={(event) => setFilter(event.target.value)} />
                        <button type="button" className="control-panel-primary-button" onClick={() => { setError(""); setForm(empty); }}>+ Nuevo equipo</button>
                        <button type="button" className="control-panel-secondary-button" onClick={() => setImportOpen(true)}>Importar XLSX</button>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
                        {STATUS_FILTERS.map((status) => <button key={status} type="button" aria-pressed={statuses.includes(status)}
                            className={`rounded-full border px-3 py-1 text-sm ${statuses.includes(status) ? "border-cyan-300 bg-cyan-700" : "border-slate-500 bg-slate-800"}`}
                            onClick={() => setStatuses((current) => current.includes(status) ? (current.length > 1 ? current.filter((item) => item !== status) : current) : [...current, status])}>
                            {status} ({counts?.[status] ?? 0})
                        </button>)}
                    </div>
                </>}
            </header>
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            {isLoading && <p>Cargando equipos...</p>}
            {loadError && <div role="alert">
                <p>{loadError instanceof Error ? loadError.message : "Error al cargar equipos."}</p>
                <button type="button" className="control-panel-secondary-button" onClick={() => void refetch()}>Reintentar</button>
            </div>}
            {data && <>
                {!form ? <>
                    {filteredEquipment.length ? <ul className="control-panel-list">
                        {filteredEquipment.map((item) => <li key={item._id} className="control-panel-list-item">
                            <div className="flex items-start justify-between gap-3">
                                <h2 className="text-xl font-semibold">{item.brand || "Equipo sin nombre"} {item.model}</h2>
                                <ExpiryDate item={item} />
                            </div>
                            <p className="text-sm text-slate-300">{item.serialNumber || "Sin número de serie"} · {item.status}</p>
                            <div className="flex items-center gap-3">
                                <button type="button" aria-label="Ver / editar" title="Ver / editar" className="control-panel-secondary-button" onClick={() => {
                                    setError("");
                                    setForm({ ...empty, ...item, id: item._id, manufacturedAt: item.manufacturedAt?.slice(0, 10) ?? "", lastCertifiedAt: item.lastCertifiedAt?.slice(0, 10) ?? "", calibrationExpiresAt: item.calibrationExpiresAt?.slice(0, 10) ?? "", rentedAt: item.rentedAt?.slice(0, 10) ?? "", price: item.price ?? null, priceWithVat: item.priceWithVat ?? null, subleased: item.subleased ?? null });
                                }}><FaPencilAlt aria-hidden="true" /></button>
                                {pickingEquipment && <button type="button" aria-label="Usar equipo" className="control-panel-primary-button disabled:cursor-not-allowed disabled:opacity-40"
                                    disabled={item.status.toUpperCase() !== "DISPONIBLE"}
                                    title={item.status.toUpperCase() === "DISPONIBLE" ? "Usar equipo" : "Solo se pueden usar equipos disponibles"}
                                    onClick={() => returnFromEquipment(item._id)}><FaCheckSquare aria-hidden="true" /></button>}
                            </div>
                        </li>)}
                        {(hasNextPage || isFetchingNextPage) && <li ref={sentinelRef} className="p-3 text-center text-slate-300">Cargando más equipos...</li>}
                    </ul> : <p>{debouncedFilter || statuses.length > 1 || statuses[0] !== "DISPONIBLE" ? "No se encontraron equipos." : "No hay equipos disponibles."}</p>}                </> : <form onSubmit={save} className="mx-auto grid max-w-5xl gap-4 rounded border border-cyan-700 p-5 md:grid-cols-2">
                    <h2 className="text-xl md:col-span-2">{form.id ? "Editar equipo" : "Nuevo equipo"}</h2>
                    {(["brand", "model", "serialNumber", "status"] as const).map((field) => <label key={field}>
                        {({ brand: "Equipo / marca", model: "Modelo", serialNumber: "Número de serie", status: "Estado" })[field]}{field === "status" && " *"}
                        <input className={inputClass} required={field === "status"} value={form[field]} onChange={(e) => setForm({ ...form, [field]: e.target.value })} />
                    </label>)}
                    {(["manufacturedAt", "lastCertifiedAt", "calibrationExpiresAt", "rentedAt"] as const).map((field) => <label key={field}>
                        {({ manufacturedAt: "Fecha de fabricación", lastCertifiedAt: "Última certificación", calibrationExpiresAt: "Vencimiento de calibración", rentedAt: "Fecha de arriendo" })[field]}
                        <input className={inputClass} type="date" value={form[field] ?? ""} onChange={(e) => setForm({
                            ...form, [field]: e.target.value,
                            ...(e.target.value && field === "lastCertifiedAt" ? { calibrationIndicator: "" } : {}),
                            ...(e.target.value && field === "calibrationExpiresAt" ? { expiryIndicator: "" } : {}),
                        })} />
                    </label>)}
                    <label className="md:col-span-2">URL certificado
                        <input className={inputClass} type="url" value={form.certificateUrl} onChange={(e) => setForm({ ...form, certificateUrl: e.target.value, ...(e.target.value ? { certificateIndicator: "" } : {}) })} />
                    </label>
                    {(["certificateName", "certificateReference", "location", "worksite"] as const).map((field) => <label key={field}>
                        {({ certificateName: "Nombre del archivo de calibración", certificateReference: "Referencia del archivo", location: "Ubicación", worksite: "Obra" })[field]}
                        <input className={inputClass} value={form[field]} onChange={(e) => setForm({
                            ...form, [field]: e.target.value,
                            ...(e.target.value && (field === "certificateName" || field === "certificateReference") ? { certificateIndicator: "" } : {}),
                        })} />
                    </label>)}
                    {(["certificateIndicator", "calibrationIndicator", "expiryIndicator"] as const).map((field) => <label key={field}>
                        {({ certificateIndicator: "Indicador del archivo", calibrationIndicator: "Indicador de calibración", expiryIndicator: "Indicador de vencimiento" })[field]}
                        <select className={inputClass} value={form[field]} onChange={(e) => {
                            const value = e.target.value;
                            if (value === "" || value === "SIN_CALIBRACION" || value === "NO_APLICA") setForm({ ...form, [field]: value });
                        }}>
                            <option value="">Sin indicador</option><option value="SIN_CALIBRACION">S/C - Sin calibración</option><option value="NO_APLICA">N/A - No aplica</option>
                        </select>
                    </label>)}
                    {(form.certificateIndicator || form.calibrationIndicator || form.expiryIndicator) && <p className="md:col-span-2">Los datos anteriores se conservan como referencia cuando hay un indicador S/C o N/A.</p>}
                    {form.renterId && <p className="md:col-span-2">Cliente arrendatario: {data.renters.find((renter) => renter._id === form.renterId)?.name ?? "Cliente no disponible"}</p>}
                    {(["price", "priceWithVat"] as const).map((field) => <label key={field}>
                        {field === "price" ? "Precio" : "Precio con IVA"}
                        <input className={inputClass} type="number" min="0" step="any" value={form[field] ?? ""} onChange={(e) => setForm({ ...form, [field]: e.target.value === "" ? null : Number(e.target.value) })} />
                    </label>)}
                    <label>Subarriendo
                        <select className={inputClass} value={form.subleaseIndicator === "NO_APLICA" ? "NO_APLICA" : form.subleased === null ? "" : String(form.subleased)} onChange={(e) => setForm({
                            ...form, subleaseIndicator: e.target.value === "NO_APLICA" ? "NO_APLICA" : "",
                            subleased: e.target.value === "NO_APLICA" ? form.subleased : e.target.value === "" ? null : e.target.value === "true",
                        })}>
                            <option value="">Sin indicar</option><option value="true">Sí</option><option value="false">No</option><option value="NO_APLICA">N/A - No aplica</option>
                        </select>
                    </label>
                    <fieldset className="md:col-span-2">
                        <legend>Empresas dueñas *</legend>
                        {data.owners.map((owner) => <label key={owner._id} className="mr-4 inline-flex gap-2">
                            <input type="checkbox" checked={form.ownerIds.includes(owner._id)} onChange={(e) => setForm({ ...form, ownerIds: e.target.checked ? [...form.ownerIds, owner._id] : form.ownerIds.filter((id) => id !== owner._id) })} />
                            {owner.name}
                        </label>)}
                    </fieldset>
                    {error && <p role="alert" className="text-red-300 md:col-span-2">{error}</p>}
                    <div className="flex gap-3 md:col-span-2">
                        <button className="rounded bg-cyan-600 px-4 py-2" disabled={saving} type="submit">{saving ? "Guardando..." : "Guardar equipo"}</button>
                        <button className="rounded border px-4 py-2" disabled={saving} type="button" onClick={() => { setForm(null); setError(""); }}>Volver al listado</button>
                    </div>
                </form>}
            </>}
            {importOpen && data && <EquipmentImportModal owners={data.owners} onClose={() => setImportOpen(false)} />}
            </div>
        </main>
    );
}
