"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RiPencilLine } from "react-icons/ri";
import { FaPlus } from "react-icons/fa";
import Autocomplete from "../Autocomplete";
import ClientFields, { EMPTY_CLIENT_VALUES, type ClientFormValues } from "./ClientFields";

interface ClientSearchResult {
    id: string;
    name: string;
    completeName: string;
    identificationId: string;
    imgLogo: string;
}

interface EnterpriseContract {
    id: string;
    identifier: number;
    clientId: string;
    vendorId: string;
    title: string;
    contractType: string | null;
    status: number;
    currency: string;
    netAmount: number;
    termsOfPayment: string;
}

interface EnterpriseContractsData {
    currentUserId?: string;
    contracts: EnterpriseContract[];
    clients: Array<{ id: string; name: string; archived: boolean }>;
    vendors: Array<{ id: string; name: string; eligible: boolean }>;
}

interface ContractForm {
    id: string;
    clientId: string;
    clientName: string;
    isNewClient: boolean;
    newClient: ClientFormValues;
    vendorId: string;
    title: string;
    contractType: string;
    status: string;
    currency: string;
    netAmount: string;
    termsOfPayment: string;
}

const STATUSES = ["Borrador", "Activo", "Inactivo", "Cerrado", "Rechazado"];
const NEW_CONTRACT: ContractForm = {
    id: "",
    clientId: "",
    clientName: "",
    isNewClient: false,
    newClient: EMPTY_CLIENT_VALUES,
    vendorId: "",
    title: "",
    contractType: "",
    status: "0",
    currency: "CLP",
    netAmount: "0",
    termsOfPayment: "",
};

export default function EnterpriseContractsDialog({
    enterpriseId,
    enterpriseName,
    onClose,
}: {
    enterpriseId: string;
    enterpriseName: string;
    onClose: () => void;
}) {
    const queryClient = useQueryClient();
    const [form, setForm] = useState<ContractForm | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const queryKey = ["enterprise-contracts", enterpriseId];
    const endpoint = `/api/holdings/enterprises/${encodeURIComponent(enterpriseId)}/contracts`;
    const { data, isFetching, error, refetch } = useQuery<EnterpriseContractsData>({
        queryKey,
        refetchOnMount: "always",
        queryFn: async ({ signal }) => {
            const response = await fetch(endpoint, { signal, cache: "no-store" });
            const result = await response.json() as EnterpriseContractsData & { error?: string };
            if (!response.ok) throw new Error(result.error || "No se pudieron cargar los contratos.");
            return result;
        },
    });

    useEffect(() => {
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !isSaving) onClose();
        };
        window.addEventListener("keydown", handleEscape);
        return () => window.removeEventListener("keydown", handleEscape);
    }, [isSaving, onClose]);

    const editContract = (contract: EnterpriseContract) => {
        setForm({
            ...contract,
            clientName: data?.clients.find((client) => client.id === contract.clientId)?.name ?? "Cliente no disponible",
            isNewClient: false,
            newClient: EMPTY_CLIENT_VALUES,
            contractType: contract.contractType ?? "",
            status: String(contract.status),
            netAmount: String(contract.netAmount),
        });
        setSaved(false);
        setFormError(null);
    };

    const createContract = () => {
        const currentVendor = data?.vendors.find(
            (vendor) => vendor.eligible && vendor.id === data.currentUserId
        );
        setForm({ ...NEW_CONTRACT, vendorId: currentVendor?.id ?? "" });
        setSaved(false);
        setFormError(null);
    };

    const updateField = (field: keyof ContractForm, value: string) => {
        setForm((current) => current ? { ...current, [field]: value } : current);
    };

    const updateNewClientField = (field: keyof ClientFormValues, value: string) => {
        setForm((current) => current ? { ...current, newClient: { ...(current.newClient ?? EMPTY_CLIENT_VALUES), [field]: value } } : current);
    };

    const searchClients = async (query: string, signal: AbortSignal) => {
        const response = await fetch(`/api/clients/search?q=${encodeURIComponent(query)}`, { signal, cache: "no-store" });
        if (!response.ok) throw new Error("No se pudo buscar clientes.");
        return ((await response.json()) as { clients: ClientSearchResult[] }).clients;
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!form) {
            setFormError("Selecciona un contrato.");
            return;
        }
        if (!form.isNewClient && !form.clientId) {
            setFormError("Selecciona un cliente o crea uno nuevo.");
            return;
        }
        if (!["SERVICIO", "ARRIENDO", "VENTA"].includes(form.contractType)) {
            setFormError("Selecciona un tipo de contrato.");
            return;
        }
        const netAmount = Number(form.netAmount);
        if (!form.netAmount.trim() || !Number.isFinite(netAmount) || netAmount < 0) {
            setFormError("Ingresa un monto neto válido.");
            return;
        }

        setIsSaving(true);
        setFormError(null);
        let wasSaved = saved;
        try {
            if (!saved) {
                const response = await fetch(endpoint, {
                    method: form.id ? "POST" : "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        ...(form.id ? { contractId: form.id } : {}),
                        ...(form.isNewClient ? { newClient: form.newClient ?? EMPTY_CLIENT_VALUES } : { clientId: form.clientId }),
                        vendorId: form.vendorId,
                        title: form.title,
                        contractType: form.contractType,
                        status: Number(form.status),
                        currency: form.currency,
                        netAmount,
                        termsOfPayment: form.termsOfPayment,
                    }),
                });
                const result = await response.json() as { error?: string };
                if (!response.ok) throw new Error(result.error || "No se pudo guardar el contrato.");
                wasSaved = true;
                setSaved(true);
            }
            await Promise.all([
                queryClient.invalidateQueries({ queryKey }, { throwOnError: true }),
                queryClient.invalidateQueries({ queryKey: ["panel-data"] }, { throwOnError: true }),
            ]);
            setForm(null);
            setSaved(false);
        } catch (saveError) {
            setFormError(wasSaved
                ? "El contrato se guardó, pero no se pudo actualizar el panel. Reintenta la actualización."
                : saveError instanceof Error ? saveError.message : "No se pudo guardar el contrato.");
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div
            className="control-panel-modal-backdrop"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget && !isSaving) onClose();
            }}
        >
            <section className="control-panel-modal control-panel-contracts-modal" role="dialog" aria-modal="true" aria-labelledby="enterprise-contracts-title">
                <div className="control-panel-modal-content">
                    <div className="control-panel-modal-heading">
                        <div className="control-panel-enterprise-contracts-title">
                            <p className="control-panel-kicker">{enterpriseName}</p>
                            <div className="control-panel-contract-heading">
                                <h2 className="control-panel-title" id="enterprise-contracts-title">
                                    {form ? (form.id ? "Edición de contrato" : "Nuevo contrato") : "Administrar contratos"}
                                </h2>
                                {data && !form && (
                                    <button className="control-panel-primary-button control-panel-contract-add" type="button" onClick={createContract}>
                                        <FaPlus aria-hidden="true" /> NUEVO CONTRATO
                                    </button>
                                )}
                            </div>
                        </div>
                        <button className="control-panel-close-button" type="button" aria-label="Cerrar" disabled={isSaving} onClick={onClose}>×</button>
                    </div>
                    <div className="control-panel-contracts-scroll">
                        {!form && isFetching && <p className="control-panel-copy" role="status">Cargando contratos...</p>}
                        {!form && error && !isFetching && (
                            <>
                                <p className="control-panel-form-error" role="alert">
                                    {error instanceof Error ? error.message : "No se pudieron cargar los contratos."}
                                </p>
                                <button className="control-panel-secondary-button" type="button" onClick={() => void refetch()}>Reintentar</button>
                            </>
                        )}
                        {data && !form && !isFetching && !error && (
                            <>
                                {data.contracts.length ? (
                                    <div className="control-panel-list">
                                        {data.contracts.map((contract) => (
                                            <button
                                                key={contract.id}
                                                className="control-panel-list-item"
                                                type="button"
                                                aria-label={`Editar contrato ${contract.title}`}
                                                onClick={() => editContract(contract)}
                                            >
                                                <span>{contract.title} · #{contract.identifier} <RiPencilLine aria-hidden="true" /></span>
                                                <span>{data.clients.find((client) => client.id === contract.clientId)?.name ?? "Cliente no disponible"} · {STATUSES[contract.status] ?? "Sin estado"}</span>
                                            </button>
                                        ))}
                                    </div>
                                ) : <p className="control-panel-copy">Esta empresa aún no tiene contratos.</p>}
                            </>
                        )}
                        {data && form && (
                            <form className="control-panel-form" onSubmit={(event) => void handleSubmit(event)}>
                                {!form.id && !data.vendors.some((vendor) => vendor.eligible) && (
                                    <p className="control-panel-form-error" role="alert">La empresa no tiene vendedores disponibles para asociar al contrato.</p>
                                )}
                                <label className="control-panel-field">
                                    <span>Vendedor *</span>
                                    <select required disabled={isSaving || saved} value={form.vendorId} onChange={(event) => updateField("vendorId", event.target.value)}>
                                        <option value="">Selecciona un vendedor</option>
                                        {form.vendorId && !data.vendors.some((vendor) => vendor.id === form.vendorId) && <option value={form.vendorId}>Vendedor del contrato</option>}
                                        {data.vendors
                                            .filter((vendor) => vendor.eligible || vendor.id === form.vendorId)
                                            .map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
                                    </select>
                                </label>
                                {!form.id && (
                                    <fieldset className="control-panel-client-mode control-panel-field-wide" disabled={isSaving || saved}>
                                        <legend>Cliente</legend>
                                        <label>
                                            <input
                                                type="radio"
                                                name="clientMode"
                                                checked={!form.isNewClient}
                                                onChange={() => setForm((current) => current ? { ...current, isNewClient: false } : current)}
                                            />
                                            Cliente existente
                                        </label>
                                        <label>
                                            <input
                                                type="radio"
                                                name="clientMode"
                                                checked={form.isNewClient}
                                                onChange={() => setForm((current) => current ? { ...current, isNewClient: true, clientId: "", clientName: "" } : current)}
                                            />
                                            Cliente nuevo
                                        </label>
                                    </fieldset>
                                )}
                                {form.isNewClient ? (
                                    <fieldset className="control-panel-new-client control-panel-field-wide">
                                        <legend>Cliente nuevo</legend>
                                        <ClientFields disabled={isSaving || saved} values={form.newClient ?? EMPTY_CLIENT_VALUES} onChange={updateNewClientField} />
                                    </fieldset>
                                ) : (
                                    <div className="control-panel-field-wide control-panel-client-picker">
                                        <Autocomplete<ClientSearchResult>
                                            label="Cliente"
                                            required
                                            disabled={isSaving || saved}
                                            placeholder="Busca por nombre o RUT"
                                            value={form.clientId ? { id: form.clientId, name: form.clientName, completeName: "", identificationId: "", imgLogo: "" } : null}
                                            search={searchClients}
                                            getKey={(client) => client.id}
                                            getLabel={(client) => client.name}
                                            renderOption={(client) => (
                                                <>
                                                    <strong>{client.name}</strong>
                                                    {client.identificationId && <small>{client.identificationId}</small>}
                                                </>
                                            )}
                                            emptyMessage="Sin resultados. Puedes crear un cliente nuevo."
                                            onSelect={(client) => setForm((current) => current
                                                ? { ...current, clientId: client?.id ?? "", clientName: client?.name ?? "" }
                                                : current)}
                                        />
                                    </div>
                                )}
                                <label className="control-panel-field control-panel-field-wide">
                                    <span>Tipo de contrato *</span>
                                    <select required disabled={isSaving || saved} value={form.contractType} onChange={(event) => updateField("contractType", event.target.value)}>
                                        <option value="">Selecciona un tipo</option>
                                        <option value="SERVICIO">Servicio</option>
                                        <option value="ARRIENDO">Arriendo</option>
                                        <option value="VENTA">Venta</option>
                                    </select>
                                </label>
                                <label className="control-panel-field control-panel-field-wide">
                                    <span>Título *</span>
                                    <input required disabled={isSaving || saved} value={form.title} onChange={(event) => updateField("title", event.target.value)} />
                                </label>
                                <label className="control-panel-field">
                                    <span>Estado *</span>
                                    <select required disabled={isSaving || saved} value={form.status} onChange={(event) => updateField("status", event.target.value)}>
                                        {STATUSES.map((status, index) => <option key={status} value={index}>{status}</option>)}
                                    </select>
                                </label>
                                <label className="control-panel-field">
                                    <span>Moneda *</span>
                                    <select required disabled={isSaving || saved} value={form.currency} onChange={(event) => updateField("currency", event.target.value)}>
                                        {!["CLP", "USD"].includes(form.currency) && <option value={form.currency}>{form.currency}</option>}
                                        <option value="CLP">CLP</option>
                                        <option value="USD">USD</option>
                                    </select>
                                </label>
                                <label className="control-panel-field">
                                    <span>Monto neto (calculado desde los detalles)</span>
                                    <input readOnly type="number" value={form.netAmount} />
                                </label>
                                <label className="control-panel-field">
                                    <span>Plazo de pago *</span>
                                    <input required disabled={isSaving || saved} value={form.termsOfPayment} onChange={(event) => updateField("termsOfPayment", event.target.value)} />
                                </label>
                                {formError && <p className="control-panel-form-error" role="alert">{formError}</p>}
                                <div className="control-panel-form-actions">
                                    <button className="control-panel-secondary-button" type="button" disabled={isSaving || saved} onClick={() => { setForm(null); setFormError(null); }}>Volver</button>
                                    <button className="control-panel-primary-button" type="submit" disabled={isSaving}>
                                        {isSaving ? "Guardando..." : saved ? "Reintentar actualización" : form.id ? "Guardar cambios" : "Crear contrato"}
                                    </button>
                                </div>
                            </form>
                        )}
                    </div>
                </div>
            </section>
        </div>
    );
}
