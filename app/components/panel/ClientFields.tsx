"use client";

import { useRef, useState } from "react";
import { getClientImageSrc } from "@/lib/clientImage";
import type { OrderDocumentType } from "@/lib/types";

export interface ClientFormValues {
    name: string;
    completeName: string;
    identificationId: string;
    identificationType: string;
    orderDocumentType: OrderDocumentType;
    email: string;
    address: string;
    imgLogo: string;
}

export const EMPTY_CLIENT_VALUES: ClientFormValues = {
    name: "",
    completeName: "",
    identificationId: "",
    identificationType: "RUT",
    orderDocumentType: "OC",
    email: "",
    address: "",
    imgLogo: "",
};

const IDENTIFICATION_TYPES = ["RUT", "DNI", "Pasaporte", "Otro"];

export default function ClientFields({
    values,
    onChange,
    disabled,
}: {
    values: ClientFormValues;
    onChange: (field: keyof ClientFormValues, value: string) => void;
    disabled?: boolean;
}) {
    const fileInput = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const logoSrc = getClientImageSrc(values.imgLogo);

    const uploadLogo = async (file: File | undefined) => {
        if (!file) return;
        setUploading(true);
        setUploadError(null);
        try {
            const body = new FormData();
            body.append("file", file);
            const response = await fetch("/api/clients/logo", { method: "POST", body });
            const result = await response.json() as { path?: string; error?: string };
            if (!response.ok || !result.path) throw new Error(result.error || "No se pudo subir la imagen.");
            onChange("imgLogo", result.path);
        } catch (error) {
            setUploadError(error instanceof Error ? error.message : "No se pudo subir la imagen.");
        } finally {
            setUploading(false);
            if (fileInput.current) fileInput.current.value = "";
        }
    };

    const busy = disabled || uploading;

    return (
        <>
            <label className="control-panel-field">
                <span>Nombre *</span>
                <input autoComplete="organization" disabled={disabled} required value={values.name} onChange={(event) => onChange("name", event.target.value)} />
            </label>
            <label className="control-panel-field">
                <span>Razón social</span>
                <input autoComplete="organization" disabled={disabled} value={values.completeName} onChange={(event) => onChange("completeName", event.target.value)} />
            </label>
            <label className="control-panel-field">
                <span>Tipo de identificación</span>
                <select disabled={disabled} value={values.identificationType} onChange={(event) => onChange("identificationType", event.target.value)}>
                    <option value="">Sin especificar</option>
                    {!["", ...IDENTIFICATION_TYPES].includes(values.identificationType) && (
                        <option value={values.identificationType}>{values.identificationType}</option>
                    )}
                    {IDENTIFICATION_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
            </label>
            <label className="control-panel-field">
                <span>Número de identificación</span>
                <input disabled={disabled} value={values.identificationId} onChange={(event) => onChange("identificationId", event.target.value)} />
            </label>
            <label className="control-panel-field">
                <span>Correo electrónico</span>
                <input autoComplete="email" disabled={disabled} type="email" value={values.email} onChange={(event) => onChange("email", event.target.value)} />
            </label>
            <label className="control-panel-field">
                <span>Dirección</span>
                <input autoComplete="street-address" disabled={disabled} value={values.address} onChange={(event) => onChange("address", event.target.value)} />
            </label>
            <fieldset className="control-panel-client-mode control-panel-field-wide" disabled={disabled}>
                <legend>Tipo de orden</legend>
                {([
                    { value: "OC", label: "OC - Orden de compra" },
                    { value: "HES", label: "HES - Hoja de estado de servicio" },
                    { value: "EDP", label: "EDP - Estado de progreso" },
                ] as const).map(({ value, label }) => (
                    <label key={value}>
                        <input
                            type="radio"
                            name="orderDocumentType"
                            value={value}
                            checked={values.orderDocumentType === value}
                            onChange={() => onChange("orderDocumentType", value)}
                        />
                        {label}
                    </label>
                ))}
            </fieldset>
            <div className="control-panel-field control-panel-field-wide control-panel-logo-field">
                <span>Logo del cliente</span>
                <div className="control-panel-logo-row">
                    {logoSrc && <img className="control-panel-logo-preview" src={logoSrc} alt="Logo del cliente" />}
                    <input
                        ref={fileInput}
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        aria-label="Subir logo del cliente"
                        disabled={busy}
                        type="file"
                        onChange={(event) => void uploadLogo(event.target.files?.[0])}
                    />
                </div>
                {uploading && <span className="control-panel-field-hint" role="status">Subiendo imagen...</span>}
                {uploadError && <span className="control-panel-form-error" role="alert">{uploadError}</span>}
                <input
                    aria-label="Ruta del logo"
                    disabled={busy}
                    placeholder="./clientes/logo.png"
                    value={values.imgLogo}
                    onChange={(event) => onChange("imgLogo", event.target.value)}
                />
                <span className="control-panel-field-hint">
                    Sube una imagen (PNG, JPG, WebP o GIF, máx. 2 MB) o indica una ruta dentro de public.
                </span>
            </div>
        </>
    );
}
